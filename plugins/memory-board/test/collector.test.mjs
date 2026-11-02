import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createCollector } from '../src/collector.js'

test('simultaneous views share a collection and cached data does not rescan', async () => {
  let calls = 0
  const sample = { generatedAt: Date.now(), total: 16 * 1024 ** 3, apps: [] }
  const collector = createCollector({ collect: async () => { calls++; await new Promise(resolve => setTimeout(resolve, 5)); return sample } })
  const results = await Promise.all([collector.snapshot(), collector.snapshot()])
  assert.deepEqual(results[0], results[1])
  await collector.snapshot()
  assert.equal(calls, 1)
  await collector.dispose()
})

test('quitting accepts only a current application and reports a request, not a completed exit', async () => {
  const calls = []
  const collector = createCollector({
    collect: async () => ({ generatedAt: Date.now(), apps: [{ id: '/Applications/Example.app', pid: 101, canQuit: true }] }),
    quit: async (...args) => { calls.push(args); return { requested: true, terminated: false } },
  })
  await assert.rejects(collector.quit({ id: '/Applications/Missing.app', pid: 101 }), /not-running/)
  assert.deepEqual(await collector.quit({ id: '/Applications/Example.app', pid: 101, force: false }), { requested: true, terminated: false })
  assert.deepEqual(calls, [['/Applications/Example.app', 101, false]])
  await collector.dispose()
})
