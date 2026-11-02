import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createCollector } from '../src/collector.js'

test('live macOS metrics include complete physical totals, pressure, actual icons, and unique process ownership', { skip: process.platform !== 'darwin' }, async () => {
  const total = Number(execFileSync('/usr/sbin/sysctl', ['-n', 'hw.memsize'], { encoding: 'utf8' }).trim())
  const collector = createCollector({ cacheMs: 0 })
  try {
    const sample = await collector.snapshot()
    assert.equal(sample.total, total)
    assert.equal(sample.used + sample.cached + sample.free, total)
    assert.ok(sample.used > 0 && sample.compressed >= 0)
    assert.ok(['normal', 'warning', 'critical', null].includes(sample.pressure))
    assert.ok(sample.apps.length > 0)
    const pids = new Set()
    for (const app of sample.apps) {
      assert.ok(app.icon.startsWith('data:image/png;base64,iVBOR'))
      assert.match(app.color, /^#[0-9a-f]{6}$/)
      assert.equal(app.processCount, app.processes.length)
      assert.equal(app.bytes, app.processes.reduce((sum, process) => sum + process.bytes, 0))
      for (const process of app.processes) { assert.ok(!pids.has(process.pid)); pids.add(process.pid) }
    }
    assert.ok(sample.apps.some(app => app.processCount > 1))
    const next = await collector.snapshot()
    assert.ok(next.apps.every(app => app.icon?.startsWith('data:image/png')))
  } finally { await collector.dispose() }
})
