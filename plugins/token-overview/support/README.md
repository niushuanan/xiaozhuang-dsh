# Shared collector repairs

## Session generations

The DSH scanner reads `session[.vN].jsonl(.zstd)` and selects the highest committed generation in each session directory. Migration predecessors never count a second time. Decompressed frame bytes join before UTF-8 and JSONL decoding, since a record can span frames. Released seeded sessions use the last `session/end-seed` event tagged `inherited: true`; resumed unseeded roots keep their full usage. Legacy seed-length and parent-marker rules remain available for legacy logs.

Completed-day protection retains the higher daily snapshot for each client separately. New DSH records therefore survive when another client's logs shrink, and backfilling DSH never replaces that client's protected usage. A client's model rows stay together to avoid adding the same requests twice. Today remains live, and client-filtered reports do not rewrite the shared ledger.

Run `PYTHONDONTWRITEBYTECODE=1 python3 plugins/token-overview/support/test_session_generations.py -v` against the canonical Skill. For an older scanner, apply `patch -p1 -d ~/.codex/skills/tokscale-token-report < plugins/token-overview/support/dsh-session-generations.patch`, then repeat the check. Review conflicts against the installed scanner instead of overwriting it. The next scheduled collection reads the repaired helper without restarting DSH or interrupting work; daily totals and hourly scans use that same helper. Source logs and history locks need no manual edits.

## OpenAI pricing columns

The current OpenAI tables put output before cached input and include additional cache-write columns. Older canonical collectors read fixed positions and may charge cached input at the output rate. The report requires the corrected, column-name-based parser.

Keep the canonical Skill at `~/.codex/skills/tokscale-token-report`; do not install a second copy. First run `PYTHONDONTWRITEBYTECODE=1 python3 plugins/token-overview/support/test_pricing_columns.py`. If it passes, no repair is needed. For the older parser, review and apply `openai-pricing-columns.patch` with `patch -p1 -d ~/.codex/skills/tokscale-token-report < plugins/token-overview/support/openai-pricing-columns.patch`, then repeat the check. A patch conflict means that the installed collector has changed; adapt the named-column mapping in that collector instead of overwriting it.

The repair invalidates only OpenAI cache entries created by the older parser and retains the verified bundled snapshot on refresh failure. The next normal report collection reprices both live and protected historical quantities using corrected prices. Do not edit source sessions, import history again, delete the history lock, or start a second scheduled collector. Prices remain current API-equivalent estimates, not invoices.

### GPT-6.3 Astra

The hourly report picks up `gpt-6.3-astra` from the OpenAI pricing table. If the shared collector still has the pre-release table bundled, apply `patch -p1 -d ~/.codex/skills/tokscale-token-report < plugins/token-overview/support/astra-6.3-pricing.patch` after the column repair. This adds the dated OpenAI rate for offline use and fills a missing price in an older cache without changing the dates of other models. Filter the detailed report by `Astra6.3` to check the model and price source.

## Recent and streaming DSH session scans

After applying the session-generations patch, apply the following patch to the same canonical Skill. The intraday scan skips sessions last written before the requested Shanghai date. It reads usage from changed session files and reuses the current day's usage for unchanged files. The full scan reads all sessions and processes one decoded frame at a time.

```sh
patch -p1 -d ~/.codex/skills/tokscale-token-report < plugins/token-overview/support/dsh-intraday-scope.patch
patch -p1 -d ~/.codex/skills/tokscale-token-report < plugins/token-overview/support/dsh-intraday-cache.patch
```
