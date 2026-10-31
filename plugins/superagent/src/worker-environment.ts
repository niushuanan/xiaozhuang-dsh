/** Subprocess environment owned by Superagent sessions in the shared DSH host. */
import type { Context } from '@deepseek-ai/cordis'
import { SubprocessRuntime } from '@deepseek-ai/dsh-subprocess'
import type { SubprocessSpawnSpec, SubprocessTerminalSpawnSpec } from '@deepseek-ai/dsh-subprocess'
import { workerEnvironment } from './infra/environment.ts'

declare module '@deepseek-ai/cordis' {
  interface Context {
    superagentWorkerEnvironment: { runtime: SubprocessRuntime; env: NodeJS.ProcessEnv }
  }
}

/** Delegates process ownership to the host while applying worker credentials only to this scoped provider. */
export default class WorkerSubprocess extends SubprocessRuntime {
  static inject = ['superagentWorkerEnvironment']
  private readonly parent: SubprocessRuntime
  private readonly environment: NodeJS.ProcessEnv
  constructor(ctx: Context) {
    super(ctx)
    const owner = ctx.get('superagentWorkerEnvironment', false)!
    this.parent = owner.runtime
    this.environment = owner.env
  }
  override resolveExecutable(command: string, env?: Readonly<Record<string, string>>, signal?: AbortSignal) {
    const values = Object.fromEntries(Object.entries({ ...this.environment, ...env }).filter((entry): entry is [string, string] => entry[1] !== undefined))
    return this.parent.resolveExecutable(command, values, signal)
  }
  override terminalEnvironment(signal?: AbortSignal) { return this.parent.terminalEnvironment(signal) }
  override spawn(spec: SubprocessSpawnSpec) {
    return this.parent.spawn({ ...spec, env: { ...this.environment, ...spec.env } })
  }
  override spawnTerminal(spec: SubprocessTerminalSpawnSpec) {
    const values = { ...this.environment, ...spec.env }
    const unset = Object.entries(values).filter(([, value]) => value === undefined).flatMap(([name]) => ['-u', name])
    const env = Object.fromEntries(Object.entries(values).filter((entry): entry is [string, string] => entry[1] !== undefined))
    return this.parent.spawnTerminal({ ...spec, argv: ['env', ...unset, ...spec.argv], env })
  }
}

/** Mount the plugin's host operations in the same worker environment used by its managed presets. */
export function workerContext(ctx: Context, stateDir: string): Context {
  // Presets can mount before the runtime; retain their shared environment object.
  Object.assign(ctx.superagentWorkerEnvironment.env, workerEnvironment(stateDir))
  const scoped = ctx.isolate('subprocess')
  new WorkerSubprocess(scoped)
  return scoped
}
