import assert from 'node:assert/strict'
import test from 'node:test'
import { appendFile, mkdtemp, mkdir, readFile, stat, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer } from 'node:http'
import { apply, collectHourlySnapshot, createCollector, FORECAST_INTERVAL_MS, HOURLY_CLIENTS } from '../src/index.js'
import { forecastClock } from '../src/forecast-history.js'
import { updateRollout } from '../src/intraday-codex.js'
import { withLivePrices } from '../src/hourly-pricing.js'

test('keeps accounting rows and resumes from the last complete line in a growing rollout', async t => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-rollout-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const source = join(root, 'source.jsonl')
  const target = join(root, 'scan.jsonl')
  const compaction = JSON.stringify({
    type: 'compacted',
    payload: { replacement_history: ['content'.repeat(1024)], model: 'gpt', message: '' },
  })
  const usage = JSON.stringify({ type: 'token_usage_record', payload: { response_id: 'r1', usage: { input_tokens: 100 } } })
  const split = usage.length - 10
  await writeFile(source, compaction + '\n' + usage.slice(0, split))
  const build = await updateRollout(source, target, await stat(source))
  assert.deepEqual(JSON.parse(await readFile(target, 'utf8')), { type: 'compacted', payload: { model: 'gpt', message: '' } })

  await appendFile(source, usage.slice(split) + '\n')
  const next = await updateRollout(source, target, await stat(source), build.checkpoint, undefined, await stat(target))
  assert.equal(next.checkpoint.offset, compaction.length + usage.length + 2)
  assert.equal((await readFile(target, 'utf8')).trim().split('\n')[1], usage)
  const unchanged = await updateRollout(source, target, await stat(source), next.checkpoint, undefined, await stat(target))
  assert.equal(unchanged.changed, false)
})

test('includes both Antigravity clients in the published forecast and keeps it on scan failure', async () => {
  assert.equal(FORECAST_INTERVAL_MS, 30_000)
  const root = await mkdtemp(join(tmpdir(), 'dsh-intraday-'))
  const runner = join(root, 'collector.mjs')
  const script = `import {writeFile,readFile} from 'node:fs/promises';
import {join} from 'node:path';
const args=process.argv.slice(2), root=${JSON.stringify(root)};
const today=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
const tokensByClient = { codex: 1000, claude: 1000, opencode: 1000, workbuddy: 1000, zcode: 1000,
  'antigravity-cli': 240, 'antigravity-extension': 760, dsh: 0 };
const exists = async name => {
 try {await readFile(join(root,name)); return true} catch(e) {if(e.code!=='ENOENT') throw e; return false}
};
if(args[0]==='hourly'||args[0]==='models') {
 try {await readFile(join(root,'fail')); process.exit(2)} catch(e) {if(e.code!=='ENOENT') throw e}
 const client = args[args.indexOf('--client') + 1];
 const tokens = { input: 100, output: 20, cacheRead: tokensByClient[client] - 120 +
   (client === 'codex' && await exists('new-usage') ? 500 : 0), cacheWrite: 0, reasoning: 0 };
 if (args[0] === 'models') {
   const model = client === 'codex' ? 'gpt-6.2-sol' : 'gemini';
   const models = [[model, { provider: 'test', tokens, messages: 2, cost: 1 }]];
   await writeFile(join(process.env.TOKSCALE_CONFIG_DIR, 'cache', 'tui-data-cache.json'), JSON.stringify({
     enabledClients: [client], reportScope: { since: today, until: today },
     data: { hourly: [{ datetime: today + ' 00:00:00', tokens, models, messageCount: 2, cost: 1 }],
       daily: [{ date: today, sourceBreakdown: [[client, { models }]] }] }
   }));
 } else console.log(JSON.stringify({ entries: [{ hour: today + ' 00:00', ...tokens, messageCount: 2, cost: 1 }] }));
} else {
 while (await exists('pause-full')) await new Promise(resolve => setTimeout(resolve, 20));
 const dir=args[args.indexOf('--out-dir')+1];
 const dailyClients = Object.fromEntries(Object.entries(tokensByClient).map(([client, tokens]) =>
   [client, { processedTokens: [tokens], calls: [tokens ? 2 : 0], cost: [tokens ? 1 : 0] }]));
 const data={days:[today],dailyClients};
 const graph={meta:{dateRange:{start:today,end:today}},summary:{processedTokens:6000},contributions:[]};
 const runtime={generatedAt:new Date().toISOString(),runtime:{command:[process.execPath,${JSON.stringify(runner)}]},initialRange:{start:today,end:today},dsh:{enabled:false}};
 for(const [name,value] of Object.entries({'runtime.json':runtime,'dashboard.data.json':data,'graph.today.json':graph,'graph.week.json':graph,'graph.month.json':graph,'graph.all.json':graph})) await writeFile(join(dir,name),JSON.stringify(value));
 for(const name of ['report.html','data.js','chart.umd.min.js']) await writeFile(join(dir,name),'');
}`
  await writeFile(runner, script)
  const oldForecast = { model: 'bounded-forest-kernel-v3', date: forecastClock(Date.now()).date,
    forecasts: { all: { total: 44_979_000_000 } } }
  await writeFile(join(root, 'forecast.json'), JSON.stringify(oldForecast))
  const collector = createCollector({ artifactRoot: root, reportScript: runner, python: process.execPath })
  try {
    await collector.start()
    assert.equal(collector.snapshot().forecast, undefined)
    await collector.refresh()
    const initial = collector.snapshot()
    assert.equal(initial.phase, 'ready')
    assert.equal(initial.forecast.forecasts['antigravity-cli']?.actual, 240)
    assert.equal(initial.forecast.forecasts['antigravity-extension']?.actual, 760)
    assert.equal(initial.forecast.forecasts.all.actual, 6000)
    assert.equal(initial.forecast.forecasts.all.hours[0].actual, 6000)
    assert.equal(initial.overview.ranges.today.metrics.processedTokens, 6000)
    assert.ok(JSON.parse(await readFile(join(root, 'hourly-history.json'))).days.length > 0)
    assert.equal(JSON.parse(await readFile(collector.reportData().file)).days.length, 1)
    await writeFile(join(root, 'pause-full'), '')
    const pendingFull = collector.refresh()
    try {
      await writeFile(join(root, 'new-usage'), '')
      await collector.refreshForecast()
      const live = collector.snapshot()
      assert.equal(live.phase, 'refreshing')
      assert.equal(live.updatedAt, initial.updatedAt)
      assert.equal(live.forecast.forecasts.codex.actual, 1500)
      assert.equal(live.forecast.forecasts.all.actual, 6500)
      assert.equal(live.forecast.forecasts.all.actualByType.cacheReadTokens, 5660)
      assert.equal(live.forecast.calculatedAt, initial.forecast.calculatedAt)
      assert.equal(live.overview.ranges.today.metrics.processedTokens, 6500)
      assert.equal(live.overview.ranges.today.models.find(row => row.id === 'gpt-6.2-sol').processedTokens, 1500)
      assert.equal(live.usage[0].clients.find(row => row.client === 'codex').tokens.cacheRead, 1380)
      await writeFile(join(root, 'fail'), 'fail next scan')
      await collector.refreshForecast()
      assert.equal(collector.snapshot().forecast.generatedAt, live.forecast.generatedAt)
      assert.match(collector.snapshot().forecastError, /exited 2/)
    } finally {
      await rm(join(root, 'fail'), { force: true })
      await rm(join(root, 'pause-full'), { force: true })
      await pendingFull
    }
  } finally {
    await collector.dispose()
    await rm(root, { recursive: true, force: true })
  }
})


test('retries the remaining clients after a source fails and publishes a complete sample', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'dsh-live-usage-retry-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const { date } = forecastClock(Date.now())
  const range = { start: date, end: date }
  const astra = { model: 'gpt-6.3-astra', matchedKey: 'gpt-6.3-astra', status: 'matched',
    input: 8, output: 40, cacheRead: .4, cacheWrite: 10 }
  await writeFile(join(directory, 'official-pricing-cache.json'), JSON.stringify({
    sources: { openai: { fetchedAt: new Date().toISOString(), parserRevision: 2, rows: { [astra.model]: astra } } },
  }))
  const runtime = await withLivePrices({
    runtime: { command: ['tokscale'], version: '4.24.0' },
    pricingCache: { cachePath: join(directory, 'pricing-cache.json'), official: { ttlSeconds: 86400 } },
  })
  const cache = {}
  const attempted = []
  let retry = false
  const run = async (program, args, options) => {
    if (program === process.execPath) return { stdout: JSON.stringify({ home: directory, changed: !retry }) }
    const client = args[args.indexOf('--client') + 1]
    attempted.push(client)
    if (client === 'workbuddy' && !retry) throw new Error('workbuddy timed out')
    const tokens = { input: 40, output: 2, cacheRead: 60, cacheWrite: 0, reasoning: 0 }
    const models = [[client === 'codex' ? astra.model : 'test-model', { tokens, messages: 1, cost: 0 }]]
    const nativeCache = {
      enabledClients: [client], reportScope: { since: date, until: date },
      data: {
        hourly: [{ datetime: date + ' 00:00:00', tokens, models, messageCount: 1, cost: 0 }],
        daily: [{ date, sourceBreakdown: [[client, { models }]] }],
      },
    }
    await writeFile(join(options.env.TOKSCALE_CONFIG_DIR, 'cache', 'tui-data-cache.json'), JSON.stringify(nativeCache))
  }
  const collect = () => collectHourlySnapshot(directory, 'unused', run, range, { intraday: true, cache, runtime })
  await assert.rejects(collect(), /workbuddy timed out/)
  assert.deepEqual(attempted, HOURLY_CLIENTS.slice(0, 4))
  retry = true
  attempted.length = 0
  const sample = await collect()
  assert.deepEqual(attempted, HOURLY_CLIENTS.slice(3))
  assert.deepEqual(sample.contribution.clients.map(row => row.client), HOURLY_CLIENTS)
  assert.equal(sample.hourly.entries[0].messageCount, HOURLY_CLIENTS.length)
  assert.equal(sample.contribution.pricingRows[0].model, astra.model)
  assert.equal(sample.contribution.clients.find(row => row.client === 'codex').cost, .000424)
  assert.equal(sample.hourly.entries[0].cost, .000424)
})

test('memory pressure defers new collection and cached report reads validate generation time', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-token-policy-'))
  const pressureFile = join(root, 'pressure.json')
  const collector = createCollector({ artifactRoot: root, resourcePressureFile: pressureFile })
  let dispose
  try {
    await writeFile(pressureFile, JSON.stringify({ memoryPressure: 2, sampledAt: Date.now() }))
    await collector.refresh()
    assert.ok(collector.snapshot().deferredUntil > Date.now())
    assert.equal(collector.snapshot().startedAt, undefined)
    const slot = join(root, 'a')
    await mkdir(slot)
    const now = new Date().toISOString(), today = now.slice(0, 10)
    const graph = { meta: { dateRange: { start: today, end: today } }, contributions: [] }
    const files = { 'runtime.json': { generatedAt: now }, 'dashboard.data.json': { days: [today] } }
    for (const name of ['graph.today.json', 'graph.week.json', 'graph.month.json', 'graph.all.json']) files[name] = graph
    for (const name of ['hourly.today.json', 'hourly.range.js', 'report.html', 'data.js', 'chart.umd.min.js']) files[name] = {}
    for (const [name, value] of Object.entries(files)) await writeFile(join(slot, name), JSON.stringify(value))
    await writeFile(join(root, 'active.json'), JSON.stringify({ slot: 'a', generatedAt: Date.parse(now) }))
    let handler
    apply({ webServer: { register(value) { handler = value.handler; return () => {} } }, effect(callback) { dispose = callback() } },
      { artifactRoot: root, resourcePressureFile: pressureFile })
    const server = createServer(handler)
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
    const closeCollector = dispose
    dispose = async () => { await closeCollector(); await new Promise(resolve => server.close(resolve)) }
    const read = headers => fetch('http://127.0.0.1:' + server.address().port + '/plugins/token-overview/api/report-data', { headers })
    let first
    for (let i=0; i<100; i++) {
      first = await read({})
      if (first.status === 200) break
      await first.text()
      await new Promise(resolve => setTimeout(resolve, 5))
    }
    assert.equal(first.status, 200)
    assert.equal((await first.json()).data.days[0], today)
    const unchanged = await read({ 'if-modified-since': first.headers.get('Last-Modified') })
    assert.equal(unchanged.status, 304)
    assert.equal(await unchanged.text(), '')
  } finally {
    if (dispose) await dispose()
    await collector.dispose()
    await rm(root, { recursive: true, force: true })
  }
})
