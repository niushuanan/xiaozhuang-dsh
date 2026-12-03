"""Adapt native Codex token buckets and reconcile omissions against owned responses."""
from __future__ import annotations

import copy
import datetime as dt
import re
from collections import defaultdict

THREAD_ID = re.compile(r"[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}")
BUCKETS = ("input", "output", "cacheRead", "cacheWrite", "reasoning")


def missing_compactions(sessions, entries):
    """Accept the omitted prefix only when it exactly closes the session's two totals."""
    candidates = {sid: s for sid, s in sessions.items() if s["candidates"]}
    totals = defaultdict(lambda: [0, 0])
    providers = {}
    for row in entries:
        match = THREAD_ID.search(str(row.get("sessionId") or ""))
        if row.get("client") != "codex" or not match or match[0] not in candidates:
            continue
        sid = match[0]
        totals[sid][0] += sum(row.get(key, 0) for key in BUCKETS)
        totals[sid][1] += row.get("messageCount", 0)
        providers[sid, row.get("model")] = row.get("provider") or "unknown"
    corrections = []
    for sid, (tokens, calls) in totals.items():
        session = candidates[sid]
        records = session["candidates"]
        amount = sum(row["input"] + row["cacheRead"] + row["output"] for row in records)
        if (tokens + amount, calls + len(records)) != (session["tokens"], session["calls"]):
            continue
        for row in records:
            hour = dt.datetime.fromisoformat(row["timestamp"].replace("Z", "+00:00")).astimezone().strftime("%Y-%m-%d %H:00")
            corrections.append({
                "hour": hour, "model": row["model"], "provider": providers.get((sid, row["model"]), "unknown"),
                "input": row["input"], "output": row["output"], "cacheRead": row["cacheRead"],
                "cacheWrite": 0, "reasoning": row["reasoning"], "messageCount": 1,
            })
    return corrections


def codex_report_graph(raw, corrections):
    """Native 4.24+ Codex output excludes reasoning. Report output includes it."""
    graph = copy.deepcopy(raw)
    buckets = {}
    days = {}
    for day in graph["contributions"]:
        days[day["date"]] = day
        for entry in day.get("clients", []):
            if entry.get("client") != "codex":
                continue
            tokens = entry["tokens"]
            tokens["output"] = tokens.get("output", 0) + tokens.get("reasoning", 0)
            buckets[day["date"], entry.get("modelId"), entry.get("providerId")] = entry
    for row in corrections:
        date = row["hour"][:10]
        key = date, row["model"], row["provider"]
        if key not in buckets:
            if date not in days:
                days[date] = {"date": date, "intensity": 1, "clients": []}
                graph["contributions"].append(days[date])
            entry = {
                "client": "codex", "providerId": row["provider"], "modelId": row["model"],
                "tokens": {k: 0 for k in BUCKETS}, "messages": 0, "cost": 0.0,
            }
            days[date]["clients"].append(entry)
            buckets[key] = entry
        entry = buckets[key]
        for field in BUCKETS:
            entry["tokens"][field] = entry["tokens"].get(field, 0) + row[field]
        entry["messages"] += row["messageCount"]
    graph["contributions"].sort(key=lambda day: day["date"])
    return graph
