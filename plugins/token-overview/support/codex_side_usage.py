"""Keep local, owned Codex side-chat response receipts across log rotation."""
from __future__ import annotations

import contextlib
import datetime as dt
import json
import os
from pathlib import Path
import shutil
import sqlite3
import subprocess


@contextlib.contextmanager
def rollout_lines(path):
    if path.suffix != ".zst":
        with path.open("rb") as stream:
            yield stream
        return
    decoder = shutil.which("zstd") or "/opt/homebrew/bin/zstd"
    with subprocess.Popen([decoder, "-qdc", "--", str(path)], stdout=subprocess.PIPE, stderr=subprocess.DEVNULL) as proc:
        try:
            yield proc.stdout
        finally:
            finished = not proc.stdout.peek(1)
            proc.stdout.close()
            status = proc.wait()
            # Reading just the metadata of a non-side session closes the pipe early.
            if finished and status != 0:
                raise OSError(f"Could not decode Codex rollout {path.name}")


def remember_responses(db, lines, thread, parent):
    pending = None
    before_context = True
    compacted = []
    for line in lines:
        if not any(tag in line for tag in (b'"token_usage_record"', b'"turn_context"', b'"compacted"')):
            continue
        try:
            row = json.loads(line)
        except ValueError:
            if not line.endswith(b'\n'):
                break
            raise
        kind = row.get("type")
        data = row.get("payload") or {}
        if kind == "event_msg":
            kind = data.get("type")
        if kind == "compacted" and before_context and pending:
            compacted.append(pending)
            pending = None
        elif kind == "turn_context":
            if before_context:
                for response, turn in compacted:
                    if turn and turn == data.get("turn_id"):
                        db.execute("UPDATE receipts SET pre_context_compaction=1, model=coalesce(model, ?) WHERE response=? AND thread=?",
                                   (data.get("model"), response, thread))
            before_context = False
            pending = None
        elif kind == "token_usage_record":
            pending = None
            if data.get("thread_id") != thread or not data.get("response_id"):
                continue
            usage = data.get("usage") or {}
            inp, out = usage.get("input_tokens"), usage.get("output_tokens")
            if not isinstance(inp, int) or not isinstance(out, int) or usage.get("total_tokens") != inp + out:
                continue
            stamp = row["timestamp"]
            day = dt.datetime.fromisoformat(stamp.replace("Z", "+00:00")).astimezone().date().isoformat()
            db.execute("""INSERT INTO receipts(response,thread,parent,stamp,day,model,input,cache_read,output,reasoning)
                          VALUES(?,?,?,?,?,?,?,?,?,?) ON CONFLICT(response) DO NOTHING""",
                       (data["response_id"], thread, parent, stamp, day, data.get("model"), inp,
                        usage.get("cached_input_tokens") or 0, out, usage.get("reasoning_output_tokens") or 0))
            if before_context:
                pending = (data["response_id"], data.get("turn_id"))


def scan_sources(db, codex_home):
    parents = {}
    state = codex_home / "state_5.sqlite"
    if state.is_file():
        with contextlib.closing(sqlite3.connect(state.as_uri() + "?mode=ro", uri=True)) as index:
            if any(c[1] == "attached_thread_parent_id" for c in index.execute("pragma table_info(threads)")):
                parents.update(index.execute("SELECT id,attached_thread_parent_id FROM threads WHERE attached_thread_parent_id IS NOT NULL"))
    seen = {p: (size, modified) for p, size, modified in db.execute("SELECT path,size,modified FROM sources")}
    skipped = 0
    for folder in ("sessions", "archived_sessions"):
        for path in (codex_home / folder).rglob("rollout-*.jsonl*"):
            if not path.name.endswith((".jsonl", ".jsonl.zst")):
                continue
            try:
                stat = path.stat()
                key = str(path.relative_to(codex_home))
                if seen.get(key) == (stat.st_size, stat.st_mtime_ns):
                    continue
                with rollout_lines(path) as lines:
                    line = lines.readline()
                    if not line.endswith(b'\n'):
                        continue
                    head = json.loads(line)
                    data = head.get("payload") or {}
                    thread = data.get("id")
                    if thread and head.get("type") == "session_meta" and (data.get("attached_thread") is True or thread in parents):
                        remember_responses(db, lines, thread, parents.get(thread) or data.get("forked_from_id"))
                db.execute("INSERT OR REPLACE INTO sources VALUES(?,?,?)", (key, stat.st_size, stat.st_mtime_ns))
            except FileNotFoundError:
                if path.exists():
                    skipped += 1  # A decoder may be missing.
            except (OSError, ValueError):
                skipped += 1  # Retry unreadable sources on the next scan.
    return skipped


def collect_side_usage(codex_home: Path, ledger_path: Path) -> dict:
    codex_home = codex_home.resolve()
    ledger_path.parent.mkdir(parents=True, exist_ok=True)
    with os.fdopen(os.open(ledger_path, os.O_CREAT | os.O_APPEND | os.O_WRONLY, 0o600), "ab"):
        pass
    with contextlib.closing(sqlite3.connect(ledger_path, timeout=120)) as db, db:
        db.execute("BEGIN IMMEDIATE")
        db.execute("""CREATE TABLE IF NOT EXISTS receipts (
                      response TEXT PRIMARY KEY, thread TEXT NOT NULL, parent TEXT, stamp TEXT NOT NULL,
                      day TEXT NOT NULL, model TEXT, input INTEGER NOT NULL, cache_read INTEGER NOT NULL,
                      output INTEGER NOT NULL, reasoning INTEGER NOT NULL, pre_context_compaction INTEGER DEFAULT 0)""")
        db.execute("CREATE TABLE IF NOT EXISTS sources(path TEXT PRIMARY KEY,size INTEGER,modified INTEGER)")
        skipped = scan_sources(db, codex_home)
        sessions = {t: {"tokens": n, "calls": c, "candidates": []} for t,n,c in db.execute(
            "SELECT thread,sum(input+output),count(*) FROM receipts GROUP BY thread")}
        days = {d: {"tokens": n, "calls": c} for d,n,c in db.execute(
            "SELECT day,sum(input+output),count(*) FROM receipts GROUP BY day ORDER BY day")}
        for thread, response, day, stamp, model, inp, cache, out, reasoning in db.execute(
                "SELECT thread,response,day,stamp,model,input,cache_read,output,reasoning FROM receipts WHERE pre_context_compaction=1"):
            sessions[thread]["candidates"].append(dict(responseId=response, date=day, timestamp=stamp, model=model,
                input=inp-cache, cacheRead=cache, output=out, reasoning=reasoning))
    return {"sessions": sessions, "days": days, "firstDate": min(days, default=None), "skippedFiles": skipped}
