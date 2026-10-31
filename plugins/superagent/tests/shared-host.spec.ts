import { Context } from '@deepseek-ai/cordis'
import { describe, expect, it, vi } from 'vitest'
import { apply as hostEnvironment } from '../src/host-environment.ts'
import WorkerSubprocess, { workerContext } from '../src/worker-environment.ts'
import { workerGitConfig } from '../src/infra/environment.ts'

describe('Superagent in the shared DSH host', () => {
  it('applies worker variables only to its scoped subprocess provider while the plugin mounts', async () => {
    const original = { ...process.env }
    const root = new Context()
    const spawn = vi.fn()
    const parent = { spawn, spawnTerminal: vi.fn(), resolveExecutable: vi.fn(), terminalEnvironment: vi.fn() }
    root.provide('subprocess', parent)
    hostEnvironment(root)
    const scoped = await new Promise<Context>((resolve, reject) => {
      root.plugin({ apply(ctx: Context) {
        try { resolve(workerContext(ctx, '/tmp/dsh-superagent-shared-host')) } catch (error) { reject(error) }
      } })
    })
    const spec = { argv: ['git', 'status'], cwd: '/tmp', graceMs: 1000,
      stdio: { stdin: 'ignore' as const, stdout: { maxBytes: 1024 }, stderr: { maxBytes: 1024 } } }
    scoped.subprocess.spawn(spec)
    expect(spawn).toHaveBeenLastCalledWith({ ...spec, env: expect.objectContaining({
      GIT_CONFIG_GLOBAL: workerGitConfig('/tmp/dsh-superagent-shared-host'), GIT_CONFIG_NOSYSTEM: '1', GH_TOKEN: undefined,
    }) })
    root.subprocess.spawn(spec)
    expect(spawn).toHaveBeenLastCalledWith(spec)
    expect(root.subprocess).toBe(parent)
    expect(process.env).toEqual(original)
  })

  it('updates a managed preset mounted before the runtime initializes its environment', () => {
    const root = new Context()
    const spawn = vi.fn()
    root.provide('subprocess', { spawn })
    hostEnvironment(root)
    const preset = root.isolate('subprocess')
    new WorkerSubprocess(preset)
    workerContext(root, '/tmp/dsh-superagent-managed-preset')
    preset.subprocess.spawn({ argv: ['sh', '-c', 'true'], cwd: '/tmp', graceMs: 1000,
      env: { DSH_SUPERAGENT_TICKET: 'test-ticket' },
      stdio: { stdin: 'ignore', stdout: { maxBytes: 1024 }, stderr: { maxBytes: 1024 } } })
    expect(spawn).toHaveBeenLastCalledWith(expect.objectContaining({ env: expect.objectContaining({
      GIT_CONFIG_GLOBAL: workerGitConfig('/tmp/dsh-superagent-managed-preset'), DSH_SUPERAGENT_TICKET: 'test-ticket',
    }) }))
  })
})
