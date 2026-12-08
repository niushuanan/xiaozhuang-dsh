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

test('months rank by tokens through the same calendar day and drill into those days', () => {
  const sample = {
    days: ['2026-10-01', '2026-10-08', '2026-10-09', '2026-10-25', '2026-11-01', '2026-11-08', '2026-11-09', '2026-12-08'],
    dailyTotals: { processedTokens: [3, 4, 80, 700, 5, 40, 2, 65] },
  }
  const options = { start: sample.days[0], end: sample.days.at(-1), today: '2026-12-08', grain: 'month' }
  const months = rankUsage(sample, options)
  assert.deepEqual(months.map(row => [row.end, row.value, row.monthTotal]), [
    ['2026-12-08', 65, 65], ['2026-11-08', 45, 47], ['2026-10-08', 7, 787],
  ])
  for (const row of months) {
    const daily = rankUsage(sample, { ...options, start: row.start, end: row.end, grain: 'day' })
    assert.equal(row.value, daily.reduce((sum, day) => sum + day.value, 0))
  }
  const nextDay = rankUsage(sample, { ...options, today: '2026-12-09' })
  assert.deepEqual(nextDay.map(row => row.value), [87, 65, 47])
})

test('monthly progress respects report dates and the last day of shorter months', () => {
  const sample = {
    days: ['2026-02-01', '2026-02-08', '2026-02-28', '2026-03-10'],
    dailyTotals: { processedTokens: [60, 20, 500, 100] },
  }
  const options = { start: '2026-02-05', end: '2026-03-12', today: '2026-05-08', grain: 'month' }
  const [feb, mar] = rankUsage(sample, options)
  assert.deepEqual([feb.start, feb.end, feb.value, feb.monthTotal], ['2026-02-05', '2026-02-08', 20, 520])
  assert.deepEqual([mar.value, mar.monthTotal], [0, 100])
  const monthEnd = rankUsage(sample, { ...options, today: '2026-05-31' })
  assert.deepEqual(monthEnd.map(row => [row.end, row.value]), [['2026-02-28', 520], ['2026-03-12', 100]])
})
