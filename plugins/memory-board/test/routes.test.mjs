import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { createHandler } from '../src/index.js'

test('live routes serve the board and accept only explicit same-origin JSON app actions', async () => {
  const calls = []
  const handler = createHandler({ snapshot: async () => ({ total: 16, apps: [] }), quit: async request => { calls.push(request); return { requested: true, terminated: false } } }, 3000, { requestRejection: () => undefined })
  const server = createServer(handler)
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const base = `http://127.0.0.1:${server.address().port}/plugins/memory-board`
  try {
    const response = await fetch(`${base}/api/snapshot`)
    assert.equal(response.headers.get('cache-control'), 'no-store')
    assert.equal((await response.json()).total, 16)
    assert.equal((await fetch(`${base}/board.css`)).status, 200)
    const bad = await fetch(`${base}/api/quit`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'https://unrelated.example' }, body: JSON.stringify({ id: 'test', pid: 1 }) })
    assert.equal(bad.status, 403)
    assert.equal(calls.length, 0)
    const action = await fetch(`${base}/api/quit`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: 'test', pid: 123, force: false }) })
    assert.deepEqual(await action.json(), { requested: true, terminated: false })
    assert.equal(calls.length, 1)
  } finally { await new Promise(resolve => server.close(resolve)) }
})

test('the existing DSH connection fence rejects unauthenticated reads and quit requests before collection', async () => {
  let calls = 0
  const handler = createHandler({ snapshot: async () => { calls++; return {} }, quit: async () => { calls++; return {} } }, 3000, { requestRejection: () => 401 })
  const server = createServer(handler)
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const base = `http://127.0.0.1:${server.address().port}/plugins/memory-board`
  try {
    assert.equal((await fetch(`${base}/api/snapshot`)).status, 401)
    assert.equal((await fetch(`${base}/api/quit`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: 'test', pid: 123, force: true }) })).status, 401)
    assert.equal(calls, 0)
  } finally { await new Promise(resolve => server.close(resolve)) }
})
