# Tokscale runtime for compressed Codex history

The Token Overview report uses the canonical `tokscale-token-report` Skill. Tokscale 4.24.0 reads Codex `.jsonl.zst` rollouts alongside plain `.jsonl` rollouts. Copies of one rollout contribute once. The shared DSH scanner continues to own DSH usage and supplies the same session and fork boundaries to the report and hourly forecast.

Apply the migration to the canonical Skill and install Tokscale 4.24.0 in the location used by that collector. Review conflicts against the installed Skill before applying the patch.

```sh
patch -p1 -d ~/.codex/skills/tokscale-token-report < plugins/token-overview/support/tokscale-compressed-history.patch
tokscale --version
cd ~/.codex/skills/tokscale-token-report/tests
PYTHONDONTWRITEBYTECODE=1 python3 -m unittest test_tokscale_token_report.VersionSafetyTests
```

The next full collection reads the surviving compressed logs and updates the existing daily history floor. Each completed date retains the larger snapshot for each client, so previously collected usage and newly readable logs are not added together. Reports from version 4.5.3 and later compatible 4.x releases remain eligible for historical import.

Check the runtime version and the completed date range in the report after collection. For a local audit, run the old and new parsers on the same copy of the logs, group by session, and use Codex's persisted parent link to distinguish side chats from standalone conversations. The historical floor stores daily totals by client, so newly readable usage by chat type and the net change in the published report can differ.

## Codex side-chat accounting

The collector reads response receipts owned by attached Codex chats and keeps the accounting fields in `codex-side-receipts.sqlite3` beside the history lock. Repeated scans and plain/compressed copies share one response ID. Only daily aggregates appear in the page. The earliest receipt marks the start of the verifiable series. Earlier periods can include temporary chats whose responses were never saved.

Use the side-accounting repair after the compressed-history migration. With Tokscale 4.24.0 the collector restores disjoint reasoning to billed output and checks each first-turn compaction against native per-session token and call totals. It applies the correction before pricing and completed-day history protection.

```sh
support=plugins/token-overview/support
skill=~/.codex/skills/tokscale-token-report
install -m 644 "$support/codex_side_usage.py" "$support/codex_accounting.py" "$skill/scripts/"
patch -p1 -d "$skill" < "$support/codex-side-usage.patch"
python3 -B "$support/test_codex_side_receipts.py"
python3 -B "$support/test_codex_accounting.py"
```
