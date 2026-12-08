import assert from 'node:assert/strict'
import test from 'node:test'
import { rankUsage, usagePeriod } from '../src/ranking.js'

const data = {
  days: ['2026-11-28', '2026-11-30', '2026-12-01', '2026-12-02', '2026-12-07'],
  dailyTotals: { processedTokens: [1, 20, 30, 50, 100] },
  dailyClients: { codex: { processedTokens: [1, 15, 22, 40, 80] } },
}
const scope = { start: '2026-11-28', end: '2026-12-07', today: '2026-12-07', estimated: ['2026-12-02'] }

test('rank uses the report platform and Shanghai calendar boundaries', () => {
  assert.deepEqual(usagePeriod('2027-01-01', 'week'), ['2026-12-28', '2027-01-03'])
  const weeks = rankUsage(data, { ...scope, grain: 'week', client: 'codex' })
  assert.deepEqual(weeks.map(p => [p.start, p.end, p.value, p.inProgress, p.partial, p.estimated]), [
    ['2026-12-07', '2026-12-07', 80, true, true, false],
    ['2026-11-30', '2026-12-06', 77, false, false, true],
    ['2026-11-28', '2026-11-29', 1, false, true, false],
  ])
  assert.deepEqual(rankUsage(data, { ...scope, grain: 'day', client: 'dsh' }), [])
})

test('monthly total and top ten days reconcile to the daily drilldown', () => {
  const days = Array.from({ length: 12 }, (_, i) => '2026-11-' + String(i + 1).padStart(2, '0'))
  const values = days.map((_, index) => index + 1)
  const sample = { days, dailyTotals: { processedTokens: values } }
  const options = { ...scope, start: days[0], end: days.at(-1) }
  const [month] = rankUsage(sample, { ...options, grain: 'month' })
  const daily = rankUsage(sample, { ...options, grain: 'day' })
  assert.equal(month.topCount, 10)
  assert.equal(month.topTotal, daily.slice(0, 10).reduce((sum, day) => sum + day.value, 0))
  assert.equal(month.value, daily.reduce((sum, day) => sum + day.value, 0))
  assert.equal(month.topTotal, 75)
})
