/**
 * Token Overview, Host half.
 *
 * The canonical tokscale-token-report Skill owns collection, fork safety,
 * history recovery, pricing, and measurement semantics. This plugin only
 * schedules that trusted collector, swaps complete report snapshots, and owns
 * the presentation of both the compact Settings surface and the detailed
 * analysis report: the report page ships with this plugin, while the collector
 * directory supplies its data.
 */

import { spawn } from 'node:child_process'
import { open, readFile, rename, stat, writeFile, mkdir, rm } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { pipeline } from 'node:stream/promises'
import { prepareHourlyPricing, withLivePrices } from './hourly-pricing.js'
import { mergeForecastHistory, forecastClock, reportTimestamp } from './forecast-history.js'
import { applyLiveObservation } from './forecast-live.js'
import { FORECAST_MODEL } from './forecast-accuracy.js'
import { createForecastService } from './forecast-service.js'
import { buildUsageJourney } from './journey.js'
import { normalizeModelId } from './model-data.js'

export const name = 'token-overview'
export const inject = ['webServer']

export const ROUTE_PATH = '/plugins/token-overview'
export const REFRESH_INTERVAL_MS = 60 * 60_000
export const FORECAST_INTERVAL_MS = 30_000
const IDLE_FORECAST_INTERVAL_MS = 3 * 60_000
const OTHER_SOURCES_INTERVAL_MS = 2 * 60_000
const FORECAST_FIT_INTERVAL_MS = 4 * 60_000
const LIVE_VIEW_WINDOW_MS = 60_000
const LIVE_RETRY_MS = 15_000
const LIVE_SCAN_TIMEOUT_MS = 135_000
export const RETRY_INTERVAL_MS = 60_000
export const REPORT_SCRIPT = join(homedir(), '.codex', 'skills', 'tokscale-token-report', 'scripts', 'tokscale_token_report.py')
export const DEFAULT_ARTIFACT_ROOT = join(process.env.DSH_HOME || join(homedir(), '.dsh'), 'token-overview')

const SLOT_NAMES = Object.freeze(['a', 'b'])

/** Tokscale client ids carried by the report; DSH is merged from its own sessions. */
export const HOURLY_CLIENTS = Object.freeze([
  'codex', 'claude', 'opencode', 'workbuddy', 'zcode', 'antigravity-cli', 'antigravity-extension',
])
export const HOURLY_RANGE_FILE = 'hourly.range.js'
const HOURS_PER_DAY = 24
const DSH_CLIENT = 'dsh'

const REQUIRED_ARTIFACTS = Object.freeze([
  'runtime.json',
  'hourly.today.json',
  HOURLY_RANGE_FILE,
  'graph.today.json',
  'graph.week.json',
  'graph.month.json',
  'graph.all.json',
  'dashboard.data.json',
  'report.html',
  'data.js',
  'chart.umd.min.js',
])
const REPORT_FILES = new Set(['data.js', 'chart.umd.min.js'])
const REPORT_PAGE = new URL('../assets/report.html', import.meta.url)
const INTRADAY_SCANNER = fileURLToPath(new URL('./intraday-sources.js', import.meta.url))
const OUTPUT_LIMIT = 64 * 1024
const ICON_URL = `${ROUTE_PATH}/assets/token-overview-icon.png`
const ICON_FILE = new URL('../assets/token-overview-icon.png', import.meta.url)

const CLIENT_LABELS = Object.freeze({
  'antigravity-cli': 'Antigravity CLI',
  'antigravity-extension': 'Antigravity Extension',
  claude: 'Claude Code',
  codex: 'Codex',
  dsh: 'DeepSeek Harness',
  opencode: 'OpenCode',
  workbuddy: 'WorkBuddy',
  zcode: 'Z Code',
})

function finite(value) {
  const number = Number(value)
  return Number.isFinite(number) ? number : 0
}

function tokenMetrics(tokens = {}) {
  const inputTokens = finite(tokens.input)
  const outputTokens = finite(tokens.output)
  const cacheReadTokens = finite(tokens.cacheRead)
  const cacheWriteTokens = finite(tokens.cacheWrite)
  const processedTokens = inputTokens + outputTokens + cacheReadTokens + cacheWriteTokens
  return {
    processedTokens,
    nonCacheTokens: inputTokens + outputTokens,
    inputTokens,
    outputTokens,
    cacheReadTokens,
    cacheWriteTokens,
    reasoningTokens: finite(tokens.reasoning),
  }
}

function addMetrics(target, metrics, cost = 0, calls = 0) {
  for (const key of [
    'processedTokens', 'nonCacheTokens', 'inputTokens', 'outputTokens',
    'cacheReadTokens', 'cacheWriteTokens', 'reasoningTokens',
  ]) target[key] += finite(metrics[key])
  target.cost += finite(cost)
  target.calls += finite(calls)
}

function emptyMetrics() {
  return {
    processedTokens: 0,
    nonCacheTokens: 0,
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    reasoningTokens: 0,
    cost: 0,
    calls: 0,
  }
}

function rankedValues(map, limit) {
  return [...map.values()]
    .sort((left, right) => right.processedTokens - left.processedTokens || right.calls - left.calls)
    .slice(0, limit)
    .map((row) => ({
      ...row,
      cacheRatio: row.processedTokens > 0
        ? (row.cacheReadTokens + row.cacheWriteTokens) / row.processedTokens
        : 0,
    }))
}

const shanghaiClock = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23',
})

function localDateKey(value) {
  const date = value instanceof Date ? value : new Date(value)
  return Number.isFinite(date.getTime()) ? shanghaiClock.format(date).slice(0, 10) : ''
}

function localHourKey(value) {
  const date = value instanceof Date ? value : new Date(value)
  return Number.isFinite(date.getTime()) ? shanghaiClock.format(date) + ':00' : ''
}

function trendMetrics(tokens = {}, calls = 0, cost = 0) {
  const inputTokens = finite(tokens.input ?? tokens.inputTokens)
  const outputTokens = finite(tokens.output ?? tokens.outputTokens)
  const cacheReadTokens = finite(tokens.cacheRead ?? tokens.cacheReadTokens)
  const cacheWriteTokens = finite(tokens.cacheWrite ?? tokens.cacheWriteTokens)
  return {
    processedTokens: inputTokens + outputTokens + cacheReadTokens + cacheWriteTokens,
    nonCacheTokens: inputTokens + outputTokens,
    calls: finite(calls),
    cost: finite(cost),
  }
}

function dailyTrend(contributions) {
  return contributions.map((day) => ({
    date: typeof day?.date === 'string' ? day.date : '',
    label: typeof day?.date === 'string' ? day.date.slice(5) : '',
    processedTokens: finite(day?.totals?.processedTokens ?? day?.totals?.tokens),
    nonCacheTokens: finite(day?.totals?.nonCacheTokens),
    calls: finite(day?.totals?.messages),
    cost: finite(day?.totals?.cost),
  }))
}

function monthlyTrend(contributions) {
  const months = new Map()
  for (const day of contributions) {
    const month = typeof day?.date === 'string' ? day.date.slice(0, 7) : ''
    if (month.length !== 7) continue
    const row = months.get(month) ?? { date: month, label: month, processedTokens: 0, nonCacheTokens: 0, calls: 0, cost: 0 }
    row.processedTokens += finite(day?.totals?.processedTokens ?? day?.totals?.tokens)
    row.nonCacheTokens += finite(day?.totals?.nonCacheTokens)
    row.calls += finite(day?.totals?.messages)
    row.cost += finite(day?.totals?.cost)
    months.set(month, row)
  }
  return [...months.values()]
}

/** Parse scanner NDJSON into session records, dropping torn lines individually. */
export function ndjsonSessions(output) {
  const sessions = []
  for (const line of String(output).split('\n')) {
    if (line.trim().length === 0) continue
    try {
      const record = JSON.parse(line)
      if (record?.kind === 'session') sessions.push(record)
    } catch {
      continue
    }
  }
  return sessions
}

export function threeHourTrend(hourly) {
  const entries = Array.isArray(hourly?.entries) ? hourly.entries : []
  const date = typeof hourly?.date === 'string' ? hourly.date : localDateKey(Date.now())
  const buckets = Array.from({ length: 8 }, (_, index) => {
    const start = index * 3
    const end = start + 3
    return {
      date: `${date} ${String(start).padStart(2, '0')}:00`,
      label: `${String(start).padStart(2, '0')}–${String(end).padStart(2, '0')}`,
      processedTokens: 0,
      nonCacheTokens: 0,
      calls: 0,
      cost: 0,
    }
  })
  for (const entry of entries) {
    const hour = Number(String(entry?.hour ?? '').slice(11, 13))
    if (!Number.isInteger(hour) || hour < 0 || hour > 23) continue
    const metrics = trendMetrics(entry, entry?.messageCount, entry?.cost)
    const bucket = buckets[Math.floor(hour / 3)]
    for (const key of ['processedTokens', 'nonCacheTokens', 'calls', 'cost']) bucket[key] += metrics[key]
  }
  return buckets
}

/** Project the published forecast and its observed metrics onto the existing three-hour chart. */
function threeHourForecastTrend(history, forecast) {
  const buckets = threeHourTrend({ date: forecast.date })
  for (const bucket of buckets) bucket.remainingTokens = 0
  const day = history.days.find(row => row.date === forecast.date)
  for (const hour of forecast.forecasts.all.hours) {
    const bucket = buckets[Math.floor(hour.hour / 3)]
    bucket.processedTokens += hour.actual || 0
    bucket.remainingTokens += hour.remaining
    if (hour.actual === null) continue
    for (const client of history.clients) {
      const observation = day?.hours[client]?.[hour.hour]
      const metrics = {
        nonCacheTokens: observation?.cacheTokens == null ? null : Math.max(0, observation.tokens - observation.cacheTokens),
        calls: observation?.calls ?? null,
        cost: observation?.cost ?? null,
      }
      for (const [key, value] of Object.entries(metrics)) {
        bucket[key] = bucket[key] === null || value === null ? null : bucket[key] + value
      }
    }
  }
  return buckets
}

/** Convert one normalized graph artifact into the Settings contract. */
export function summarizeGraph(graph, rankLimit = Number.POSITIVE_INFINITY, trendMode = 'daily') {
  const clientRows = new Map()
  const modelRows = new Map()
  const contributions = Array.isArray(graph?.contributions) ? graph.contributions : []

  for (const day of contributions) {
    for (const entry of Array.isArray(day?.clients) ? day.clients : []) {
      const client = typeof entry?.client === 'string' && entry.client.length > 0 ? entry.client : 'unknown'
      const model = normalizeModelId(entry?.modelId)
      const metrics = tokenMetrics(entry?.tokens)
      const clientRow = clientRows.get(client) ?? { id: client, label: CLIENT_LABELS[client] ?? client, ...emptyMetrics() }
      addMetrics(clientRow, metrics, entry?.cost, entry?.messages)
      clientRows.set(client, clientRow)

      const modelKey = model === 'unknown' || model === '<synthetic>' ? `${client}/${model}` : model
      const modelRow = modelRows.get(modelKey) ?? {
        id: modelKey,
        label: model,
        client,
        clients: [],
        clientLabel: CLIENT_LABELS[client] ?? client,
        ...emptyMetrics(),
      }
      if (!modelRow.clients.includes(client)) modelRow.clients.push(client)
      modelRow.clientLabel = modelRow.clients.map(id => CLIENT_LABELS[id] ?? id).join(' · ')
      addMetrics(modelRow, metrics, entry?.cost, entry?.messages)
      modelRows.set(modelKey, modelRow)
    }
  }

  const summary = graph?.summary ?? {}
  const processedTokens = finite(summary.processedTokens)
  const cacheReadTokens = finite(summary.cacheRead)
  const cacheWriteTokens = finite(summary.cacheWrite)
  const metrics = {
    processedTokens,
    nonCacheTokens: finite(summary.nonCacheTokens),
    inputTokens: finite(summary.input),
    outputTokens: finite(summary.output),
    cacheReadTokens,
    cacheWriteTokens,
    reasoningTokens: finite(summary.reasoning),
    calls: finite(summary.modelCalls ?? summary.calls),
    cost: finite(summary.totalCost ?? summary.cost),
    cacheRatio: processedTokens > 0 ? (cacheReadTokens + cacheWriteTokens) / processedTokens : 0,
    activeDays: finite(summary.activeDays),
    totalDays: finite(summary.totalDays),
  }

  const trend = trendMode === 'monthly' ? monthlyTrend(contributions) : dailyTrend(contributions)

  return {
    range: graph?.meta?.dateRange ?? null,
    metrics,
    clients: rankedValues(clientRows, rankLimit),
    models: rankedValues(modelRows, rankLimit),
    trend,
    trendMeta: trendMode === 'monthly'
      ? { label: '按月处理量', ariaLabel: '全部历史每月处理量柱状图' }
      : { label: '每日处理量', ariaLabel: '每日处理量柱状图' },
  }
}

function dshBoundary(session) {
  if (Number.isInteger(session?.seedLength) && session.seedLength >= 0) return session.seedLength
  if (session?.hasParent && Number.isInteger(session?.firstEndSeedSeq) && session.firstEndSeedSeq >= 0) {
    return session.firstEndSeedSeq + 1
  }
  return 0
}

function pricingCost(tokens, model, pricingRows, fallback = 0) {
  const row = pricingRows.find(candidate => candidate?.model === model && candidate?.status === 'matched')
  if (row === undefined) return fallback
  const fields = [
    ['input', tokens.input],
    ['cacheRead', tokens.cacheRead],
    ['cacheWrite', tokens.cacheWrite],
    ['output', tokens.output],
  ]
  if (fields.some(([key, count]) => finite(count) > 0 && row[key] == null)) return fallback
  return fields.reduce((sum, [key, count]) => sum + finite(count) * finite(row[key]), 0) / 1_000_000
}

/** One counted DSH usage row per model request, in the report's own price basis. */
function* dshUsageRows(sessions, runtime) {
  const pricingRows = Array.isArray(runtime?.pricingRows) ? runtime.pricingRows : []
  for (const session of sessions) {
    const boundary = dshBoundary(session)
    for (const usage of Array.isArray(session?.usage) ? session.usage : []) {
      if (!Number.isInteger(usage?.seq) || usage.seq < boundary || !Number.isInteger(usage?.time)) continue
      const model = String(usage.model ?? 'unknown')
      const reasoning = finite(usage.reasoning)
      const tokens = {
        input: finite(usage.input),
        output: finite(usage.output) + reasoning,
        cacheRead: finite(usage.cacheRead),
        cacheWrite: finite(usage.cacheWrite),
      }
      yield { hour: localHourKey(usage.time), model, provider: usage.provider ?? 'unknown',
        tokens: { ...tokens, reasoning }, reasoning, cost: pricingCost(tokens, model, pricingRows) }
    }
  }
}

/** The report's own closed date range, used for every hourly scan. */
export function reportRange(runtime) {
  const start = typeof runtime?.initialRange?.start === 'string' ? runtime.initialRange.start : ''
  const end = typeof runtime?.initialRange?.end === 'string' ? runtime.initialRange.end : ''
  return start.length === 10 && end.length === 10 ? { start, end } : undefined
}

function isoDays(range) {
  const days = []
  const cursor = new Date(range.start)
  const last = new Date(range.end)
  while (cursor <= last) {
    days.push(cursor.toISOString().slice(0, 10))
    cursor.setUTCDate(cursor.getUTCDate() + 1)
  }
  return days
}

export function mergeHourlyToday(rawHourly, sessions, runtime) {
  const date = localDateKey(Date.now())
  const rows = new Map()
  const add = (hour, payload) => {
    if (!hour.startsWith(date)) return
    const row = rows.get(hour) ?? {
      hour,
      clients: new Set(),
      models: new Set(),
      input: 0,
      output: 0,
      cacheRead: 0,
      cacheWrite: 0,
      reasoning: 0,
      messageCount: 0,
      cost: 0,
    }
    for (const client of payload.clients ?? []) row.clients.add(client)
    for (const model of payload.models ?? []) row.models.add(model)
    for (const key of ['input', 'output', 'cacheRead', 'cacheWrite', 'reasoning', 'messageCount', 'cost']) {
      row[key] += finite(payload[key])
    }
    rows.set(hour, row)
  }

  for (const entry of Array.isArray(rawHourly?.entries) ? rawHourly.entries : []) {
    add(String(entry?.hour ?? ''), entry)
  }

  for (const row of dshUsageRows(sessions, runtime)) {
    add(row.hour, {
      clients: [DSH_CLIENT],
      models: [row.model],
      ...row.tokens,
      reasoning: row.reasoning,
      messageCount: 1,
      cost: row.cost,
    })
  }

  const entries = Array.from({ length: HOURS_PER_DAY }, (_, hour) => {
    const key = `${date} ${String(hour).padStart(2, '0')}:00`
    const row = rows.get(key)
    return row === undefined
      ? { hour: key, clients: [], models: [], input: 0, output: 0, cacheRead: 0, cacheWrite: 0, reasoning: 0, messageCount: 0, cost: 0 }
      : { ...row, clients: [...row.clients].sort(), models: [...row.models].sort() }
  })
  return {
    meta: {
      generatedAt: runtime?.generatedAt,
      bucketHours: 1,
      source: 'Tokscale hourly + fork-safe DSH session scan',
    },
    date,
    entries,
  }
}

/**
 * Build the whole-range by-hour grid for forecast history and offline backtests.
 *
 * Every platform comes from its own Tokscale hourly scan, so the report can
 * filter the heatmaps by platform; DSH requests merge from the fork-safe
 * session scan under the same boundary rule as the daily totals. Each cell is
 * `[...processedTokensPerClient, calls, cost]` for one day and hour.
 */
export function mergeHourlyRange(datasets, sessions, runtime, range) {
  const clients = [...HOURLY_CLIENTS, DSH_CLIENT]
  const days = isoDays(range)
  const dayIndex = new Map(days.map((day, index) => [day, index]))
  const grid = days.map(() => Array.from({ length: HOURS_PER_DAY }, () => ({
    clients: clients.map(() => 0),
    calls: 0,
    cost: 0,
  })))
  const clientMetrics = Object.fromEntries(clients.map(client => [client, days.map(() => Array.from({ length: 24 }, () => [0, 0, 0, 0, 0, 0]))]))
  const addDetail = (client, hour, metrics) => {
    const index = dayIndex.get(String(hour).slice(0, 10))
    const number = Number(String(hour).slice(11, 13))
    if (index === undefined || !Number.isInteger(number) || number < 0 || number > 23) return
    const detail = clientMetrics[client][index][number]
    const values = [metrics.calls, metrics.cost, metrics.inputTokens, metrics.outputTokens, metrics.cacheReadTokens, metrics.cacheWriteTokens]
    values.forEach((value, i) => { detail[i] += finite(value) })
  }

  const target = (hour) => {
    const index = dayIndex.get(String(hour).slice(0, 10))
    const hourNumber = Number(String(hour).slice(11, 13))
    if (index === undefined || !Number.isInteger(hourNumber) || hourNumber < 0 || hourNumber > 23) return undefined
    return grid[index][hourNumber]
  }

  for (const dataset of datasets) {
    const slot = clients.indexOf(dataset?.client)
    if (slot < 0) continue
    for (const entry of Array.isArray(dataset?.entries) ? dataset.entries : []) {
      const cell = target(entry?.hour)
      if (cell === undefined) continue
      const metrics = trendMetrics(entry, entry?.messageCount, entry?.cost)
      cell.clients[slot] += metrics.processedTokens
      cell.calls += metrics.calls
      cell.cost += metrics.cost
      addDetail(dataset.client, entry.hour, { ...tokenMetrics(entry), ...metrics })
    }
  }

  for (const row of dshUsageRows(sessions, runtime)) {
    const cell = target(row.hour)
    if (cell === undefined) continue
    const metrics = trendMetrics(row.tokens, 1, row.cost)
    cell.clients[clients.indexOf(DSH_CLIENT)] += metrics.processedTokens
    cell.calls += metrics.calls
    cell.cost += metrics.cost
    addDetail(DSH_CLIENT, row.hour, { ...tokenMetrics(row.tokens), ...metrics })
  }

  return {
    meta: {
      generatedAt: runtime?.generatedAt,
      source: 'Per-client Tokscale hourly scans + fork-safe DSH session scan',
      basis: 'report-pricing-rows-v1',
      range,
      clients,
    },
    days,
    clientMetrics,
    cells: grid.map((day) => day.map((cell) => [
      ...cell.clients,
      Math.round(cell.calls),
      Number(cell.cost.toFixed(4)),
    ])),
  }
}

/** Fold today's slice of the per-client scans into the daily hourly artifact. */
function foldTodayEntries(datasets, date) {
  const rows = new Map()
  for (const dataset of datasets) {
    for (const entry of Array.isArray(dataset?.entries) ? dataset.entries : []) {
      const hour = String(entry?.hour ?? '')
      if (!hour.startsWith(date)) continue
      const row = rows.get(hour) ?? {
        hour,
        clients: new Set(),
        models: new Set(),
        input: 0,
        output: 0,
        cacheRead: 0,
        cacheWrite: 0,
        reasoning: 0,
        messageCount: 0,
        cost: 0,
      }
      row.clients.add(dataset.client)
      for (const model of Array.isArray(entry?.models) ? entry.models : []) row.models.add(String(model))
      for (const key of ['input', 'output', 'cacheRead', 'cacheWrite', 'reasoning', 'messageCount', 'cost']) {
        row[key] += finite(entry?.[key])
      }
      rows.set(hour, row)
    }
  }
  return {
    entries: [...rows.values()].map((row) => ({
      ...row,
      clients: [...row.clients].sort(),
      models: [...row.models].sort(),
    })),
  }
}

// The native snapshot exposes hourly usage and the measured model breakdown
// for the same deduplicated requests.
async function collectNativeUsage(command, runCommand, pricingDirectory, range, runtime, client, home, includeModels) {
  const cacheFile = join(pricingDirectory, 'cache', 'tui-data-cache.json')
  await rm(cacheFile, { force: true })
  // The native cache writer does not accept --home. CODEX_HOME selects
  // Codex's log directory for this subprocess and its isolated report cache.
  await runCommand(command[0], [...command.slice(1), 'models', '--light', '--write-cache',
    '--since', range.start, '--until', range.end, '--client', client, '--no-spinner', '--offline'],
  { env: { TOKSCALE_CONFIG_DIR: pricingDirectory, RAYON_NUM_THREADS: '2', ...(home ? { CODEX_HOME: home } : {}) } })
  const cache = await readJson(cacheFile)
  if (cache?.reportScope?.since !== range.start || cache.reportScope.until !== range.end ||
      cache.enabledClients?.length !== 1 || cache.enabledClients[0] !== client ||
      !Array.isArray(cache.data?.hourly)) throw new Error('Missing hourly usage in Tokscale cache: ' + client)
  const pricing = runtime.pricingRows ?? []
  const normalize = tokens => client === 'codex' ? { ...tokens, output: tokens.output + tokens.reasoning } : tokens
  const entries = cache.data.hourly.map(({ datetime, tokens, models, cost, messageCount }) => ({
    hour: datetime.slice(0, 16), clients: [client], models: models.map(([model]) => model),
    ...normalize(tokens),
    cost: includeModels && models.length
      ? models.reduce((sum, [model, row]) => sum + pricingCost(normalize(row.tokens), model, pricing, row.cost), 0)
      : cost,
    messageCount,
  }))
  const rows = []
  if (includeModels) {
    for (const day of cache.data.daily) {
      if (day.date !== range.start) continue
      const source = day.sourceBreakdown.find(([id]) => id === client)?.[1]
      for (const [modelId, row] of source?.models ?? []) {
        const tokens = normalize(row.tokens)
        rows.push({ client, modelId, providerId: row.provider, tokens, messages: row.messages,
          cost: pricingCost(tokens, modelId, pricing, row.cost) })
      }
    }
  }
  for (const row of client === 'codex' ? runtime.codexCompactionHours ?? [] : []) {
    const date = row.hour.slice(0, 10)
    if (date < range.start || date > range.end) continue
    const cost = pricingCost(row, row.model, pricing)
    entries.push({ ...row, clients: [client], models: [row.model], cost })
    if (includeModels) {
      const { input, output, cacheRead, cacheWrite, reasoning } = row
      rows.push({ client, modelId: row.model, providerId: row.provider,
        tokens: { input, output, cacheRead, cacheWrite, reasoning }, messages: row.messageCount, cost })
    }
  }
  return { client, entries, rows }
}

function liveContribution(datasets, sessions, runtime, date) {
  const clients = datasets.flatMap(dataset => dataset.rows)
  const models = new Map()
  for (const row of dshUsageRows(sessions, runtime)) {
    if (row.hour.slice(0, 10) !== date) continue
    const key = JSON.stringify([row.provider, row.model])
    const usage = models.get(key) ?? { client: DSH_CLIENT, providerId: row.provider, modelId: row.model,
      messages: 0, cost: 0, tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, reasoning: 0 } }
    for (const field of Object.keys(usage.tokens)) usage.tokens[field] += row.tokens[field]
    usage.cost += row.cost
    usage.messages++
    models.set(key, usage)
  }
  const usage = [...clients, ...models.values()]
  const pricingRows = runtime.livePrices?.filter(row => usage.some(item => item.modelId === row.model))
  return { date, clients: usage, ...(pricingRows?.length ? { pricingRows } : {}) }
}

export async function collectHourlySnapshot(directory, reportScript, runCommand, requestedRange, options = {}) {
  const runtime = options.runtime ?? await readJson(join(directory, 'runtime.json'))
  const command = runtime?.runtime?.command
  if (!Array.isArray(command) || typeof command[0] !== 'string') throw new Error('Tokscale runtime command is unavailable')
  const range = requestedRange || reportRange(runtime)
  if (range === undefined) throw new Error('Tokscale report range is unavailable')
  const pricingRoot = options.pricingRoot ?? directory
  const cache = options.cache
  if (cache && (cache.runtime !== runtime || cache.date !== range.start)) {
    cache.runtime = runtime
    cache.date = range.start
    cache.pricingDirectory = undefined
    cache.codex = undefined
    cache.other = new Map()
  }
  const pricingDirectory = cache?.pricingDirectory ?? await prepareHourlyPricing(pricingRoot, runtime)
  if (cache) cache.pricingDirectory = pricingDirectory
  let codexView
  if (options.intraday && runtime.runtime.version) {
    const view = await runCommand(process.execPath, [INTRADAY_SCANNER, pricingRoot, pricingDirectory, range.start, runtime.runtime.version])
    codexView = JSON.parse(view.stdout)
  }
  const codexHome = codexView?.home
  const sampledAt = Date.now()
  const datasets = []
  for (const client of HOURLY_CLIENTS) {
    if (client === 'codex' && cache?.codex && codexView && !codexView.changed) {
      datasets.push(cache.codex)
      continue
    }
    const previous = cache?.other.get(client)
    if (previous && sampledAt - previous.sampledAt < OTHER_SOURCES_INTERVAL_MS) {
      datasets.push(previous.dataset)
      continue
    }
    if (client === 'codex' && cache) cache.codex = undefined
    if (options.intraday || (client === 'codex' && runtime.codexSideUsage)) {
      const usage = await collectNativeUsage(command, runCommand, pricingDirectory, range, runtime, client,
        client === 'codex' ? codexHome : undefined, options.intraday)
      datasets.push(usage)
      if (cache) {
        if (client === 'codex') cache.codex = usage
        else cache.other.set(client, { sampledAt: Date.now(), dataset: usage })
      }
      continue
    }
    const run = await runCommand(command[0], [
      ...command.slice(1), 'hourly', '--since', range.start, '--until', range.end,
      '--client', client, '--json', '--no-spinner', '--offline',
    ], {
      env: { TOKSCALE_CONFIG_DIR: pricingDirectory, RAYON_NUM_THREADS: '2', ...(client === 'codex' && codexHome ? { CODEX_HOME: codexHome } : {}) },
      captureLimit: Number.POSITIVE_INFINITY,
    })
    datasets.push({ client, ...JSON.parse(run.stdout) })
  }
  let sessions = []
  if (runtime?.dsh?.enabled && typeof runtime?.dsh?.sessionsRoot === 'string') {
    const helper = join(dirname(reportScript), 'dsh_session_scan.mjs')
    const since = options.intraday ? ['--modified-since-ms', String(Date.parse(range.start + 'T00:00:00+08:00')),
      '--usage-cache', join(pricingRoot, 'dsh-sessions.json')] : []
    const scan = await runCommand(process.execPath, [helper, '--root', runtime.dsh.sessionsRoot, ...since], { captureLimit: Number.POSITIVE_INFINITY })
    sessions = ndjsonSessions(scan.stdout)
  }
  const cutoff = Date.now()
  const snapshotRuntime = { ...runtime, generatedAt: new Date(cutoff).toISOString() }
  const hourly = mergeHourlyToday(foldTodayEntries(datasets, localDateKey(cutoff)), sessions, snapshotRuntime)
  hourly.meta.pricingBasis = 'report-pricing-rows-v1'
  const grid = mergeHourlyRange(datasets, sessions, snapshotRuntime, range)
  const contribution = options.intraday ? liveContribution(datasets, sessions, snapshotRuntime, range.start) : undefined
  return { hourly, grid, cutoff, contribution }
}

/** Write a complete hourly report generation and return its forecast inputs. */
export async function writeHourlyArtifact(directory, reportScript, runCommand) {
  const snapshot = await collectHourlySnapshot(directory, reportScript, runCommand)
  const { hourly, grid } = snapshot
  await writeFile(join(directory, 'hourly.today.json'), JSON.stringify(hourly, null, 2), 'utf8')
  await writeFile(join(directory, HOURLY_RANGE_FILE), `window.__TOKSCALE_HOURLY__=${JSON.stringify(grid)};\n`, 'utf8')
  return snapshot
}

async function readJson(filename) {
  return JSON.parse(await readFile(filename, 'utf8'))
}

async function completeSlot(directory) {
  try {
    await Promise.all(REQUIRED_ARTIFACTS.map((filename) => stat(join(directory, filename))))
    return true
  } catch {
    return false
  }
}

async function overviewFromSlot(directory) {
  const [runtime, hourly, today, week, month, all] = await Promise.all([
    readJson(join(directory, 'runtime.json')),
    readJson(join(directory, 'hourly.today.json')),
    readJson(join(directory, 'graph.today.json')),
    readJson(join(directory, 'graph.week.json')),
    readJson(join(directory, 'graph.month.json')),
    readJson(join(directory, 'graph.all.json')),
  ])
  const generatedAt = reportTimestamp(runtime.generatedAt ?? all?.meta?.generatedAt ?? '')
  const history = runtime.history ?? {}
  const recoveries = Array.isArray(history.builtinRecoveries) ? history.builtinRecoveries : []
  const estimatedDates = [...new Set(recoveries.flatMap((item) => Array.isArray(item?.estimatedDates) ? item.estimatedDates : []))]
  const pricing = runtime.pricing ?? {}
  const ranges = {
    today: {
      ...summarizeGraph(today),
      trend: threeHourTrend(hourly),
      trendMeta: { label: '24 小时 · 每 3 小时', ariaLabel: '今日二十四小时每三小时处理量柱状图' },
    },
    week: summarizeGraph(week),
    month: summarizeGraph(month),
    all: summarizeGraph(all, Number.POSITIVE_INFINITY, 'monthly'),
  }
  const clients = ranges.all.clients.map((row) => row.label)
  const daily = dailyTrend(Array.isArray(all.contributions) ? all.contributions : [])
  const journey = buildUsageJourney({ days: daily.map(row => row.date), values: daily.map(row => row.processedTokens), estimatedDates })
  return {
    journey: { firstDate: journey.firstDate, elapsedDays: journey.elapsedDays, activeDays: journey.activeDays, latest: journey.latest, containsEstimates: journey.containsEstimates },
    generatedAt: Number.isFinite(generatedAt) ? generatedAt : Date.now(),
    runtime: {
      version: runtime.runtime?.version ?? all?.meta?.version ?? 'unknown',
      source: runtime.runtime?.source ?? 'unknown',
    },
    semantics: runtime.semantics ?? {},
    pricing: {
      detectedModels: finite(pricing.detectedModels),
      matchedModels: finite(pricing.matchedModels),
      unmatchedModels: Array.isArray(pricing.unmatchedModels) ? pricing.unmatchedModels : [],
    },
    history: {
      protectedDates: finite(history.protectedDates),
      restoredDates: Array.isArray(history.restoredDates) ? history.restoredDates.length : 0,
      estimatedDates,
    },
    dsh: {
      scannedSessions: finite(runtime.dsh?.sessions ?? runtime.dsh?.files ?? runtime.dsh?.scannedSessions ?? runtime.dsh?.sessionsScanned),
      skippedSessions: Array.isArray(runtime.dsh?.errors) ? runtime.dsh.errors.length : 0,
    },
    warnings: Array.isArray(runtime.warnings) ? runtime.warnings.slice(0, 6) : [],
    clients,
    ranges,
  }
}

async function readMarker(root) {
  try {
    const marker = await readJson(join(root, 'active.json'))
    if (!SLOT_NAMES.includes(marker.slot)) return undefined
    const directory = join(root, marker.slot)
    if (!await completeSlot(directory)) return undefined
    return { slot: marker.slot, directory, overview: await overviewFromSlot(directory) }
  } catch {
    return undefined
  }
}

async function detectLatestSlot(root) {
  const candidates = []
  for (const slot of SLOT_NAMES) {
    const directory = join(root, slot)
    if (!await completeSlot(directory)) continue
    try {
      const overview = await overviewFromSlot(directory)
      candidates.push({ slot, directory, overview })
    } catch {}
  }
  return candidates.sort((left, right) => right.overview.generatedAt - left.overview.generatedAt)[0]
}

async function writeMarker(root, slot, generatedAt) {
  const temporary = join(root, `active.${process.pid}.tmp`)
  await writeFile(temporary, JSON.stringify({ slot, generatedAt }), 'utf8')
  await rename(temporary, join(root, 'active.json'))
}

function appendOutput(current, chunk, captureLimit = OUTPUT_LIMIT) {
  const next = current + chunk.toString('utf8')
  if (captureLimit === Number.POSITIVE_INFINITY) return next
  return next.length > captureLimit ? next.slice(-captureLimit) : next
}

function collectorEnvironment() {
  const path = [
    join(homedir(), '.local', 'bin'),
    '/opt/homebrew/bin',
    '/usr/local/bin',
    process.env.PATH,
  ].filter(Boolean).join(':')
  return { ...process.env, PATH: path }
}

/** One in-flight scan per schedule. The report reads complete snapshots. */
export function createCollector(config = {}) {
  const root = typeof config.artifactRoot === 'string' ? config.artifactRoot : DEFAULT_ARTIFACT_ROOT
  const script = typeof config.reportScript === 'string' ? config.reportScript : REPORT_SCRIPT
  const python = typeof config.python === 'string' ? config.python : '/usr/bin/python3'
  const refreshIntervalMs = Number.isFinite(config.refreshIntervalMs) ? config.refreshIntervalMs : REFRESH_INTERVAL_MS
  const forecastIntervalMs = Number.isFinite(config.forecastIntervalMs) ? config.forecastIntervalMs : FORECAST_INTERVAL_MS
  const fitIntervalMs = config.forecastFitIntervalMs ?? FORECAST_FIT_INTERVAL_MS
  const forecastService = createForecastService({ timeoutMs: 150_000 })
  let active, forecast, fitted, liveHistory, liveRange, fitInFlight
  let phase = 'starting', startedAt, nextRefreshAt, nextForecastAt, lastError, forecastError, timer, liveTimer, inFlight, liveInFlight
  let disposed = false, forecastRefreshing = false, deferredUntil, pressureDeferredAt
  const resourcePressureFile = config.resourcePressureFile
  const deferForPressure = async () => {
    if (!resourcePressureFile) return false
    try {
      const sample = await readJson(resourcePressureFile)
      if (Date.now() - sample.sampledAt > 120000 || sample.memoryPressure < 2) return false
      pressureDeferredAt ??= Date.now()
      if (sample.memoryPressure === 2 && Date.now() - pressureDeferredAt >= (config.maxPressureDeferralMs ?? 600000)) return false
      deferredUntil = Date.now() + 60000
      nextRefreshAt = Math.max(nextRefreshAt || 0, deferredUntil)
      return true
    } catch { return false } // An unavailable optional local policy never blocks collection.
  }
  const children = new Set()
  let liveRuntime
  const liveCache = {}
  const liveDays = new Map()
  let lastViewedAt = 0, fitStartedAt = 0
  const snapshot = () => ({
    phase, refreshing: phase === 'refreshing', updatedAt: active?.overview.generatedAt,
    nextRefreshAt, nextForecastAt, startedAt, lastError, forecastError, forecastRefreshing, deferredUntil,
    reportUrl: active === undefined ? undefined : `${ROUTE_PATH}/report/`,
    overview: active && liveRange ? { ...active.overview, ranges: { ...active.overview.ranges, today: liveRange } } : active?.overview,
    forecast,
    usage: [...liveDays.values()],
    forecastStale: Boolean(forecast && (Date.now() - forecast.generatedAt > 5 * 60_000 ||
      forecast.date !== forecastClock(Date.now()).date)),
  })
  const atomicJson = async (file, value) => {
    const temporary = join(root, `${file}.${process.pid}.tmp`)
    await writeFile(temporary, JSON.stringify(value), 'utf8')
    await rename(temporary, join(root, file))
  }
  const publishForecast = (hourlySnapshot, directory) => {
    if (disposed || fitInFlight) return fitInFlight
    const grid = hourlySnapshot?.grid
    const cutoff = hourlySnapshot?.cutoff
    const observations = liveHistory
    const now = Math.max(observations?.updatedAt ?? 0, cutoff ?? 0)
    fitStartedAt = Date.now()
    fitInFlight = (async () => {
      try {
        const { forecast: next, accuracy } = await forecastService.calculate({ root, directory, grid, cutoff, observations, now })
          .finally(() => forecastService.release())
        if (disposed) return
        await atomicJson('forecast-accuracy.json', accuracy)
        fitted = next
        const current = liveHistory?.days[0].date === next.date ? liveHistory : undefined
        forecast = current ? applyLiveObservation(next, current, current.updatedAt) : next
        forecast.trend = current ? threeHourForecastTrend(current, forecast) : threeHourTrend(hourlySnapshot?.hourly)
        await atomicJson('forecast.json', next)
      } catch (error) {
        if (!disposed) forecastError = error instanceof Error ? error.message : String(error)
      }
    })().finally(() => { fitInFlight = undefined })
    return fitInFlight
  }
  const runCommand = (program, args, options = {}) => new Promise((resolve, reject) => {
    if (disposed || options.signal?.aborted) return reject(new Error('Token collector stopped'))
    const captureLimit = options.captureLimit ?? OUTPUT_LIMIT
    let stdout = '', stderr = '', settled = false
    const background = process.platform === 'darwin' && !options.live
    const processGroup = process.platform !== 'win32'
    const child = spawn(background ? '/usr/sbin/taskpolicy' : program, background ? ['-b', program, ...args] : args,
      { env: { ...collectorEnvironment(), TZ: 'Asia/Shanghai', ...options.env }, stdio: ['ignore', 'pipe', 'pipe'], detached: processGroup })
    const cancel = () => {
      if (!child.pid) return
      try { processGroup ? process.kill(-child.pid, 'SIGTERM') : child.kill('SIGTERM') }
      catch (error) { if (error.code !== 'ESRCH') throw error }
    }
    children.add(cancel)
    options.signal?.addEventListener('abort', cancel, { once: true })
    const finish = callback => {
      if (settled) return
      options.signal?.removeEventListener('abort', cancel)
      settled = true
      children.delete(cancel)
      callback()
    }
    child.stdout.on('data', chunk => { stdout = appendOutput(stdout, chunk, captureLimit) })
    child.stderr.on('data', chunk => { stderr = appendOutput(stderr, chunk) })
    child.once('error', error => { finish(() => reject(error)) })
    child.once('close', (exitCode, signal) => { finish(() => {
      if (signal != null) return reject(new Error(`${basename(program)} stopped by ${signal}`))
      const code = exitCode ?? 1
      if (code !== 0) return reject(new Error(`${basename(program)} exited ${code}: ${(stderr || stdout).trim().slice(-1200)}`))
      resolve({ stdout, stderr })
    }) })
  })
  const arm = () => {
    if (disposed) return
    if (timer !== undefined) clearTimeout(timer)
    timer = setTimeout(() => { void refresh() }, Math.max(1000, (nextRefreshAt || Date.now()) - Date.now()))
  }
  const exclusive = job => {
    if (disposed || inFlight) return inFlight || Promise.resolve()
    inFlight = job().finally(() => { inFlight = undefined; arm() })
    return inFlight
  }
  const refresh = () => exclusive(async () => {
    if (await deferForPressure()) return
    deferredUntil = undefined
    pressureDeferredAt = undefined
    const runStartedAt = Date.now()
    startedAt = runStartedAt
    phase = 'refreshing'
    lastError = undefined
    await mkdir(root, { recursive: true })
    const slot = active?.slot === 'a' ? 'b' : 'a'
    const directory = join(root, slot)
    await mkdir(directory, { recursive: true })
    try {
      await runCommand(python, [script, '--out-dir', directory, '--no-open', '--ttl-hours', '0'])
      const hourlySnapshot = await writeHourlyArtifact(directory, script, runCommand)
      if (!await completeSlot(directory)) throw new Error('collector completed without the required report artifacts')
      const overview = await overviewFromSlot(directory)
      if (disposed) return
      await writeMarker(root, slot, overview.generatedAt)
      active = { slot, directory, overview }
      phase = 'ready'
      nextRefreshAt = Math.max(Date.now() + 1000, runStartedAt + refreshIntervalMs)
      liveRuntime = undefined
      if (!liveInFlight && liveTimer === undefined) {
        nextForecastAt = Date.now()
        armLive()
      }
      // Publish the report first, then reconcile closed days for subsequent fits.
      if (fitInFlight) await fitInFlight
      await publishForecast(hourlySnapshot, directory)
    } catch (error) {
      if (disposed) return
      phase = active === undefined ? 'error' : 'stale'
      lastError = error instanceof Error ? error.message : String(error)
      nextRefreshAt = Date.now() + Math.min(RETRY_INTERVAL_MS, refreshIntervalMs)
    } finally { startedAt = undefined }
  })
  const armLive = () => {
    if (disposed || !active) return
    if (liveTimer !== undefined) clearTimeout(liveTimer)
    liveTimer = setTimeout(() => { void refreshForecast() }, Math.max(1000, nextForecastAt - Date.now()))
  }
  const refreshForecast = () => {
    if (disposed || liveInFlight || !active) return liveInFlight ?? Promise.resolve()
    const directory = active.directory
    const started = Date.now()
    forecastRefreshing = true
    liveInFlight = (async () => {
      try {
        const date = forecastClock(started).date
        const signal = AbortSignal.timeout(LIVE_SCAN_TIMEOUT_MS)
        if (liveRuntime?.directory !== directory) {
          const runtime = await readJson(join(directory, 'runtime.json'))
          liveRuntime = { directory, data: await withLivePrices(runtime) }
        }
        const hourlySnapshot = await collectHourlySnapshot(directory, script,
          (program, args, options) => runCommand(program, args, { ...options, signal, live: true }),
          { start: date, end: date }, { intraday: true, pricingRoot: join(root, 'intraday'), runtime: liveRuntime.data,
            cache: liveRuntime.data.runtime?.version === '4.24.0' ? liveCache : undefined })
        if (disposed) return
        if (forecastClock(hourlySnapshot.cutoff).date !== date) {
          nextForecastAt = Date.now()
          return
        }
        const contribution = hourlySnapshot.contribution
        const current = mergeForecastHistory(null, hourlySnapshot.grid, { days: [] }, hourlySnapshot.cutoff)
        const metrics = tokenMetrics(hourlySnapshot.hourly.entries.reduce((total, entry) => {
          for (const field of ['input', 'output', 'cacheRead', 'cacheWrite', 'reasoning']) total[field] += entry[field]
          return total
        }, { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, reasoning: 0 }))
        const summary = { input: metrics.inputTokens, output: metrics.outputTokens, cacheRead: metrics.cacheReadTokens,
          cacheWrite: metrics.cacheWriteTokens, reasoning: metrics.reasoningTokens, processedTokens: metrics.processedTokens,
          nonCacheTokens: metrics.nonCacheTokens, activeDays: Number(metrics.processedTokens > 0), totalDays: 1,
          modelCalls: hourlySnapshot.hourly.entries.reduce((sum, entry) => sum + entry.messageCount, 0),
          cost: hourlySnapshot.hourly.entries.reduce((sum, entry) => sum + entry.cost, 0) }
        const reduced = summarizeGraph({ summary, meta: { dateRange: { start: date, end: date } }, contributions: [contribution] })
        const measured = reduced.clients.reduce((sum, row) => sum + row.processedTokens, 0)
        const measuredCalls = reduced.clients.reduce((sum, row) => sum + row.calls, 0)
        if (measured !== metrics.processedTokens || measuredCalls !== summary.modelCalls) {
          throw new Error('今日模型用量与小时用量不一致')
        }
        liveHistory = current
        const previous = liveDays.get(date)
        liveDays.set(date, { ...contribution, observedAt: hourlySnapshot.cutoff,
          revision: previous && JSON.stringify(previous.clients) === JSON.stringify(contribution.clients)
            ? previous.revision : hourlySnapshot.cutoff })
        for (const [day, sample] of liveDays) {
          if (day !== date && sample.observedAt < active.overview.generatedAt) liveDays.delete(day)
        }
        const next = applyLiveObservation(fitted, liveHistory, hourlySnapshot.cutoff)
        next.trend = threeHourForecastTrend(liveHistory, next)
        liveRange = { ...reduced, generatedAt: hourlySnapshot.cutoff, trend: next.trend,
          trendMeta: { label: '24 小时 · 每 3 小时', ariaLabel: '今日二十四小时每三小时处理量柱状图' } }
        const interval = Date.now() - lastViewedAt < LIVE_VIEW_WINDOW_MS ? forecastIntervalMs : IDLE_FORECAST_INTERVAL_MS
        next.nextRefreshAt = Math.max(started + interval, Date.now())
        forecast = next
        forecastError = undefined
        nextForecastAt = next.nextRefreshAt
        const viewed = Date.now() - lastViewedAt < LIVE_VIEW_WINDOW_MS
        if (fitted?.date !== date || viewed) {
          const interval = fitted?.date !== date ? LIVE_RETRY_MS : fitIntervalMs
          if (Date.now() - fitStartedAt >= interval) void publishForecast()
        }
      } catch (error) {
        forecastError = error instanceof Error ? error.message : String(error)
        nextForecastAt = Date.now() + Math.min(LIVE_RETRY_MS, forecastIntervalMs)
      } finally {
        forecastRefreshing = false
        liveInFlight = undefined
        armLive()
      }
    })()
    return liveInFlight
  }
  const requestLive = () => {
    lastViewedAt = Date.now()
    if (liveInFlight || !active || disposed) return
    const due = Math.min(nextForecastAt, (forecast?.generatedAt || 0) + forecastIntervalMs)
    if (due < nextForecastAt) {
      nextForecastAt = due
      armLive()
    }
  }
  const reportData = () => active && { generatedAt: active.overview.generatedAt, file: join(active.directory, 'dashboard.data.json') }
  const start = async () => {
    await mkdir(root, { recursive: true })
    active = await readMarker(root) ?? await detectLatestSlot(root)
    try {
      const saved = await readJson(join(root, 'forecast.json'))
      if (saved?.model === FORECAST_MODEL && saved.date === forecastClock(Date.now()).date) fitted = forecast = saved
    } catch (error) { if (error.code !== 'ENOENT') forecastError = error.message }
    nextForecastAt = Date.now()
    if (active !== undefined) {
      phase = 'ready'
      const age = Date.now() - active.overview.generatedAt
      const openedToday = forecastClock(active.overview.generatedAt).date === forecastClock(Date.now()).date
      nextRefreshAt = openedToday && age < refreshIntervalMs ? Date.now() + refreshIntervalMs - age : Date.now()
    } else nextRefreshAt = Date.now()
    arm()
    armLive()
  }
  const dispose = async () => {
    disposed = true
    if (timer !== undefined) clearTimeout(timer)
    if (liveTimer !== undefined) clearTimeout(liveTimer)
    for (const cancel of children) cancel()
    await forecastService.dispose()
    await Promise.all([inFlight, liveInFlight, fitInFlight])
  }
  return { start, refresh, refreshForecast, requestLive, dispose, snapshot, reportData, reportDirectory: () => active?.directory }
}

function json(res, status, body) {
  res.statusCode = status
  res.setHeader('Content-Type', 'application/json; charset=utf-8')
  res.setHeader('Cache-Control', 'no-store')
  res.end(JSON.stringify(body))
}

function contentType(filename) {
  if (filename === 'report.html') return 'text/html; charset=utf-8'
  if (filename.endsWith('.js')) return 'text/javascript; charset=utf-8'
  if (filename.endsWith('.css')) return 'text/css; charset=utf-8'
  return 'application/octet-stream'
}

function createHandler(collector) {
  return async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1')
    if (url.pathname === ICON_URL) {
      if (req.method !== 'GET') return json(res, 405, { error: 'method not allowed' })
      try {
        const data = await readFile(ICON_FILE)
        res.statusCode = 200
        res.setHeader('Content-Type', 'image/png')
        res.setHeader('Cache-Control', 'public, max-age=3600')
        return res.end(data)
      } catch (error) {
        return json(res, 500, { error: error instanceof Error ? error.message : String(error) })
      }
    }
    if (url.pathname === `${ROUTE_PATH}/api/status`) {
      if (req.method !== 'GET') return json(res, 405, { error: 'method not allowed' })
      if (url.searchParams.has('live')) collector.requestLive()
      return json(res, 200, collector.snapshot())
    }
    if (url.pathname === `${ROUTE_PATH}/api/forecast`) {
      if (req.method !== 'GET') return json(res, 405, { error: 'method not allowed' })
      if (url.searchParams.has('live')) collector.requestLive()
      const status = collector.snapshot()
      if (!status.forecast) return json(res, 503, { error: status.lastError || '正在生成今日预测' })
      return json(res, 200, { ...status.forecast, nextRefreshAt: status.nextForecastAt,
        refreshing: status.forecastRefreshing,
        refreshError: status.forecastError,
        stale: status.forecastStale, usage: status.usage })
    }
    if (url.pathname === `${ROUTE_PATH}/api/report-data`) {
      if (req.method !== 'GET') return json(res, 405, { error: 'method not allowed' })
      const report = collector.reportData()
      if (!report) return json(res, 503, { error: '报告正在生成' })
      const modified = new Date(report.generatedAt).toUTCString()
      res.setHeader('Last-Modified', modified)
      const since = req.headers?.['if-modified-since']
      if (since && Number.isFinite(Date.parse(since)) && Date.parse(since) >= Date.parse(modified)) {
        res.statusCode = 304
        res.setHeader('Cache-Control', 'private, no-cache')
        return res.end()
      }
      let file
      try { file = await open(report.file) }
      catch (error) { return json(res, 503, { error: error.message }) }
      res.statusCode = 200
      res.setHeader('Content-Type', 'application/json; charset=utf-8')
      res.setHeader('Cache-Control', 'private, no-cache')
      try {
        res.write('{"generatedAt":' + report.generatedAt + ',"data":')
        await pipeline(file.createReadStream(), res, { end: false })
        return res.end('}')
      } catch (error) {
        return res.destroy(error)
      }
    }
    if (url.pathname === `${ROUTE_PATH}/report`) {
      res.statusCode = 302
      res.setHeader('Location', `${ROUTE_PATH}/report/`)
      return res.end()
    }
    if (!url.pathname.startsWith(`${ROUTE_PATH}/report/`)) return json(res, 404, { error: 'not found' })
    if (req.method !== 'GET') return json(res, 405, { error: 'method not allowed' })
    const requested = url.pathname.endsWith('/report/') ? 'report.html' : basename(url.pathname)
    const isReportPage = requested === 'report.html'
    const isForecastAsset = requested === 'forecast.js' || requested === 'forecast.css'
    if (!isReportPage && !isForecastAsset && !REPORT_FILES.has(requested)) return json(res, 404, { error: 'not found' })
    const directory = collector.reportDirectory()
    if (directory === undefined && !isReportPage && !isForecastAsset) return json(res, 503, { error: '报告正在生成' })
    try {
      const data = await readFile(isReportPage ? REPORT_PAGE : isForecastAsset ? new URL(`../assets/${requested}`, import.meta.url) : join(directory, requested))
      res.statusCode = 200
      res.setHeader('Content-Type', contentType(requested))
      res.setHeader('Cache-Control', 'no-store')
      res.end(data)
    } catch (error) {
      json(res, 500, { error: error instanceof Error ? error.message : String(error) })
    }
  }
}

export function apply(ctx, config = {}) {
  const collector = createCollector(config)
  const unregister = ctx.webServer.register({
    kind: 'prefix',
    path: ROUTE_PATH,
    handler: createHandler(collector),
  })
  void collector.start()
  ctx.effect(() => async () => {
    unregister()
    await collector.dispose()
  }, 'token-overview: canonical report and intraday forecast collector')
}
