/** Host capability captured before the Superagent runtime mounts managed sessions. */
import type { Context } from '@deepseek-ai/cordis'
import type {} from './worker-environment.ts'

export const name = 'dsh-superagent-host-environment'
export const inject = ['subprocess']
/** Register a plugin-owned environment holder without changing the shared subprocess service. */
export function apply(ctx: Context): void {
  ctx.provide('superagentWorkerEnvironment', { runtime: ctx.subprocess, env: {} })
}
