/** Refresh measured usage and carry forward the prediction for time still ahead. */
import { forecastClock } from './forecast-history.js'

const TYPE_FIELDS = ['inputTokens', 'cacheReadTokens', 'cacheWriteTokens', 'outputTokens']
const sum = (rows, field) => rows.reduce((total, row) => total + (row?.[field] || 0), 0)
const unavailable = { hourlyDays: 0, hourlyAvailable: false, provisional: true }

function refreshRow(base, observations, hour, fittedHour) {
  const hours = observations.map((measured, index) => {
    const original = base?.hours[index]?.remaining || 0
    const from = Math.max(index, fittedHour)
    const to = Math.max(from, hour)
    const remaining = from < index + 1 ? original * Math.max(0, index + 1 - to) / (index + 1 - from) : 0
    return { hour: index, actual: index < hour ? measured.tokens : null, remaining }
  })
  const observed = observations.slice(0, Math.ceil(hour))
  const actual = sum(hours, 'actual')
  const remaining = sum(hours, 'remaining')
  const actualByType = Object.fromEntries(TYPE_FIELDS.map(field => [field, sum(observed, field)]))
  const actualCalls = sum(observed, 'calls')
  const actualCost = sum(observed, 'cost')
  const cacheTokens = sum(observed, 'cacheTokens')
  const leftover = base?.remaining > 0 ? remaining / base.remaining : 0
  return {
    ...base,
    actual,
    actualByType: Object.values(actualByType).reduce((total, tokens) => total + tokens, 0) === actual ? actualByType : undefined,
    hours,
    total: actual + remaining,
    remaining,
    lower: Math.max(actual, actual + remaining - Math.max(0, (base?.total || 0) - (base?.lower || 0)) * leftover),
    upper: actual + remaining + Math.max(0, (base?.upper || 0) - (base?.total || 0)) * leftover,
    activity: { ...base?.activity, elapsedHours: hour, activeHours: hours.filter(row => row.actual > 0).length },
    calls: { ...base?.calls, actual: actualCalls, total: actualCalls + Math.max(0, (base?.calls?.total || 0) - (base?.calls?.actual || 0)) * leftover },
    cost: { ...base?.cost, actual: actualCost, total: actualCost + Math.max(0, (base?.cost?.total || 0) - (base?.cost?.actual || 0)) * leftover,
      cacheRatio: actual > 0 ? cacheTokens / actual : null },
    reliability: base?.reliability ?? unavailable,
    backtest: base?.backtest ?? { byHour: [] },
  }
}

/**
 * @param {?object} fitted - last completed model forecast.
 * @param {object} history - today's fork-safe observations.
 * @param {number} cutoff - observation time in milliseconds.
 * @returns {object} current-day forecast with measurements from this observation.
 */
export function applyLiveObservation(fitted, history, cutoff) {
  const { date, hour } = forecastClock(cutoff)
  const base = fitted?.date === date ? fitted : undefined
  const day = history.days.find(row => row.date === date)
  const all = Array.from({ length: 24 }, () => ({}))
  const forecasts = {}
  for (const client of history.clients) {
    const observations = day?.hours[client] ?? Array.from({ length: 24 }, () => ({}))
    forecasts[client] = refreshRow(base?.forecasts[client], observations, hour, base?.cutoffHour ?? hour)
    observations.forEach((row, index) => {
      for (const field of ['tokens', 'calls', 'cost', 'cacheTokens', ...TYPE_FIELDS]) {
        all[index][field] = (all[index][field] || 0) + (row[field] || 0)
      }
    })
  }
  forecasts.all = refreshRow(base?.forecasts.all, all, hour, base?.cutoffHour ?? hour)
  return { ...base, version: 2, timeZone: history.timeZone, date, cutoffHour: hour, generatedAt: cutoff,
    calculatedAt: base?.calculatedAt ?? base?.generatedAt, clients: history.clients, forecasts }
}
