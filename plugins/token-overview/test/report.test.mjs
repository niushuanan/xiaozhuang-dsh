import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { runInNewContext } from 'node:vm'
import test from 'node:test'

test('momentum uses the selected period count for its average and growth rate', async () => {
  const page = await readFile(new URL('../assets/report.html', import.meta.url), 'utf8')
  const source = page.match(/<script>\s*([\s\S]*?)<\/script>/)[1]
  assert.match(page.match(/<input id="momentumWindow"[^>]+>/)?.[0] || '', /max="97"/)
  const days = Array.from({ length: 98 }, (_, i) => new Date(Date.UTC(2026, 9, i + 1)).toISOString().slice(0, 10))
  for (const { periods, average, rate } of [
    { periods: 1, average: 98, rate: 100 / 97 },
    { periods: 7, average: 95, rate: 100 / 94 },
    { periods: 97, average: 50, rate: 100 / 49 },
  ]) {
    const fields = {}
    const result = runInNewContext(source + `
      state.start = DATA.days[0]; state.end = DATA.days.at(-1); state.momentumWindow = ${periods};
      let chart; drawChart = (name, config) => { chart = config; };
      renderMomentum(activeIndices()); chart;`, {
      window: { __TOKSCALE_DATA__: { days, dailyTotals: { processedTokens: days.map((_, i) => i + 1) } }, addEventListener() {} },
      document: { getElementById: id => fields[id] ||= { classList: { toggle() {} } }, querySelector: () => null },
      setInterval: () => 1, clearInterval() {}, Intl, Date,
    })
    assert.equal(result.data.datasets[1].data.at(-1), average, `${periods}-period mean`)
    assert.equal(result.data.datasets[1].data.filter(value => value !== null).length, days.length + 1 - periods)
    assert.ok(Math.abs(result.data.datasets[2].data.at(-1) - rate) < 1e-10, `${periods}-period growth`)
    assert.equal(result.data.datasets[1].label, `${periods} 期移动平均`)
    assert.match(fields.momentumCaption.textContent, new RegExp(`${periods} 期均线`))
  }
})

test('momentum explains when the selected window has too few periods', async () => {
  const page = await readFile(new URL('../assets/report.html', import.meta.url), 'utf8')
  const source = page.match(/<script>\s*([\s\S]*?)<\/script>/)[1]
  const fields = {}
  const result = runInNewContext(source + `
    state.start = DATA.days[0]; state.end = DATA.days.at(-1); state.momentumWindow = 97;
    let chart; drawChart = (name, config) => { chart = config; };
    renderMomentum(activeIndices()); chart;`, {
    window: { __TOKSCALE_DATA__: { days: ['2026-10-01', '2026-10-02'], dailyTotals: { processedTokens: [10, 20] } }, addEventListener() {} },
    document: { getElementById: id => fields[id] ||= { classList: { toggle() {} } }, querySelector: () => null },
    setInterval: () => 1, clearInterval() {}, Intl, Date,
  })
  assert.deepEqual(Array.from(result.data.datasets[1].data), [null, null])
  assert.match(fields.momentumCaption.textContent, /不足 97 期/)
  assert.doesNotMatch(fields.momentumCaption.textContent, /均线 0/)
})

test('momentum breaks down platforms, cache reuse and model calls within the current filters', async () => {
  const page = await readFile(new URL('../assets/report.html', import.meta.url), 'utf8')
  const source = page.match(/<script>\s*([\s\S]*?)<\/script>/)[1]
  const days = ['2026-11-02', '2026-11-03', '2026-11-09']
  const codex = { processedTokens: [100, 300, 60], calls: [1, 3, 0], inputTokens: [40, 100, 30], cacheReadTokens: [20, 180, 20], cacheWriteTokens: [20, 0, 0] }
  const dsh = { processedTokens: [50, 80, 10], calls: [2, 4, 1] }
  const fields = {}
  const views = runInNewContext(source + `
    state.start = DATA.days[0]; state.end = DATA.days.at(-1); state.grain = 'week';
    let chart; drawChart = (id, config) => { chart = config; };
    function view(mode) {
      state.momentumView = mode;
      renderMomentum(activeIndices());
      return Object.fromEntries(chart.data.datasets.map(row => [row.label, row.data]));
    }
    const platforms = view('platforms');
    state.client = 'codex';
    ({ platforms, cache: view('cache'), calls: view('calls'), caption: document.getElementById('momentumCaption').textContent });`, {
    window: { __TOKSCALE_DATA__: { days, clients: ['codex', 'dsh'], dailyClients: { codex, dsh } }, addEventListener() {} },
    document: { getElementById: id => fields[id] ||= { classList: { toggle() {} } }, querySelector: () => null },
    setInterval: () => 1, clearInterval() {}, Intl, Date,
  })
  assert.deepEqual(Array.from(views.platforms.Codex), [400, 60])
  assert.deepEqual(Array.from(views.platforms.DSH), [130, 10])
  assert.deepEqual(Array.from(views.cache['缓存读取']), [200, 20])
  assert.deepEqual(Array.from(views.cache['缓存写入']), [20, 0])
  assert.ok(Math.abs(views.cache['缓存读取占输入'][0] - 100 * 200 / 360) < 1e-10)
  assert.deepEqual(Array.from(views.calls['模型调用']), [4, 0])
  assert.deepEqual(Array.from(views.calls['每次调用 Token']), [100, null])
  assert.match(views.caption, /缺少调用记录/)
})

test('cumulative growth continues one month with a separate forecast and uncertainty band', async () => {
  const page = await readFile(new URL('../assets/report.html', import.meta.url), 'utf8')
  const source = page.match(/<script>\s*([\s\S]*?)<\/script>/)[1]
  const days = Array.from({ length: 100 }, (_, i) => new Date(Date.UTC(2026, 5, i + 1)).toISOString().slice(0, 10))
  const fields = {}
  const captured = runInNewContext(source + `
    state.start = DATA.days[0]; state.end = DATA.days.at(-1);
    renderJourney = () => {}; milestoneAnnotations = () => ({});
    let chart; drawChart = (name, config) => { chart = config; }; caption = () => {};
    renderCumulative(activeIndices()); chart;`, {
    window: { __TOKSCALE_DATA__: { days, dailyTotals: { processedTokens: days.map((_, i) => 100 + i) } }, addEventListener() {} },
    document: { getElementById: id => fields[id] ||= { classList: { toggle() {} } }, querySelector: () => null },
    setInterval: () => 1, clearInterval() {}, Intl, Date,
  })
  assert.ok(captured.data.labels.at(-1) > days.at(-1))
  const predicted = captured.data.datasets.find(row => row.label === '未来一个月预测')
  assert.ok(predicted.borderDash.length)
  assert.equal(predicted.data[days.length - 1], 14950)
  assert.ok(captured.data.datasets.some(row => row.label === '80% 预测范围'))
})

test('model chart combines the same model across platforms without losing tokens or cost', async () => {
  const page = await readFile(new URL('../assets/report.html', import.meta.url), 'utf8')
  const source = page.match(/<script>\s*([\s\S]*?)<\/script>/)[1]
  const data = {
    days: ['2026-10-20'],
    modelCatalog: [
      { label: 'codex/deepseek-flash', client: 'codex', model: 'deepseek-flash', vendor: 'DeepSeek' },
      { label: 'zcode/DeepSeek_Flash', client: 'zcode', model: 'DeepSeek_Flash', vendor: 'DeepSeek' },
      { label: 'dsh/DeepSeek-V4-Pro', client: 'dsh', model: 'DeepSeek-V4-Pro', vendor: 'DeepSeek' },
    ],
    dailyModels: {
      'codex/deepseek-flash': { processedTokens: [100], cost: [1] },
      'zcode/DeepSeek_Flash': { processedTokens: [200], cost: [2] },
      'dsh/DeepSeek-V4-Pro': { processedTokens: [50], cost: [3] },
    },
  }
  const result = runInNewContext(source + `\nstate.start = state.end = '2026-10-20';
    const tokens = modelStackSeries([0], 'processedTokens');
    const cost = modelStackSeries([0], 'cost');
    ({ labels: tokens.series.map(row => row.label), tokens: tokens.series.map(row => tokens.seriesOf(row.id, 0)),
       cost: cost.series.reduce((sum, row) => sum + cost.seriesOf(row.id, 0), 0) });`, {
    window: { __TOKSCALE_DATA__: data, addEventListener() {} },
    document: { getElementById: () => ({ classList: { toggle() {} } }), querySelector: () => null },
    setInterval: () => 1, clearInterval() {}, Intl, Date,
  })
  assert.deepEqual(Array.from(result.labels), ['deepseek-flash', 'deepseek-v4-pro'])
  assert.deepEqual(Array.from(result.tokens), [300, 50])
  assert.equal(result.cost, 6)
})

test('Token consumption replaces today with the latest measured types in the forecast', async () => {
  const page = await readFile(new URL('../assets/report.html', import.meta.url), 'utf8')
  const source = page.match(/<script>\s*([\s\S]*?)<\/script>/)[1]
  const data = {
    days: ['2026-12-08', '2026-12-09'],
    meta: { generatedAt: '2026-12-09T11:37:00Z' },
    dailyTotals: { inputTokens: [50, 45], cacheReadTokens: [500, 400], cacheWriteTokens: [5, 0], outputTokens: [10, 5] },
    dailyClients: { codex: { inputTokens: [40, 30], cacheReadTokens: [480, 300], cacheWriteTokens: [3, 0], outputTokens: [8, 4] } },
  }
  const payload = {
    date: data.days.at(-1),
    generatedAt: Date.parse('2026-12-09T12:30:00Z'),
    forecasts: {
      all: { actual: 920, actualByType: { inputTokens: 60, cacheReadTokens: 844, cacheWriteTokens: 4, outputTokens: 12 } },
      codex: { actual: 640, actualByType: { inputTokens: 40, cacheReadTokens: 590, cacheWriteTokens: 2, outputTokens: 8 } },
    },
  }
  const fields = {}
  let receiveForecast
  class FixedDate extends Date {
    constructor(value = payload.generatedAt) { super(value) }
  }
  class Chart {
    constructor(canvas, { data }) { this.data = data }
    destroy() {}
    update() {}
  }
  const views = runInNewContext(source + `
    window.Chart = Chart;
    state.start = DATA.days[0]; state.end = DATA.days.at(-1);
    const indices = activeIndices();
    const series = () => tokenChart.data.datasets.map(row => row.data);
    renderTokenChart(indices);
    const before = series();
    receive(payload);
    const after = series();
    const chartCaption = document.getElementById('tokenCaption').textContent;
    state.client = 'codex'; state.grain = 'week';
    renderTokenChart(indices);
    const platformWeek = series();
    state.modelQuery = 'gpt';
    renderTokenChart(indices);
    JSON.stringify({ before, after, chartCaption, platformWeek, filteredWeek: series() });`, {
    window: { __TOKSCALE_DATA__: data, TokenDailyForecast: { start(callback) { receiveForecast = callback } }, addEventListener() {} },
    document: { getElementById: id => fields[id] ||= { classList: { toggle() {} } }, querySelector: () => null },
    setInterval: () => 1, clearInterval() {}, Intl, Date: FixedDate, Chart, payload,
    receive: snapshot => receiveForecast?.(snapshot),
  })
  const result = JSON.parse(views)
  assert.deepEqual(result.before, [[50, 45], [500, 400], [5, 0], [10, 5]])
  assert.deepEqual(result.after, [[50, 60], [500, 844], [5, 4], [10, 12]])
  assert.match(result.chartCaption, /今天截至 20:30 · 920 Token/)
  assert.deepEqual(result.platformWeek, [[80], [1070], [5], [16]])
  assert.deepEqual(result.filteredWeek, [[70], [780], [3], [12]])
})

test('daily forecast renders daily totals, hourly chart and collapsed uncertainty', async () => {
  const source = await readFile(new URL('../assets/forecast.js', import.meta.url), 'utf8')
  const root = { innerHTML: '', querySelector: () => null, querySelectorAll: () => [] }
  const window = { addEventListener() {} }
  runInNewContext(source, { window, document: { getElementById: () => root }, Intl, Date, setInterval: () => 1, clearInterval() {}, fetch() {} })
  const row = { total: 1000, actual: 400, remaining: 600, lower: 700, upper: 1400, prior: 800,
    hours: Array.from({ length: 24 }, (_, hour) => ({ hour, actual: hour < 8 ? 50 : null, remaining: hour >= 8 ? 37.5 : 0 })),
    comparisons: { yesterday: { available: false }, week: { days: 6 } },
    reliability: { provisional: true, hourlyDays: 6, dailyDays: 80, excludedDays: 74, calibrationDays: 6 },
    backtest: { byHour: [{ hour: 8, samples: 6, wape: .2, mae: 100 }] }, revision: null }
  window.TokenDailyForecast.render({ date: '2026-10-15', generatedAt: 1792022400000, clients: ['codex'], forecasts: { all: row, codex: row } })
  assert.match(root.innerHTML, /今日预计|全天预计/)
  assert.match(root.innerHTML, /预测范围/)
  assert.match(root.innerHTML, /小时记录不足|暂定|样本/)
  assert.match(root.innerHTML, /dailyForecastChart/)
  assert.match(root.innerHTML, /今日已用|预计剩余/)
  assert.match(root.innerHTML, /昨天小时记录不完整，暂无法对比/)
  assert.doesNotMatch(root.innerHTML, /NaN|undefined|Infinity/)
})

test('a new report day advances date bounds while preserving a selected historical start', async () => {
  const page = await readFile(new URL('../assets/report.html', import.meta.url), 'utf8')
  const source = page.match(/<script>\s*([\s\S]*?)<\/script>/)[1]
  const fields = Object.fromEntries(['startDate', 'endDate', 'asOf', 'notice'].map(id => [id, { max: '2026-10-15', classList: { toggle() {} } }]))
  const result = await runInNewContext(source + `\nrenderAll = () => {}; state.start = '2026-10-01'; state.end = '2026-10-15';
    (async () => { await refreshReportData(); return { start: state.start, end: state.end }; })();`, {
    window: { __TOKSCALE_DATA__: { days: ['2026-10-01', '2026-10-15'] }, addEventListener() {} },
    document: { getElementById: id => fields[id], querySelector: () => null },
    setInterval: () => 1, clearInterval() {}, Intl, Date,
    fetch: async () => ({ ok: true, json: async () => ({ generatedAt: 2, data: { days: ['2026-10-01', '2026-10-15', '2026-10-16'], meta: { generatedAt: '2026-10-16T11:38:00Z' } }, hourly: {} }) }),
  })
  assert.equal(result.start, '2026-10-01')
  assert.match(fields.asOf.textContent, /报表截至.*19:38（北京时间）/)
  assert.equal(result.end, '2026-10-16')
  assert.equal(fields.startDate.max, '2026-10-16')
  assert.equal(fields.endDate.max, '2026-10-16')
})
