import { test } from 'node:test'
import assert from 'node:assert/strict'
import { setTimeout } from 'node:timers/promises'
import { createCollector } from '../src/collector.js'
import { launchFixture } from './fixture.mjs'

async function waitForApp(collector, fixture) {
  for (let attempt = 0; attempt < 25; attempt++) {
    const app = (await collector.snapshot()).apps.find(item => item.id === fixture.id && item.pid === fixture.pid && item.canQuit)
    if (app && app.bytes > 90 * 1024 ** 2) { await setTimeout(100); return app }
    await setTimeout(100)
  }
  throw new Error('test app did not register with macOS')
}

test('native normal quit closes only the test-owned app and its footprint disappears', { skip: process.platform !== 'darwin' }, async () => {
  const fixture = await launchFixture(), collector = createCollector({ cacheMs: 0 })
  try {
    const app = await waitForApp(collector, fixture)
    assert.ok(app.bytes > 90 * 1024 ** 2)
    assert.equal((await collector.quit({ id: fixture.id, pid: fixture.pid })).requested, true)
    await Promise.race([fixture.done, setTimeout(3000).then(() => { throw new Error('normal quit did not exit') })])
    assert.ok(!(await collector.snapshot()).apps.some(item => item.id === fixture.id))
  } finally { await collector.dispose(); await fixture.cleanup() }
})

test('an app that declines normal quit stays visible until explicit force quit', { skip: process.platform !== 'darwin' }, async () => {
  const fixture = await launchFixture(true), collector = createCollector({ cacheMs: 0 })
  try {
    await waitForApp(collector, fixture)
    const result = await collector.quit({ id: fixture.id, pid: fixture.pid })
    assert.equal(result.requested, true)
    await setTimeout(250)
    assert.ok((await collector.snapshot()).apps.some(item => item.id === fixture.id))
    assert.equal((await collector.quit({ id: fixture.id, pid: fixture.pid, force: true })).requested, true)
    await Promise.race([fixture.done, setTimeout(3000).then(() => { throw new Error('force quit did not exit') })])
    assert.ok(!(await collector.snapshot()).apps.some(item => item.id === fixture.id))
  } finally { await collector.dispose(); await fixture.cleanup() }
})
