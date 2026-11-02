/** On-demand native collection; concurrent requests share one bounded child process. */
import { execFile } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const binary = fileURLToPath(new URL('../lib/memory-board-native', import.meta.url))

function native(args, signal) {
  if (process.platform !== 'darwin') return Promise.reject(new Error('mac-only'))
  return new Promise((resolve, reject) => {
    execFile(binary, args, { timeout: 8000, maxBuffer: 8 * 1024 * 1024, signal, env: { PATH: '/usr/bin:/bin', HOME: process.env.HOME, LANG: 'en_US.UTF-8' } }, (error, stdout) => {
      let value
      try { value = JSON.parse(stdout) } catch (parseError) {
        // A killed or unavailable helper has no complete JSON response.
        return reject(new Error(error?.code === 'ENOENT' ? 'helper-unavailable' : error ? 'native-unavailable' : `metrics-unavailable: ${parseError.message}`))
      }
      if (value.error) return reject(new Error(value.error))
      resolve(value)
    })
  })
}

/** Create a view-driven collector; quit targets must be present in a fresh native snapshot. */
export function createCollector({ cacheMs = 1500, collect, quit } = {}) {
  const abort = new AbortController()
  const artwork = new Map()
  const read = collect ?? (async () => {
    let value = await native(artwork.size ? ['snapshot', 'metrics'] : ['snapshot'], abort.signal)
    if (artwork.size && value.apps.some(app => !artwork.has(app.id))) value = await native(['snapshot'], abort.signal)
    for (const app of value.apps) {
      if (app.icon) artwork.set(app.id, { icon: app.icon, color: app.color })
      else Object.assign(app, artwork.get(app.id))
    }
    value.generatedAt = Date.now()
    return value
  })
  const terminate = quit ?? ((id, pid, force) => native(['quit', id, String(pid), force ? 'force' : 'normal'], abort.signal))
  let cached, inFlight, disposed = false
  async function snapshot() {
    if (disposed) throw new Error('disposed')
    if (cached && Date.now() - cached.generatedAt < cacheMs) return cached
    if (!inFlight) inFlight = read().then(value => { cached = value; return value }).finally(() => { inFlight = undefined })
    return inFlight
  }
  return {
    snapshot,
    async quit({ id, pid, force = false }) {
      const current = await snapshot()
      const app = current.apps.find(item => item.id === id && item.pid === pid && item.canQuit)
      if (!app) throw new Error('not-running')
      const result = await terminate(app.id, app.pid, force)
      cached = undefined
      if (!result.requested) throw new Error('quit-refused')
      return result
    },
    async dispose() { disposed = true; abort.abort(); await inFlight?.catch(() => {}) },
  }
}
