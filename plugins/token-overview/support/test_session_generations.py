"""Exercise the canonical collector against DSH's released session generations."""
import importlib.util
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path


skill = Path.home() / ".codex/skills/tokscale-token-report"
sys.path.insert(0, str(skill / "scripts"))
spec = importlib.util.spec_from_file_location("tokscale_token_report", skill / "scripts/tokscale_token_report.py")
report = importlib.util.module_from_spec(spec)
sys.modules[spec.name] = report
spec.loader.exec_module(report)
TIME = 1792800000000


def header(id, version=4, **fields):
    return {"type": "session", "version": version, "id": id,
            "createdAt": TIME, "isSeeded": False, **fields}


def route(seq=0):
    return {"type": "request/context", "seq": seq, "time": TIME,
            "data": {"provider": "deepseek-official", "model": "deepseek-flash"}}


def message(seq, count):
    return {"type": "assistant/message", "seq": seq, "time": TIME,
            "data": {"usage": {"inputTokens": count, "outputTokens": 3,
                               "cacheReadTokens": 4, "reasoningTokens": 2}}}


def write_log(root, name, rows, split=False):
    root.mkdir(parents=True, exist_ok=True)
    text = "".join(json.dumps(row, ensure_ascii=False) + "\n" for row in rows)
    if not name.endswith(".zstd"):
        (root / name).write_text(text)
        return
    encoder = """
const fs=require('node:fs'),z=require('node:zlib');
const data=fs.readFileSync(0),cut=process.argv[2]==='split'?data.indexOf(Buffer.from('inputTokens'))+5:data.length;
fs.writeFileSync(process.argv[1],Buffer.concat([data.subarray(0,cut),data.subarray(cut)].filter(b=>b.length).map(b=>z.zstdCompressSync(b))));
"""
    subprocess.run([report.which("node"), "-e", encoder, str(root / name),
                    "split" if split else "whole"], input=text.encode(), check=True)


class SessionGenerations(unittest.TestCase):
    def test_dsh_backfill_preserves_other_clients_completed_history(self):
        def day(codex, dsh):
            return {"date": "2026-10-24", "clients": [
                {"client": "codex", "modelId": "gpt-6.1-sol", "tokens": {"input": codex}, "messages": 1},
                {"client": "dsh", "modelId": "deepseek-flash", "tokens": {"input": dsh}, "messages": 1}]}

        for recovered_dsh in (50, 500):
            with self.subTest(recovered_dsh=recovered_dsh):
                history = {"contributions": [day(100, 5)]}
                live = {"contributions": [day(20, recovered_dsh)]}
                updated = report.update_history_state(history, live, today="2026-10-25")
                merged, _ = report.merge_history_lock(live, updated, today="2026-10-25")
                entries = merged["contributions"][0]["clients"]
                self.assertEqual({row["client"]: row["tokens"]["input"] for row in entries},
                                 {"codex": 100, "dsh": recovered_dsh})
                repeated = report.update_history_state(updated, live, today="2026-10-25")
                self.assertEqual(repeated["contributions"], updated["contributions"])

    def test_newest_generation_counts_migrated_and_new_sessions_once(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            write_log(root / "migrated", "session.jsonl", [header("m", 0), route(), message(1, 10)])
            write_log(root / "migrated", "session.v2.jsonl.zstd", [header("m", 2), route(), message(1, 10)])
            write_log(root / "migrated", "session.v4.jsonl.zstd", [header("m"), route(), message(1, 10), message(2, 20)])
            write_log(root / "new", "session.v4.jsonl", [header("n"), route(), message(1, 30)])
            write_log(root / "v2-only", "session.v2.jsonl.zstd", [header("v", 2), route(), message(1, 40)])
            sessions, meta = report.run_dsh_scan(root)
        self.assertEqual(meta["errors"], [])
        self.assertEqual(len(sessions), 3)
        contributions, stats = report.build_dsh_contributions(sessions)
        self.assertEqual(stats["countedRecords"], 4)
        row = contributions[0]["clients"][0]
        self.assertEqual(row["modelId"], "deepseek-flash")
        self.assertEqual(row["tokens"]["input"], 100)
        self.assertEqual(row["tokens"]["output"], 20)

    def test_json_record_split_between_zstd_frames_retains_usage(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            write_log(root, "session.jsonl.zstd", [header("split", 0), route(), message(1, 42)], split=True)
            sessions, meta = report.run_dsh_scan(root)
        self.assertEqual(meta["errors"], [])
        self.assertEqual(len(sessions[0]["usage"]), 1)
        self.assertEqual(sessions[0]["usage"][0]["input"], 42)

    def test_last_inherited_marker_excludes_nested_seed_but_keeps_resumed_root(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            write_log(root / "child", "session.v4.jsonl", [
                header("child", isSeeded=True, parentSession="parent", origin="subagent"),
                route(), message(1, 900),
                {"type": "session/end-seed", "seq": 2, "data": {"inherited": True}},
                message(3, 800),
                {"type": "session/end-seed", "seq": 4, "data": {"inherited": True}},
                message(5, 10),
                {"type": "session/end-seed", "seq": 6, "data": {}}, message(7, 20)])
            write_log(root / "resumed", "session.v2.jsonl", [
                header("resumed", 2), route(), message(1, 30),
                {"type": "session/end-seed", "seq": 2, "data": {}}, message(3, 40)])
            sessions, meta = report.run_dsh_scan(root)
        self.assertEqual(meta["errors"], [])
        contributions, stats = report.build_dsh_contributions(sessions)
        self.assertEqual(stats["countedRecords"], 4)
        self.assertEqual(stats["skippedSeededRecords"], 2)
        self.assertEqual(contributions[0]["clients"][0]["tokens"]["input"], 100)


if __name__ == "__main__":
    unittest.main()
