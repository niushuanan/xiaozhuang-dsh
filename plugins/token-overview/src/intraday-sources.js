/** Keep the native Codex parser and point its intraday scan at recent rollouts. */
import { readdirSync, statSync } from 'node:fs'
import { lstat, mkdir, readdir, readFile, readlink, rename, symlink, unlink, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { updateRollout } from './intraday-codex.js'

const CODEX_ROLLOUT = /\.jsonl(?:\.zst)?$/

async function entries(directory) {
  try { return await readdir(directory, { withFileTypes: true }) }
  catch (error) {
    if (error.code === 'ENOENT') return []
    throw error
  }
}

function recentRollouts(directory, since) {
  let files
  try { files = readdirSync(directory, { recursive: true, withFileTypes: true }) }
  catch (error) {
    if (error.code === 'ENOENT') return []
    throw error
  }
  const result = []
  for (const entry of files) {
    if (entry.isDirectory() || !CODEX_ROLLOUT.test(entry.name)) continue
    const source = join(entry.parentPath, entry.name)
    const metadata = statSync(source, { throwIfNoEntry: false })
    if (metadata?.isFile() && metadata.mtimeMs >= since) result.push({ source, relative: source.slice(directory.length + 1), metadata })
  }
  return result
}

async function removeOldRollouts(directory, wanted, prefix = '') {
  for (const entry of await entries(directory)) {
    const relative = join(prefix, entry.name)
    const target = join(directory, entry.name)
    if (entry.isDirectory()) await removeOldRollouts(target, wanted, relative)
    else if (!wanted.has(relative)) await unlink(target)
  }
}

async function updateScanView(directory, candidates, previous, compact, signal) {
  await mkdir(directory, { recursive: true, mode: 0o700 })
  const current = new Map()
  let changed = false
  for (const { relative, source, metadata } of candidates) {
    signal?.throwIfAborted()
    const target = join(directory, relative)
    const existing = await lstat(target).catch(error => {
      if (error.code !== 'ENOENT') throw error
    })
    if (!existing) await mkdir(dirname(target), { recursive: true, mode: 0o700 })
    try {
      if (compact && relative.endsWith('.jsonl')) {
        if (existing?.isSymbolicLink()) await unlink(target)
        const result = await updateRollout(source, target, metadata, previous.get(relative), signal, existing)
        current.set(relative, result.checkpoint)
        changed ||= result.changed
      } else {
        const { ino, dev, size, mtimeMs, ctimeMs } = metadata
        const before = previous.get(relative)
        const linked = existing?.isSymbolicLink() && await readlink(target) === source
        if (!linked) {
          if (existing) await unlink(target)
          await symlink(source, target, 'file')
        }
        changed ||= !linked || before?.ino !== ino || before.dev !== dev || before.size !== size ||
          before.mtimeMs !== mtimeMs || before.ctimeMs !== ctimeMs
        current.set(relative, { ino, dev, size, mtimeMs, ctimeMs })
      }
    } catch (error) {
      if (error.code !== 'ENOENT') throw error // A source can move to archived_sessions during collection.
    }
  }
  await removeOldRollouts(directory, current)
  return { current, changed: changed || previous.size !== current.size }
}

export async function prepareIntradayCodexHome(root, pricingDirectory, date, { compact, signal } = {}) {
  const config = await readFile(join(pricingDirectory, 'settings.json'), 'utf8')
    .then(JSON.parse, error => {
      if (error.code !== 'ENOENT') throw error
      return {}
    })
  const extraPaths = config.scanner?.extraScanPaths?.codex
  const codexHome = process.env.CODEX_HOME || join(homedir(), '.codex')
  if (extraPaths?.length || process.env.TOKSCALE_EXTRA_DIRS || process.env.TOKSCALE_HEADLESS_DIR) return
  const home = join(root, compact ? 'codex-usage' : 'codex-home', '.codex')
  const manifest = join(home, 'rollouts.json')
  const previous = await readFile(manifest, 'utf8').then(JSON.parse).catch(error => {
    if (error.code === 'ENOENT' || error instanceof SyntaxError) return {}
    throw error
  })
  const checkpoints = {}
  let changed = false
  const since = Date.parse(date + 'T00:00:00+08:00')
  for (const name of ['sessions', 'archived_sessions']) {
    const files = recentRollouts(join(codexHome, name), since)
    const result = await updateScanView(join(home, name), files, new Map(previous[name]), compact, signal)
    checkpoints[name] = [...result.current]
    changed ||= result.changed
  }
  if (changed) {
    const temporary = manifest + '.tmp'
    await writeFile(temporary, JSON.stringify(checkpoints), { mode: 0o600 })
    await rename(temporary, manifest)
  }
  return { home, changed }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [root, pricingDirectory, date, version] = process.argv.slice(2)
  const view = await prepareIntradayCodexHome(root, pricingDirectory, date, { compact: version === '4.24.0' })
  process.stdout.write(JSON.stringify(view ?? null))
}
