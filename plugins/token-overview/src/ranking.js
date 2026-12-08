const TOKEN = 'processedTokens'
const UNIT = { day: '日', week: '周', month: '月' }
const PERIOD_COUNT = { day: ' 个日期', week: ' 个自然周', month: ' 个月份' }
const dayKey = date => date.toISOString().slice(0, 10)
const dateOf = day => new Date(day + 'T00:00:00Z')
const read = (source, metric, index) => Number(source?.[metric]?.[index]) || 0
const total = (source, metric, indices) => indices.reduce((sum, index) => sum + read(source, metric, index), 0)
const shanghaiDay = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' })

export function usagePeriod(day, grain) {
  if (grain === 'day') return [day, day]
  const date = dateOf(day)
  if (grain === 'month') return [day.slice(0, 7) + '-01', dayKey(new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)))]
  date.setUTCDate(date.getUTCDate() - (date.getUTCDay() + 6) % 7)
  const start = dayKey(date)
  date.setUTCDate(date.getUTCDate() + 6)
  return [start, dayKey(date)]
}

function rankingWindow(from, to, grain, start, end, today) {
  const sameDay = grain === 'month' ? from.slice(0, 8) + today.slice(8) : to
  const cutoff = sameDay < to ? sameDay : to
  return { start: from < start ? start : from, end: cutoff > end ? end : cutoff, partial: from < start || cutoff > end }
}

export function rankUsage(data, { start, end, today, grain, client = 'all', estimated = [] }) {
  const source = client === 'all' ? data.dailyTotals : data.dailyClients?.[client]
  const estimates = new Set(estimated)
  const months = grain === 'month'
  const periods = new Map()
  for (const [index, day] of data.days.entries()) {
    if (day < start || day > end || (months && day > today)) continue
    const value = read(source, TOKEN, index)
    if (value <= 0) continue
    const [from, to] = usagePeriod(day, grain)
    if (!periods.has(from)) {
      const window = rankingWindow(from, to, grain, start, end, today)
      if (window.start > window.end) continue
      periods.set(from, {
        from, to, ...window, inProgress: to >= today && end >= today,
        estimated: false, value: 0, indices: [], monthTotal: 0,
      })
    }
    const row = periods.get(from)
    if (months) {
      row.monthTotal += value
      if (day > row.end) continue
    }
    row.indices.push(index)
    row.value += value
    row.estimated ||= estimates.has(day) && (
      client === 'codex' || (client === 'all' && read(data.dailyClients?.codex, TOKEN, index) > 0)
    )
  }
  return [...periods.values()].sort((a, b) => b.value - a.value || a.from.localeCompare(b.from))
}

export function mountRanking(root, { clientName, clientColor, format, compact, escapeHtml }) {
  const find = id => root.querySelector('#' + id)
  const tableBody = find('rankRows')
  const shortDay = day => Number(day.slice(5, 7)) + '月' + Number(day.slice(8, 10)) + '日'
  const title = (period, grain, showYear = false) => {
    const year = day => day.slice(0, 4) + '年'
    const date = day => (showYear ? year(day) : '') + shortDay(day)
    if (grain === 'month') return year(period.from) + Number(period.from.slice(5, 7)) + '月'
    if (grain === 'week') return date(period.from) + ' – ' + date(period.to)
    return date(period.from)
  }
  const chevron = '<svg class="rank-chevron" viewBox="0 0 16 16" aria-hidden="true"><path d="m6 4 4 4-4 4"/></svg>'
  const percent = (value, whole) => whole > 0 ? (value / whole * 100).toFixed(1) + '%' : '—'
  const amount = (n, label = 'Token') => '<span title="' + format(n) + ' ' + label + '">' + compact(n) + '</span>'
  const bar = (value, whole) => '<span class="bar-fill rank-bar" aria-hidden="true" style="width:' + (whole > 0 ? value / whole * 100 : 0) + '%"></span>'
  const dot = id => '<span class="picker-dot" style="background:' + clientColor(id) + '" aria-hidden="true"></span>'
  let dashboard, report, scopeKey, visible = [], grain = 'day', page = 1, size = 10
  let openedSize = false, pageCount = 1, expanded = '', drill = null

  function clientRows(period) {
    const clients = report.client === 'all' ? Object.keys(dashboard.dailyClients || {}) : [report.client]
    return clients.map(id => ({ id, value: total(dashboard.dailyClients?.[id], TOKEN, period.indices) }))
      .filter(item => item.value > 0).sort((a, b) => b.value - a.value)
  }

  function details(period, platforms, columns) {
    const indices = period.indices
    const source = report.client === 'all' ? dashboard.dailyTotals : dashboard.dailyClients?.[report.client]
    const items = [
      [format(period.value), 'Token'],
      [format(total(source, 'cacheReadTokens', indices)), '缓存读取'],
      [format(total(source, 'nonCacheTokens', indices)), '非缓存 Token'],
      [period.estimated ? '—' : format(total(source, 'calls', indices)), '调用'],
    ].map(([value, name]) => '<span><b>' + value + '</b> ' + name + '</span>').join('')
    const contributions = platforms.map(({ id, value }) => '<span class="rank-source" title="' +
      format(value) + ' Token">' + dot(id) + escapeHtml(clientName(id)) +
      ' <b>' + percent(value, period.value) + '</b></span>').join('')
    return '<tr class="rank-details" id="rank-detail-' + period.from + '"><td colspan="' + columns + '"><div>' +
      items + '</div>' + (contributions ? '<div class="rank-contributions">' + contributions + '</div>' : '') + '</td></tr>'
  }

  function render() {
    const { today } = report
    const { start, end } = drill
      ? rankingWindow(drill.period.from, drill.period.to, drill.grain, report.start, report.end, today)
      : report
    const month = grain === 'month'
    const day = grain === 'day'
    const allClients = report.client === 'all'
    const ranked = rankUsage(dashboard, { start, end, grain, today, client: report.client, estimated: report.estimated })
    const highest = ranked[0]?.value || 0
    pageCount = Math.max(1, Math.ceil(ranked.length / size))
    page = Math.min(page, pageCount)
    const offset = (page - 1) * size
    visible = ranked.slice(offset, offset + size)
    const scope = [start + ' 至 ' + end, allClients ? '全部平台' : clientName(report.client)]
    if (report.vendor !== 'all') scope.push(report.vendor)
    if (report.model !== 'all') scope.push(report.model)
    if (report.modelQuery.trim()) scope.push('搜索 ' + report.modelQuery.trim())
    find('rankScope').textContent = scope.join(' · ')
    find('rankBack').hidden = !drill
    find('rankBack').textContent = drill ? '‹ 返回' + UNIT[drill.grain] + '榜' : ''
    find('rankGrains').hidden = Boolean(drill)
    find('rankSubject').textContent = drill ? title(drill.period, drill.grain, true) + ' · 日榜' : ''
    root.querySelectorAll('[data-rank-grain]').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.rankGrain === grain)))
    find('rankTable').classList.toggle('rank-month', month)
    find('rankPeriodColumn').textContent = day ? '日期' : month ? '月份' : '自然周'
    find('rankSourceColumn').textContent = allClients ? '主要平台' : '缓存读取占比'
    find('rankProgressColumn').hidden = !month
    find('rankProgressColumn').textContent = '截至 ' + Number(today.slice(8)) + ' 日'
    find('rankAmountColumn').textContent = month ? '月内总 Token' : '总 Token'
    const showYear = start.slice(0, 4) !== end.slice(0, 4)
    const rows = visible.map((period, index) => {
      const platforms = clientRows(period)
      const main = platforms[0]
      const source = dashboard.dailyClients?.[report.client]
      const cached = total(source, 'cacheReadTokens', period.indices)
      const input = cached + total(source, 'inputTokens', period.indices) + total(source, 'cacheWriteTokens', period.indices)
      const leader = main ? '<span class="rank-source">' + dot(main.id) + escapeHtml(clientName(main.id)) +
        ' <span class="rank-muted">' + percent(main.value, period.value) + '</span></span>' : '—'
      const expandedRow = day && expanded === period.from
      const flags = [period.inProgress ? '统计中' : period.partial ? '部分周期' : '', period.estimated ? '含估算' : '']
        .filter(Boolean).map(label => '<span class="rank-muted">' + label + '</span>').join('')
      const attributes = day ? ' aria-expanded="' + expandedRow + '"' : ' aria-label="查看 ' + title(period, grain, showYear) + ' 日榜"'
      const date = '<button type="button" class="rank-date" data-rank-row="' + index + '"' + attributes + '>' +
        title(period, grain, showYear) + chevron + '</button>' + flags
      const progress = month ? '<td class="rank-progress">' + amount(period.value) +
        '<small title="占所选范围内该月总 Token 的比例">' + percent(period.value, period.monthTotal) + '</small></td>' : ''
      return '<tr class="rank-record' + (expandedRow ? ' is-expanded' : '') + '"><td class="rank-place">' + (offset + index + 1) +
        '</td><td class="rank-period">' + date + '</td><td class="rank-bar-cell">' + bar(period.value, highest) +
        '</td><td class="rank-driver">' + (allClients ? leader : percent(cached, input)) + '</td>' + progress +
        '<td class="cell-primary rank-amount">' + amount(month ? period.monthTotal : period.value) + '</td></tr>' +
        (expandedRow ? details(period, platforms, month ? 6 : 5) : '')
    })
    tableBody.innerHTML = rows.join('') || '<tr><td colspan="' + (month ? 6 : 5) + '" class="empty-cell">当前筛选范围没有用量记录</td></tr>'
    find('rankPageInfo').textContent = visible.length ? (offset + 1) + '–' + (offset + visible.length) + ' / ' + ranked.length + PERIOD_COUNT[grain] : ''
    find('rankFooter').hidden = !visible.length
    find('rankPrev').disabled = page === 1
    find('rankNext').disabled = page === pageCount
    root.querySelectorAll('[data-rank-size]').forEach(button => button.setAttribute('aria-pressed', String(Number(button.dataset.rankSize) === size)))
    find('rankCustomToggle').setAttribute('aria-expanded', String(openedSize))
    find('rankCustomToggle').classList.toggle('is-selected', ![10, 30, 50].includes(size))
    find('rankCustomSize').textContent = [10, 30, 50].includes(size) ? '自定义' : String(size)
    find('rankSizeForm').hidden = !openedSize
  }

  function renderPage() {
    expanded = ''
    render()
  }

  root.addEventListener('click', event => {
    const button = event.target.closest('button')
    if (!button) return
    const { rankGrain, rankSize, rankRow } = button.dataset
    if (rankGrain) {
      grain = rankGrain
      page = 1
      renderPage()
    }
    if (rankSize) {
      size = Number(rankSize)
      page = 1
      openedSize = false
      renderPage()
    }
    if (rankRow !== undefined) {
      const period = visible[Number(rankRow)]
      if (grain !== 'day') {
        drill = { period, grain, page, row: rankRow }
        grain = 'day'
        page = 1
        renderPage()
        find('rankBack').focus({ preventScroll: true })
      } else {
        expanded = expanded === period.from ? '' : period.from
        render()
        tableBody.querySelector('[data-rank-row="' + rankRow + '"]')?.focus({ preventScroll: true })
      }
    }
  })
  find('rankBack').addEventListener('click', () => {
    const { grain: priorGrain, page: priorPage, row } = drill
    grain = priorGrain
    page = priorPage
    drill = null
    renderPage()
    tableBody.querySelector('[data-rank-row="' + row + '"]')?.focus({ preventScroll: true })
  })
  for (const [id, step] of [['rankPrev', -1], ['rankNext', 1]]) find(id).addEventListener('click', () => {
    page += step
    renderPage()
    if (find(id).disabled) find(step < 0 ? 'rankNext' : 'rankPrev').focus({ preventScroll: true })
  })
  find('rankCustomToggle').addEventListener('click', () => {
    openedSize = !openedSize
    render()
    if (openedSize) {
      find('rankSizeNumber').value = size
      find('rankSizeNumber').focus()
      find('rankSizeNumber').select()
    }
  })
  document.addEventListener('pointerdown', event => {
    if (!openedSize || find('rankCustomToggle').contains(event.target) || find('rankSizeForm').contains(event.target)) return
    openedSize = false
    find('rankSizeForm').hidden = true
    find('rankCustomToggle').setAttribute('aria-expanded', 'false')
  })
  find('rankSizeForm').addEventListener('submit', event => {
    event.preventDefault()
    size = find('rankSizeNumber').valueAsNumber
    openedSize = false
    page = 1
    renderPage()
    find('rankCustomToggle').focus({ preventScroll: true })
  })
  find('rankSizeForm').addEventListener('keydown', event => {
    if (event.key !== 'Escape') return
    openedSize = false
    render()
    find('rankCustomToggle').focus({ preventScroll: true })
  })

  return {
    refresh(data, scope) {
      const today = shanghaiDay.format(new Date())
      const next = JSON.stringify([scope.start, scope.end, scope.client, scope.model, scope.vendor, scope.modelQuery])
      if (next === scopeKey && data === dashboard && today === report.today) return
      if (next !== scopeKey) {
        grain = drill?.grain || grain
        drill = null
        page = 1
        expanded = ''
      }
      scopeKey = next
      dashboard = data
      report = { ...scope, today }
      render()
    },
  }
}
