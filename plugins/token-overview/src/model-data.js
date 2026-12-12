/** Model identities and report projections; source records and prices stay untouched. */
export const MODEL_METRICS = [
  'processedTokens', 'nonCacheTokens', 'inputTokens', 'outputTokens',
  'cacheReadTokens', 'cacheWriteTokens', 'reasoningTokens', 'cost', 'calls',
]

/** Normalize spelling and known provider namespaces, retaining versions and variants. */
export function normalizeModelId(value) {
  return String(value || 'unknown').trim().toLowerCase()
    .replace(/^(?:openai|anthropic|deepseek|moonshotai|moonshotai_cn|zai|zhipu|google|xai|qwen|minimax)\//, '')
    .replace(/[\s_]+/g, '-')
}

const emptySeries = (length) => Object.fromEntries(MODEL_METRICS.map(key => [key, Array(length).fill(0)]))
const addSeries = (target, source, length) => {
  for (const key of MODEL_METRICS) {
    for (let index = 0; index < length; index++) target[key][index] += Number(source?.[key]?.[index]) || 0
  }
}

/** Merge equivalent spellings within each platform, preserving raw names for lookup. */
export function normalizeDashboard(data) {
  if (!data) return data
  const rows = new Map()
  const dailyModels = {}
  const length = data.days?.length || 0
  for (const item of data.modelCatalog || []) {
    const model = normalizeModelId(item.model)
    const label = `${item.client}/${model}`
    let row = rows.get(label)
    if (!row) {
      row = { ...item, label, model, aliases: [] }
      rows.set(label, row)
      dailyModels[label] = emptySeries(length)
    }
    row.aliases.push(...(item.aliases || [item.model]))
    addSeries(dailyModels[label], data.dailyModels?.[item.label], length)
  }
  return { ...data, modelCatalog: [...rows.values()], dailyModels }
}

// Match the canonical report's model-family rules for models first seen today.
const VENDORS = [
  ['DeepSeek', /deepseek/], ['月之暗面 Moonshot', /kimi|^k[23](?:$|[-[])|moonshot/],
  ['智谱 AI', /(?:^|[/_.-])glm(?:$|[/_.-]|\d)|chatglm/],
  ['阿里巴巴 Qwen', /qwen|(?:^|[/_.-])qwq(?:$|[/_.-]|\d)/],
  ['MiniMax', /minimax/], ['xAI', /grok|^xai(?:$|[/_.-])/],
  ['Anthropic', /claude/], ['Google', /gemini|gemma/], ['小米 MiMo', /(?:^|[/_.-])mimo(?:$|[/_.-]|\d)/],
  ['NVIDIA', /nemotron/], ['Meta', /llama/], ['Mistral AI', /mistral|codestral|ministral/],
  ['OpenAI', /(?:^|[/_.-])gpt(?:$|[/_.-]|\d)|^(?:codex|o[134])(?:$|[/_.-]|\d)/],
  ['腾讯混元', /hunyuan/], ['字节跳动', /doubao/], ['百度', /ernie/],
  ['Microsoft', /(?:^|[/_.-])phi(?:$|[/_.-]|\d)/],
  ['Amazon', /(?:^|[/_.-])nova(?:$|[/_.-]|\d)/], ['Cohere', /(?:^|[/_.-])command(?:$|[/_.-])/],
]
const PROVIDERS = [
  ['OpenAI', /openai/], ['DeepSeek', /deepseek/], ['月之暗面 Moonshot', /moonshot|kimi-coding/],
  ['智谱 AI', /zhipu|zai/], ['阿里巴巴 Qwen', /qwen|bailian|dashscope|alibaba/], ['MiniMax', /minimax/],
  ['xAI', /xai/], ['Anthropic', /anthropic/], ['Google', /google|gemini/], ['腾讯混元', /tencent|hunyuan/],
  ['字节跳动', /bytedance|volcengine|doubao/], ['百度', /baidu|qianfan|ernie/],
  ['Microsoft', /azure|microsoft/], ['Amazon', /amazon|bedrock|aws/], ['Cohere', /cohere/],
]

function modelVendor(model, provider) {
  if (['unknown', 'other', '<synthetic>'].includes(model)) return '其他厂商'
  return VENDORS.find(([, pattern]) => pattern.test(model))?.[0]
    ?? PROVIDERS.find(([, pattern]) => pattern.test(provider.toLowerCase()))?.[0]
    ?? '其他厂商'
}

/**
 * Replace the day's measurements in the report-owned series and extend the calendar when needed.
 * @param {object} data Normalized dashboard.
 * @param {object} day Complete live contribution for one date.
 * @returns {object} Dashboard with the updated daily series.
 */
export function applyUsageDay(data, day) {
  const prices = data.meta?.report?.pricingRows
  for (const row of day.pricingRows ?? []) {
    if (prices && !prices.some(existing => existing.model === row.model)) prices.push(row)
  }
  let index = data.days.indexOf(day.date)
  if (index === -1) {
    index = data.days.findIndex(date => date > day.date)
    if (index === -1) index = data.days.length
    data.days.splice(index, 0, day.date)
    for (const series of [data.dailyTotals, ...Object.values(data.dailyClients), ...Object.values(data.dailyModels)]) {
      for (const key of MODEL_METRICS) series[key].splice(index, 0, 0)
    }
  } else {
    for (const series of [data.dailyTotals, ...Object.values(data.dailyClients), ...Object.values(data.dailyModels)]) {
      for (const key of MODEL_METRICS) series[key][index] = 0
    }
  }
  const catalog = new Map(data.modelCatalog.map(item => [item.label, item]))
  for (const { client, modelId, providerId = 'unknown', tokens, messages, cost } of day.clients) {
    const model = normalizeModelId(modelId)
    const label = `${client}/${model}`
    if (!catalog.has(label)) {
      const item = { label, model, client, provider: providerId, vendor: modelVendor(model, providerId), aliases: [modelId] }
      data.modelCatalog.push(item)
      catalog.set(label, item)
    }
    const aliases = catalog.get(label).aliases
    if (!aliases.includes(modelId)) aliases.push(modelId)
    if (!data.clients.includes(client)) data.clients.push(client)
    const modelSeries = data.dailyModels[label] ??= emptySeries(data.days.length)
    const clientSeries = data.dailyClients[client] ??= emptySeries(data.days.length)
    const inputTokens = Number(tokens.input) || 0
    const outputTokens = Number(tokens.output) || 0
    const cacheReadTokens = Number(tokens.cacheRead) || 0
    const cacheWriteTokens = Number(tokens.cacheWrite) || 0
    const metrics = { inputTokens, outputTokens, cacheReadTokens, cacheWriteTokens,
      nonCacheTokens: inputTokens + outputTokens, processedTokens: inputTokens + outputTokens + cacheReadTokens + cacheWriteTokens,
      reasoningTokens: Number(tokens.reasoning) || 0, calls: Number(messages) || 0, cost: Number(cost) || 0 }
    for (const series of [data.dailyTotals, clientSeries, modelSeries]) {
      for (const key of MODEL_METRICS) series[key][index] += metrics[key]
    }
  }
  return { ...data }
}

/** Accept Astra6.3 and Astra 6.3 in both search fields without changing recorded model IDs. */
export function normalizeModelQuery(query) {
  return normalizeModelId(query.trim() || ' ').replace(/^astra-?(\d+(?:\.\d+)?)$/, '$1-astra')
}

/** Match the model catalogue without allocating any daily metric series. */
export function matchingModels(catalog, { query = '', vendor = 'all', model = 'all' } = {}) {
  if (!query.trim() && vendor === 'all' && model === 'all') return catalog
  const terms = normalizeModelQuery(query).split(/[\s/-]+/).filter(Boolean)
  return catalog.filter(item => {
    const text = normalizeModelId([item.model, ...(item.aliases || []), item.vendor, item.provider, item.client].join(' '))
    return (!query.trim() || terms.every(term => text.includes(term)))
      && (vendor === 'all' || item.vendor === vendor) && (model === 'all' || item.model === model)
  })
}

/** Project model search and selection into every daily metric without recalculating prices. */
export function filterDashboard(data, filters) {
  const catalog = data.modelCatalog || []
  const modelCatalog = matchingModels(catalog, filters)
  if (modelCatalog === catalog) return data
  const length = data.days?.length || 0
  const dailyTotals = emptySeries(length)
  const dailyClients = Object.fromEntries((data.clients || []).map(client => [client, emptySeries(length)]))
  for (const item of modelCatalog) {
    const source = data.dailyModels[item.label]
    dailyClients[item.client] ||= emptySeries(length)
    addSeries(dailyClients[item.client], source, length)
    addSeries(dailyTotals, source, length)
  }
  return { ...data, modelCatalog, dailyTotals, dailyClients }
}

/** Combine platforms for model-only charts and tables, retaining contributing platform labels. */
export function groupModels(data, client = 'all') {
  const rows = new Map()
  for (const item of data.modelCatalog || []) {
    if (client !== 'all' && item.client !== client) continue
    const key = item.model === 'unknown' || item.model === '<synthetic>' ? item.label : item.model
    let row = rows.get(key)
    if (!row) {
      row = { ...item, label: key, clients: [], source: emptySeries(data.days?.length || 0) }
      rows.set(key, row)
    }
    if (!row.clients.includes(item.client)) row.clients.push(item.client)
    addSeries(row.source, data.dailyModels?.[item.label], data.days?.length || 0)
  }
  return [...rows.values()]
}
