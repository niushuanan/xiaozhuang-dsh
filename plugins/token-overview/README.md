# Token Overview

The native Token Overview plugin adds a Settings entry and a local report at `/plugins/token-overview/report/`. The canonical `tokscale-token-report` Skill owns collection, fork/subagent deduplication, completed-day recovery, token definitions and API-equivalent prices. Deleting this plugin directory removes its functionality without changing the official core.

DSH collection includes versioned session files, including DeepSeek V4.1 requests stored in the current generation. Each session contributes only its newest generation and excludes inherited parent usage. See [shared collector repairs](support/README.md) for the compatibility check and patch.

The shared collector requires Tokscale 4.24.0 or later in the 4.x series and restores usage from compressed Codex rollouts. See [collector setup and verification](support/TOKSCALE_RUNTIME.md).

## Usage ranking

Day, Shanghai calendar week, and month rankings share the report's existing date, platform, and model filters. Months rank by cumulative tokens from the first of each month through today’s day of the month in Shanghai, or the last day of a shorter month. The selected date range also applies. Each row shows the cumulative amount, its share of the selected month total, and that total. The cutoff advances daily in an open report. Select a month or week to see its ranked days. Returning restores the original page. Open a day for exact totals, cache and call figures, and platform contributions. Use 10, 30, 50, or a custom number of rows per page.

## Models and filters

Model-only views combine usage across platforms. Model names normalize case, spaces, underscores and known provider prefixes; model versions, Flash/Pro, context variants and access variants remain distinct. Daily source records and recorded costs stay unchanged. Settings and report charts share the same identity rules. Model tables retain the contributing platforms and switch between totals, monthly and daily detail.

Search for `Astra6.3`, `Astra 6.3` or `gpt-6.3-astra` in the toolbar or the model menu to see GPT-6.3 Astra usage separately from GPT-6.2 Astra. The shared collector uses OpenAI’s [standard short-context rates](https://developers.openai.com/api/docs/pricing) to estimate costs. When a model first appears between full scans, live usage can use its exact rate from the collector’s fresh OpenAI cache. The price table shows the source or marks the rate as pending.

A compact report toolbar provides live model search, vendor and model menus, a result count and a reset action. The menus follow the product’s neutral surface, compact rows and selection marks; the model menu includes its own search. Keyboard arrows select rows, Escape dismisses the menu, and outside clicks dismiss it. Search also matches original names. These filters recalculate historical totals, charts, model tables and price rows; date and platform selection remain available. Today’s forecast retains its platform scope, as the filter note states. Empty results keep the chosen filters for correction or clearing.

Growth momentum starts with a seven-period moving average and supports 1–97 periods. Switch to Platform contribution for stacked Token usage by client, Cache reuse for reads, writes and the share of input read from cache, or Model calls for recorded call counts and Token per call. All four views follow the date, platform, model and daily/weekly/monthly filters. Short ranges retain the usage bars, and periods with estimated usage or missing call records omit Token per call.

## Milestones and usage history

The cumulative chart measures the selected platform from its first recorded use through the selected end date. The start-date filter crops that lifetime curve instead of resetting its total. Token, output, call and API-equivalent cost tabs share this behavior. Major token milestones occur every 100 亿 tokens, with smaller early milestones; chart labels retain the 100 亿 landmark and avoid crowding. Weekly/monthly markers sit on their period-end chart points while the tooltip keeps the actual crossing date.

A compact rail shows the latest three reached milestones, their calendar/active-day counts, and remaining progress to the next node. Equal-volume stages compare elapsed calendar days. Record span, daily peak with leading-client attribution, and the longest consecutive active run explain the usage pattern. The full milestone list is collapsed; selecting a node focuses its point and, when necessary, uses the existing date filter to show its surrounding week. Settings adds one small all-history link below its existing metrics.

Milestone dates use daily totals, without inventing a crossing hour. A preceding estimated recovery can affect a later crossing date, so affected milestones are marked approximate. Natural-day span and active-day counts do not measure human working time. Costs remain API-equivalent estimates. `src/journey.js` owns the shared calculation; the plugin build embeds its browser bundle inside the existing report script, so the report remains portable without another asset request.

## Cumulative month forecast and pricing

The cumulative growth chart extends one calendar month beyond the selected end date. Recorded totals stay solid; the forecast is dashed with a shaded empirical range, projected milestone dates and a compact current/forecast/additional summary. It follows the date, platform, model and metric selection. Six seasonal, damped-trend and historical-trajectory candidates are combined using past-only rolling errors; partial today, missing records and estimated recovery days are excluded as training labels. The expandable explanation reports 31-day increment WAPE and the seven-day-mean baseline. See [forecast method and limits](GROWTH_FORECASTING.md).

[The shared collector pricing repair](support/README.md) fixes the OpenAI input/output/cache column mapping and invalidates prices parsed with the old layout. Apply it to the one canonical Skill when needed; normal collection reprices live and protected historical quantities without altering tokens or deleting history.

## Daily forecasting

The report header shows the exact tokens used today and their cutoff in Shanghai time. Its date range advances at midnight when it follows the latest date. A manually selected historical range stays in place.

While either view is visible, the collector checks Codex and DeepSeek Harness every 30 seconds and the other covered clients every two minutes. The browser checks for observations every 15 seconds. Forecasts use the most recent observations and refit about every four minutes with a visible view. A new date can start fitting from retained history as soon as its first observations are available. The forecast follows the selected platform.

The settings totals, report cards and charts share the same live daily measurements. The native collector supplies model totals and hourly observations from the same requests. New daily measurements replace the corresponding report rows, including platform, model and vendor totals.

Settings shows today's observed and projected daily totals inside its existing usage trend. The eight three-hour bars stack solid observed usage with pale, dashed-border remaining predictions; pointer, touch and keyboard selection expose each period's observed tokens, predicted remainder and measured non-cache/call/cost detail. These rows use the same observation snapshot as the forecast. Missing measured detail remains unavailable, and the panel reports the cutoff, provisional estimates or delayed updates. Other date ranges continue to show measured usage only. This view reads the existing cached forecast and does not start another collector or model fit.

Trend summary amounts (including K/M/B/T abbreviations) and period token counts round to whole integers for display. Forecast calculations and stored observations retain their original precision.

The forecast stays a regular report section after growth momentum. Its single chart switches between hourly and cumulative usage. The hourly view groups three bars per hour: today (observed and remaining prediction stacked), yesterday, and the previous seven days' mean. Muted comparison bars share the same scale without crossing today's bars. The cumulative view keeps solid observed usage, dashed future usage, and historical comparison lines. Missing comparison days stay unavailable and reduced sample coverage is disclosed. Daily total, observed amount and remainder remain the only summary metrics; explanations and errors stay collapsed.

The nonlinear engine directly predicts future hours using the maintained mljs random forest, an observed-trajectory kernel and a seasonal kernel. Its inputs include hourly lags, activity/quiet duration, weekday, prior daily levels, calls and cache/output proportions. Whole-day forward errors select the blend. A platform with fewer than eight complete days with usage uses the historical trajectory and seasonal estimates. Forest training bounds the relative volume of each training day so a tiny early baseline cannot dominate later predictions. Startup loads only forecasts from the current algorithm and Shanghai date. A short-lived worker fits the model off the Host event loop and shares past-only weekly forest fits during historical scoring. It saves past-only fits and rolling evaluations to disk while the closed-day input is unchanged. It exits after each calculation. See [methodology and GitHub research](FORECASTING.md) for the selected algorithms and limits.

`hourly-history.json` lives under `$DSH_HOME/token-overview` independently of replaceable report slots. Each hourly observation retains its token, call, cost and cache components together. A closed-day scan that reconciles with its protected daily total replaces the earlier day's hourly observations, including corrected lower values; scans missing usage retain previous observations. A past client day participates in hourly training only after reconciliation; explicitly estimated dates are excluded. Recent scans include yesterday to close the midnight boundary. Missing hours are never distributed across historical days. Yesterday's comparison uses the same reconciled data in both chart views; unavailable hourly records are explained beside the chart.

Prediction ranges use prior forward residuals when enough positive days exist, otherwise a provisional wider range. Eight positive calibration days and eight positive complete hourly days are minimum support thresholds, not accuracy guarantees. The report distinguishes historical replay from predictions genuinely issued and later settled in `forecast-accuracy.json`. It reports total error and days within the 10% target; unseen new tasks prevent a per-day guarantee.

## Runtime and recovery

`refreshIntervalMs` defaults to 3600000 and `forecastIntervalMs` to 30000 while a view is open. `artifactRoot`, `reportScript` and `python` retain their existing overrides. Today's usage has a separate schedule from history. With Tokscale 4.24, a short-lived process prepares private copies of recently changed Codex rollouts with long tool output and compaction bodies removed. It reads appended records after the saved byte offset and uses Tokscale for usage accounting and deduplication. Compressed records keep their native reader. Custom Codex scan roots use the standard native scan. Other clients scan sequentially with cached pricing. Apply the [shared DSH scanner update](support/README.md) to reuse day-scoped usage for unchanged session files. The Host streams historical report data from disk and releases the forecast worker after each calculation. Analysis charts draw as they approach the viewport.

The historical collector uses background priority on macOS. A fresh elevated memory-pressure sample from `resourcePressureFile` delays that collector. Warning-level deferral is bounded by `maxPressureDeferralMs`; critical pressure continues to defer. The complete report publishes before the forecast fit begins. A timed-out live scan keeps the previous measurements visible and retries. The forecast worker exits after completion or after its 150-second timeout. Conditional report reads use `Last-Modified` to keep full historical payloads off the regular polling path.

The forecast does not send messages, modify original session logs, change model settings, or call an inference provider.

## Verification

Install workspace dependencies, build with `node plugins/token-overview/scripts/build.mjs`, then run `node --test plugins/token-overview/test/*.test.mjs` from the repository root. Reproduce aggregate intraday backtests with `node plugins/token-overview/scripts/backtest.mjs /path/to/report-slot`. The script reads existing snapshots and prints aggregate metrics without modifying usage history.
