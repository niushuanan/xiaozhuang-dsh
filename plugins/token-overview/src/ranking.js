const TOP_COUNT = 10
const METRICS = {
  processedTokens: '总 Token',
  nonCacheTokens: '非缓存 Token',
  cacheReadTokens: '缓存读取',
}
const UNITS = { day: '日', week: '周', month: '月', year: '年' }

const dayDate = date => new Date(date + 'T00:00:00Z')
const dayKey = date => date.toISOString().slice(0, 10)
const shiftDay = (date, days) => dayKey(new Date(+dayDate(date) + days * 86400000))
const earlier = (a, b) => a < b ? a : b
const later = (a, b) => a > b ? a : b
const readMetric = (source, metric, index) => Number(source?.[metric]?.[index]) || 0
const sumMetric = (source, metric, indices) => indices.reduce((sum, index) => sum + readMetric(source, metric, index), 0)
const shanghaiDay = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' })

export function usagePeriod(day, grain) {
  if (grain === 'day') return [day, day]
  const date = dayDate(day)
  const year = date.getUTCFullYear()
  const month = date.getUTCMonth()
  if (grain === 'year') return [day.slice(0, 4) + '-01-01', day.slice(0, 4) + '-12-31']
  if (grain === 'month') return [day.slice(0, 7) + '-01', dayKey(new Date(Date.UTC(year, month + 1, 0)))]
  const monday = shiftDay(day, -((date.getUTCDay() + 6) % 7))
  return [monday, shiftDay(monday, 6)]
}

/** The same snapshot and metric supply the ranking, top-day summaries and drilldown. */
export function rankUsage(data, { start, end, today, grain, metric, client = 'all', complete, estimated = [], analysis }) {
  const source = client === 'all' ? data.dailyTotals : data.dailyClients?.[client]
  const knownEstimates = new Set(estimated)
  const periods = new Map()
  for (const [index, day] of data.days.entries()) {
    if (day < start || day > end) continue
    const value = readMetric(source, metric, index)
    if (value <= 0 && readMetric(source, 'processedTokens', index) <= 0) continue
    const [from, to] = usagePeriod(day, grain)
    if (!periods.has(from)) {
      const inProgress = to >= today
      const partial = from < start || to > end
      if (complete && (inProgress || partial)) continue
      periods.set(from, {
        from, to, start: later(from, start), end: earlier(to, end),
        inProgress, partial, estimated: false, value: 0, indices: [],
      })
    }
    const period = periods.get(from)
    period.indices.push(index)
    period.value += value
    // The historical estimates belong to Codex. Only label its contribution in scope.
    const estimatedContribution = client === 'codex' || (client === 'all' && readMetric(data.dailyClients?.codex, metric, index) > 0)
    period.estimated ||= knownEstimates.has(day) && estimatedContribution
  }
  const result = [...periods.values()].filter(period => period.value > 0)
  if (analysis) {
    for (const period of result) {
      const top = period.indices.map(index => readMetric(source, metric, index)).filter(value => value > 0)
        .sort((a, b) => b - a).slice(0, TOP_COUNT)
      period.topTotal = top.reduce((sum, value) => sum + value, 0)
      period.topCount = top.length
    }
    return result.reverse()
  }
  return result.sort((a, b) => b.value - a.value || a.from.localeCompare(b.from))
}

export function mountRanking(root, { filterModel, clientName, format, compact }) {
  const find = (id) => root.querySelector('#' + id)
  const pick = (id, options, value) => {
    const select = find(id)
    const unchanged = select.options.length === options.length && options.every(([key, label], i) =>
      select.options[i].value === key && select.options[i].text === label)
    if (!unchanged) select.replaceChildren(...options.map(([key, label]) => new Option(label, key)))
    select.value = value
  }
  const initial = { view: 'rank', grain: 'day', analysis: 'month', range: 'report', client: 'report', model: 'all',
    metric: 'processedTokens', sort: 'desc', complete: false, page: 1, pageSize: 10, sizeMode: '10' }
  let settings = { ...initial }
  let dashboard, report, viewKey, saved, selected, visiblePeriods, pages, viewGrain
  const dialog = find('rankDetail')
  const toolbar = find('rankAdvanced')
  const filters = { client: '全部平台', model: '全部模型' }

  const rangeBounds = () => {
    const first = dashboard.days[0]
    const last = dashboard.days.at(-1)
    // Use the report's Shanghai day keys even when the browser has another timezone.
    if (settings.range === 'report') return [report.start, report.end]
    if (settings.range === 'all') return [first, last]
    if (settings.range === 'custom') return [settings.start, settings.end]
    if (['30', '90'].includes(settings.range)) return [later(first, shiftDay(last, 1 - Number(settings.range))), last]
    if (settings.range.startsWith('this-')) return [later(first, usagePeriod(last, settings.range.slice(5))[0]), last]
    const [begin, finish] = usagePeriod(settings.period || last, settings.range)
    return [later(first, begin), earlier(last, finish)]
  }
  const scopedClient = () => report.client !== 'all' ? report.client : settings.client === 'report' ? 'all' : settings.client

  const shortDay = day => Number(day.slice(5, 7)) + '月' + Number(day.slice(8, 10)) + '日'
  function periodLabel(period, grain, showYear = false) {
    const withYear = day => (showYear || period.from.slice(0, 4) !== period.to.slice(0, 4) ? day.slice(0, 4) + '年' : '') + shortDay(day)
    if (grain === 'day') return withYear(period.from)
    if (grain === 'week') return withYear(period.from) + ' – ' + withYear(period.to)
    if (grain === 'month') return period.from.slice(0, 4) + '年' + Number(period.from.slice(5, 7)) + '月'
    return period.from.slice(0, 4) + '年'
  }

  function updateControls(start, end, client) {
    const rangeGrain = ['year', 'month', 'week'].includes(settings.range) ? settings.range : null
    const clients = report.client === 'all' ? (dashboard.clients || []) : [report.client]
    pick('rankClient', [
      ['report', report.client === 'all' ? filters.client : clientName(report.client)],
      ...clients.filter(id => report.client === 'all').map(id => [id, clientName(id)]),
    ], settings.client)
    const availableModels = [...new Set(dashboard.modelCatalog
      .filter(row => client === 'all' || row.client === client).map(row => row.model))].sort()
    if (!availableModels.includes(settings.model)) settings.model = 'all'
    pick('rankModel', [['all', filters.model], ...availableModels.map(name => [name, name])], settings.model)
    find('rankRange').value = settings.range
    find('rankSelectedPeriod').hidden = !rangeGrain
    find('rankDates').hidden = settings.range !== 'custom'
    if (rangeGrain) {
      const periods = new Map()
      for (const day of dashboard.days) {
        const [from, to] = usagePeriod(day, rangeGrain)
        periods.set(from, periodLabel({ from, to }, rangeGrain, true))
      }
      const options = [...periods].reverse()
      const [selectedPeriod] = usagePeriod(settings.period || dashboard.days.at(-1), rangeGrain)
      pick('rankPeriod', options, selectedPeriod)
    }
    for (const [id, value] of [['rankStart', start], ['rankEnd', end]]) {
      const element = find(id)
      element.min = dashboard.days[0]
      element.max = dashboard.days.at(-1)
      element.value = value || ''
    }
    find('rankMetric').value = settings.metric
    find('rankSort').value = settings.sort
    find('rankComplete').checked = settings.complete
    find('rankSize').value = settings.sizeMode
    find('rankCustomSize').hidden = settings.sizeMode !== 'custom'
    if (document.activeElement !== find('rankSizeNumber')) find('rankSizeNumber').value = settings.pageSize
    find('rankBack').hidden = !saved
    find('rankGrains').hidden = settings.view === 'analysis'
    find('rankAnalysis').hidden = settings.view === 'rank'
    find('rankSortLabel').hidden = settings.view === 'analysis'
    root.querySelectorAll('[data-rank-setting]').forEach(button => {
      button.setAttribute('aria-pressed', String(settings[button.dataset.rankSetting] === button.value))
    })
    const advancedCount = Number(settings.model !== 'all') + Number(settings.metric !== initial.metric) +
      Number(settings.complete) + Number(settings.view === 'rank' && settings.sort === 'asc')
    find('rankMore').textContent = advancedCount ? '更多筛选 · ' + advancedCount : '更多筛选'
    const badges = [
      ['client', settings.client === 'report' ? '' : clientName(client)],
      ['model', settings.model === 'all' ? '' : settings.model],
      ['metric', settings.metric === initial.metric ? '' : METRICS[settings.metric]],
      ['complete', settings.complete ? '只看完整周期' : ''],
      ['sort', settings.view === 'rank' && settings.sort === 'asc' ? '用量从低到高' : ''],
    ]
    find('rankBadges').replaceChildren(...badges.filter(([, label]) => label).map(([key, label]) => {
      const button = document.createElement('button')
      button.type = 'button'
      button.className = 'rank-badge'
      button.dataset.rankClear = key
      button.textContent = label + ' ×'
      button.setAttribute('aria-label', '移除筛选 ' + label)
      return button
    }))
  }

  const percent = (n, whole) => whole > 0 ? (100 * n / whole).toFixed(1) + '%' : '—'
  const bar = (n, whole) => '<span class="rank-track" aria-hidden="true"><span style="width:' +
    (whole > 0 ? (100 * n / whole).toFixed(2) : 0) + '%"></span></span>'

  function render() {
    const [start, end] = rangeBounds()
    const client = scopedClient()
    updateControls(start, end, client)
    const data = filterModel(dashboard, { model: settings.model })
    const analysis = settings.view === 'analysis'
    viewGrain = analysis ? settings.analysis : settings.grain
    const valid = Boolean(start && end && start <= end)
    const ranked = valid ? rankUsage(data, {
      start, end, today: shanghaiDay.format(new Date()), client, grain: viewGrain, metric: settings.metric,
      complete: settings.complete, estimated: report.estimated, analysis,
    }) : []
    const total = ranked.reduce((value, period) => value + period.value, 0)
    const highest = analysis ? null : ranked[0]
    const showYear = start?.slice(0, 4) !== end?.slice(0, 4)
    const label = METRICS[settings.metric]
    const scope = [start + ' 至 ' + end, client === 'all' ? '全部平台' : clientName(client)]
    if (report.model !== 'all') scope.push('报告模型 ' + report.model)
    if (report.vendor !== 'all') scope.push(report.vendor)
    if (report.modelQuery.trim()) scope.push('模型搜索 ' + report.modelQuery.trim())
    find('rankScope').textContent = valid ? scope.join(' · ') : '请选择有效的开始日期和结束日期'
    find('rankTotalLabel').textContent = '区间' + label
    find('rankTotal').textContent = ranked.length ? compact(total) : '—'
    find('rankSecondLabel').textContent = analysis ? '参与对比的周期' : '最高' + UNITS[viewGrain] + '用量'
    find('rankSecond').textContent = analysis ? format(ranked.length) : highest ? compact(highest.value) : '—'
    find('rankPeakDate').textContent = highest ? periodLabel(highest, viewGrain, showYear) : ''
    const topCount = Math.min(ranked.length, TOP_COUNT)
    find('rankThirdLabel').textContent = analysis ? '各期按日取前 10 名' : topCount ? '前 ' + topCount + ' 名占区间用量' : '前 10 名占区间用量'
    find('rankThird').textContent = analysis ? '最多 10 天' : percent(ranked.slice(0, TOP_COUNT).reduce((sum, row) => sum + row.value, 0), total)
    find('rankHeading').classList.toggle('rank-analysis-row', analysis)
    find('rankHeading').innerHTML = analysis
      ? '<span>周期</span><span>前 10 天合计</span><span>前 10 天占比</span><span>全期用量</span><span></span>'
      : '<span>名次</span><span>日期 / 周期</span><span>用量对比</span><span>' + label + '</span><span></span>'
    const order = !analysis && settings.sort === 'asc'
      ? [...ranked].sort((a, b) => a.value - b.value || a.from.localeCompare(b.from)) : ranked
    pages = Math.max(1, Math.ceil(order.length / settings.pageSize))
    settings.page = Math.min(settings.page, pages)
    const offset = (settings.page - 1) * settings.pageSize
    visiblePeriods = order.slice(offset, offset + settings.pageSize)
    const rows = visiblePeriods.map((period, index) => {
      const tags = [period.inProgress ? '统计中' : period.partial ? '部分周期' : '', period.estimated ? '含估算' : '']
      const flags = tags.filter(Boolean).map(text => '<small>' + text + '</small>').join('')
      const date = '<span class="rank-period">' + periodLabel(period, viewGrain, showYear) + flags + '</span>'
      const amount = '<span class="rank-number" title="' + format(period.value) + '">' + (analysis ? compact(period.value) : format(period.value)) + '</span>'
      const ranking = '<span class="rank-position">' + (offset + index + 1) + '</span>' + date + bar(period.value, highest?.value) + amount
      const comparison = date + '<span class="rank-number" title="' + format(period.topTotal) + '">' + compact(period.topTotal) + '</span>' +
        '<span class="rank-share">' + bar(period.topTotal, period.value) + percent(period.topTotal, period.value) + '</span>' + amount
      return '<button type="button" class="rank-row' + (analysis ? ' rank-analysis-row' : '') + '" data-rank-row="' + index +
        '" title="' + period.start + (period.start === period.end ? '' : ' 至 ' + period.end) + '">' +
        (analysis ? comparison : ranking) + '<span class="rank-arrow" aria-hidden="true">›</span></button>'
    })
    find('rankRows').innerHTML = rows.join('') || '<p class="empty-cell">当前范围没有可排名的用量。</p>'
    find('rankPageInfo').textContent = visiblePeriods.length ? '显示 ' + (offset + 1) + '–' + (offset + visiblePeriods.length) + ' 项 · 共 ' + order.length + ' 项' : '共 0 项'
    find('rankPrev').disabled = settings.page <= 1
    find('rankNext').disabled = settings.page >= pages
    find('rankPage').textContent = settings.page + ' / ' + pages
  }

  function drill(period) {
    saved = { ...settings }
    settings = { ...settings, view: 'rank', grain: 'day', range: 'custom', start: period.start, end: period.end, page: 1 }
    if (dialog.open) dialog.close()
    render()
    find('rankBack').focus({ preventScroll: true })
  }

  function openDetail(period, trigger) {
    selected = trigger
    const data = filterModel(dashboard, { model: settings.model })
    const client = scopedClient()
    const source = client === 'all' ? data.dailyTotals : data.dailyClients?.[client]
    const sum = metric => sumMetric(source, metric, period.indices)
    const total = sum('processedTokens')
    find('rankDetailTitle').textContent = periodLabel(period, viewGrain, true)
    find('rankDetailScope').textContent = period.start + (period.start === period.end ? '' : ' 至 ' + period.end) +
      (period.inProgress ? ' · 统计中' : '') + (period.estimated ? ' · 含估算' : '') +
      (settings.model === 'all' ? '' : ' · ' + settings.model)
    find('rankDetailMetrics').innerHTML = Object.entries({ ...METRICS, calls: '模型调用' }).map(([metric, label]) =>
      '<div><span>' + label + '</span><strong>' + format(sum(metric)) + '</strong></div>').join('')
    const platforms = (client === 'all' ? Object.keys(data.dailyClients || {}) : [client])
      .map(id => ({ id, value: sumMetric(data.dailyClients?.[id], 'processedTokens', period.indices) }))
      .filter(item => item.value > 0).sort((a, b) => b.value - a.value)
    find('rankDetailClients').replaceChildren(...platforms.map(({ id, value }) => {
      const row = document.createElement('div')
      row.className = 'rank-detail-row'
      const name = document.createElement('span')
      name.textContent = clientName(id)
      row.innerHTML = bar(value, total) + '<strong>' + format(value) + '</strong>'
      row.prepend(name)
      return row
    }))
    find('rankDailyDetail').hidden = viewGrain === 'day'
    if (viewGrain !== 'day') {
      const daily = new Map(period.indices.map(index => [data.days[index], readMetric(source, settings.metric, index)]))
      const peak = Math.max(1, ...daily.values())
      const bars = []
      for (let day = period.start; day <= period.end; day = shiftDay(day, 1)) {
        const amount = daily.get(day)
        const column = document.createElement('span')
        column.title = day + (amount === undefined ? ' · 无记录' : ' · ' + format(amount) + ' Token')
        column.style.height = Math.max(4, (amount || 0) / peak * 100) + '%'
        if (amount === undefined) column.className = 'rank-no-data'
        bars.push(column)
      }
      find('rankDailyBars').replaceChildren(...bars)
    }
    find('rankDrill').hidden = viewGrain === 'day'
    find('rankDrill').onclick = () => drill(period)
    dialog.showModal()
  }

  function change(key, value) {
    if (key === 'client') settings.model = 'all'
    if (key === 'range') {
      if (value === 'custom') [settings.start, settings.end] = rangeBounds()
      settings.period = null
      saved = null
    }
    settings[key] = value
    settings.page = 1
    render()
  }
  for (const [id, key] of Object.entries({
    rankClient: 'client', rankModel: 'model', rankRange: 'range', rankPeriod: 'period', rankStart: 'start',
    rankEnd: 'end', rankMetric: 'metric', rankSort: 'sort', rankComplete: 'complete',
  })) {
    find(id).addEventListener('change', (event) => change(key, event.target.type === 'checkbox' ? event.target.checked : event.target.value))
  }
  root.addEventListener('click', (event) => {
    const button = event.target.closest('button')
    if (!button) return
    if (button.dataset.rankSetting) change(button.dataset.rankSetting, button.value)
    if (button.dataset.rankClear) change(button.dataset.rankClear, initial[button.dataset.rankClear])
    if (button.dataset.rankRow !== undefined) {
      const row = visiblePeriods[Number(button.dataset.rankRow)]
      if (settings.view === 'analysis') {
        selected = button
        drill(row)
      }
      else openDetail(row, button)
    }
  })
  find('rankMore').addEventListener('click', (event) => {
    toolbar.hidden = !toolbar.hidden
    event.target.setAttribute('aria-expanded', String(!toolbar.hidden))
  })
  find('rankReset').addEventListener('click', () => {
    settings = { ...initial, view: settings.view, grain: settings.grain, analysis: settings.analysis,
      pageSize: settings.pageSize, sizeMode: settings.sizeMode }
    saved = null
    render()
  })
  find('rankBack').addEventListener('click', () => {
    const row = selected?.dataset.rankRow
    settings = saved
    saved = null
    render()
    if (row !== undefined) root.querySelector('[data-rank-row="' + row + '"]')?.focus({ preventScroll: true })
  })
  find('rankSize').addEventListener('change', ({ target }) => {
    settings.sizeMode = target.value
    if (settings.sizeMode === 'custom') {
      render()
      find('rankSizeNumber').focus()
    } else change('pageSize', Number(target.value))
  })
  find('rankSizeNumber').addEventListener('input', ({ target }) => {
    if (target.valueAsNumber >= 1 && target.valueAsNumber <= 500 && Number.isInteger(target.valueAsNumber)) change('pageSize', target.valueAsNumber)
  })
  for (const [id, step] of [['rankPrev', -1], ['rankNext', 1]]) {
    find(id).addEventListener('click', () => {
      settings.page += step
      render()
      if (settings.page === 1 || settings.page === pages) find(step > 0 ? 'rankPrev' : 'rankNext').focus({ preventScroll: true })
    })
  }
  find('rankClose').addEventListener('click', () => dialog.close())
  dialog.addEventListener('close', () => {
    if (selected?.isConnected && !saved) selected.focus({ preventScroll: true })
  })

  return {
    refresh(data, currentReport) {
      const nextKey = [currentReport.start, currentReport.end, currentReport.client, currentReport.model, currentReport.vendor, currentReport.modelQuery].join('|')
      if (viewKey !== nextKey) {
        if (report?.client !== currentReport.client) settings.client = 'report'
        settings.page = 1
        viewKey = nextKey
      }
      dashboard = data
      report = currentReport
      render()
    },
  }
}
