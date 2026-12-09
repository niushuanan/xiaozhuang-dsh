/** Keep model training and its disk cache off the Host event loop. */
import { parentPort } from 'node:worker_threads'
import { readFile, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { buildForecast } from './forecast.js'
import { recordForecastAccuracy } from './forecast-accuracy.js'
import { forecastClock, mergeForecastHistory } from './forecast-history.js'

async function readJson(file) {
  try { return JSON.parse(await readFile(file, 'utf8')) }
  catch (error) { if (error.code !== 'ENOENT') throw error; return null }
}

parentPort.on('message', async ({ root, directory, grid, cutoff, observations, now }) => {
  try {
    const historyFile = join(root, 'hourly-history.json')
    let history = await readJson(historyFile)
    if (history && (history.version !== 1 || !Array.isArray(history.days) || !Array.isArray(history.clients))) {
      throw new Error('小时历史格式无效，已保留原文件')
    }
    if (grid) {
      const [data, runtime] = await Promise.all([
        readJson(join(directory, 'dashboard.data.json')), readJson(join(directory, 'runtime.json')),
      ])
      data.estimatedDates = (runtime.history?.builtinRecoveries || []).flatMap(row => row.estimatedDates || [])
      history = mergeForecastHistory(history, grid, data, cutoff)
      const temporary = historyFile + '.tmp'
      await writeFile(temporary, JSON.stringify(history), 'utf8')
      await rename(temporary, historyFile)
    }
    if (observations) {
      const date = forecastClock(now).date
      if (observations.days[0]?.date === date && observations.updatedAt === now) {
        history = {
          ...observations,
          days: [...(history?.days ?? []).filter(day => day.date < date), ...observations.days],
        }
      }
    }
    const accuracy = await readJson(join(root, 'forecast-accuracy.json'))
    const fitFile = join(root, 'forecast-fits.json')
    const memo = { saved: await readJson(fitFile).catch(() => null) }
    let forecast
    try { forecast = buildForecast(history, { now, memo }) }
    catch (error) {
      if (!memo.saved) throw error
      memo.saved = null
      forecast = buildForecast(history, { now, memo })
    }
    if (memo.updated) {
      const temporary = fitFile + '.tmp'
      await writeFile(temporary, JSON.stringify(memo.updated), { encoding: 'utf8', mode: 0o600 })
      await rename(temporary, fitFile)
    }
    forecast.calculatedAt = Date.now()
    const outcome = recordForecastAccuracy(accuracy, forecast, history)
    for (const [client, row] of Object.entries(forecast.forecasts)) row.accuracy = outcome.summary[client]
    parentPort.postMessage({ forecast, accuracy: outcome.ledger })
  } catch (error) {
    parentPort.postMessage({ error: error instanceof Error ? error.message : String(error) })
  }
})
