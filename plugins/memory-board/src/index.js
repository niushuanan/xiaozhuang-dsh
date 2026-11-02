/** Native memory-board Host routes; no collector runs without a page request. */
import { readFile } from 'node:fs/promises'
import { createCollector } from './collector.js'

export const name = 'memory-board'
export const inject = ['webServer', 'connection']
export const ROUTE_PATH = '/plugins/memory-board'

function json(res, status, value) {
  res.statusCode = status
  res.setHeader('Content-Type', 'application/json; charset=utf-8')
  res.setHeader('Cache-Control', 'no-store')
  res.end(JSON.stringify(value))
}

/** Own the stylesheet, live snapshot, and explicit native application actions. */
export function createHandler(collector, refreshIntervalMs, connection) {
  return async (req, res) => {
    const rejection = connection.requestRejection(req)
    if (rejection !== undefined) return json(res, rejection, { error: 'access-denied' })
    const path = new URL(req.url ?? '/', 'http://localhost').pathname
    try {
      if (path === `${ROUTE_PATH}/board.css` && req.method === 'GET') {
        res.setHeader('Content-Type', 'text/css; charset=utf-8')
        res.setHeader('Cache-Control', 'no-cache')
        return res.end(await readFile(new URL('../assets/board.css', import.meta.url)))
      }
      if (path === `${ROUTE_PATH}/api/snapshot` && req.method === 'GET') return json(res, 200, { ...await collector.snapshot(), refreshIntervalMs })
      if (path === `${ROUTE_PATH}/api/quit` && req.method === 'POST') {
        // JSON and same-origin checks prevent an unrelated website from quitting local apps.
        if (!String(req.headers['content-type']).startsWith('application/json')
            || (req.headers.origin && new URL(req.headers.origin).host !== req.headers.host)
            || req.headers['sec-fetch-site'] === 'cross-site') return json(res, 403, { error: 'origin-denied' })
        let body = ''
        for await (const chunk of req) { body += chunk; if (body.length > 4096) return json(res, 413, { error: 'invalid-request' }) }
        let request
        try { request = JSON.parse(body) } catch { return json(res, 400, { error: 'invalid-request' }) }
        if (!request || typeof request.id !== 'string' || !Number.isSafeInteger(request.pid) || request.pid <= 0
            || (request.force !== undefined && typeof request.force !== 'boolean')) return json(res, 400, { error: 'invalid-request' })
        return json(res, 200, await collector.quit(request))
      }
      json(res, 404, { error: 'not-found' })
    } catch (error) {
      json(res, error.message === 'not-running' ? 409 : 503, { error: error.message })
    }
  }
}

/** Register a removable plugin without a daemon, timer, or persistent store. */
export function apply(ctx, config = {}) {
  const refreshIntervalMs = config.refreshIntervalMs ?? 3000
  const cacheMs = config.cacheMs ?? 1500
  if (!Number.isInteger(refreshIntervalMs) || refreshIntervalMs < 1000 || !Number.isInteger(cacheMs) || cacheMs < 0 || cacheMs >= refreshIntervalMs) throw new Error('memory-board: invalid refreshIntervalMs/cacheMs')
  const collector = createCollector({ cacheMs })
  ctx.effect(() => {
    const unregister = ctx.webServer.register({ kind: 'prefix', path: ROUTE_PATH, handler: createHandler(collector, refreshIntervalMs, ctx.connection) })
    return async () => { unregister(); await collector.dispose() }
  }, 'memory-board: on-demand native measurements')
}
