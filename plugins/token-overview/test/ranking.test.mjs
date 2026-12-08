import assert from 'node:assert/strict'
import test from 'node:test'
import { rankUsage, usagePeriod } from '../src/ranking.js'

const data = {
  days: ['2026-11-28', '2026-11-30', '2026-12-01', '2026-12-02', '2026-12-07'],
  dailyTotals: { processedTokens: [1, 20, 30, 50, 100], nonCacheTokens: [1, 2, 3, 45, 1], cacheReadTokens: [0, 18, 27, 5, 99] },
  dailyClients: { codex: { processedTokens: [1, 20, 30, 50, 100], cacheReadTokens: [0, 13, 27, 4, 99] } },
}
const scope = { start: '2026-11-28', end: '2026-12-07', today: '2026-12-07', estimated: ['2026-12-02'] }

test('ranks selectable Shanghai calendar periods and clips incomplete boundary totals', () => {
  assert.deepEqual(usagePeriod('2027-01-01', 'week'), ['2026-12-28', '2027-01-03'])
  const options = { ...scope, grain: 'week', metric: 'processedTokens', client: 'codex' }
  const weeks = rankUsage(data, options)
  assert.deepEqual(weeks.map(p => [p.start, p.end, p.value, p.inProgress, p.partial, p.estimated]), [
    ['2026-11-30', '2026-12-06', 100, false, false, true],
    ['2026-12-07', '2026-12-07', 100, true, true, false],
    ['2026-11-28', '2026-11-29', 1, false, true, false],
  ])
  assert.deepEqual(rankUsage(data, { ...options, complete: true }).map(p => p.start), ['2026-11-30'])
  const months = rankUsage(data, { ...options, grain: 'month', client: 'codex', metric: 'cacheReadTokens' })
  assert.deepEqual(months.map(p => p.value), [130, 13])
})

test('takes the ten highest daily values inside each selected period', () => {
  const days = Array.from({ length: 12 }, (_, i) => '2026-11-' + String(i + 1).padStart(2, '0'))
  const values = days.map((_, i) => i + 1)
  const groups = rankUsage({ days, dailyTotals: { processedTokens: values } }, {
    ...scope, start: days[0], end: days.at(-1), grain: 'month', metric: 'processedTokens', analysis: true,
  })
  assert.equal(groups.length, 1)
  assert.equal(groups[0].topTotal, 75)
  assert.equal(groups[0].value, 78)
  assert.equal(groups[0].topCount, 10)
})
