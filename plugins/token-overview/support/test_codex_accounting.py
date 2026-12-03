import unittest
from codex_accounting import codex_report_graph, missing_compactions


class CodexAccountingTests(unittest.TestCase):
    def test_compaction_only_added_when_both_receipt_totals_close(self):
        sid = "00000000-0000-0000-0000-000000000001"
        record = {"responseId": "response-2", "timestamp": "2026-11-15T01:02:03Z",
                  "model": "gpt-test", "input": 10, "cacheRead": 20, "output": 4, "reasoning": 1}
        sessions = {sid: {"candidates": [record], "tokens": 94, "calls": 2}}
        native = {"client": "codex", "sessionId": "rollout-" + sid, "model": "gpt-test",
                  "provider": "openai", "input": 10, "cacheRead": 31, "output": 7,
                  "reasoning": 12, "messageCount": 1}
        correction, = missing_compactions(sessions, [native])
        self.assertEqual((correction["model"], correction["output"]), ("gpt-test", 4))
        self.assertNotIn("responseId", correction)
        self.assertEqual(missing_compactions(sessions, [{**native, "messageCount": 2}]), [])
        self.assertEqual(missing_compactions(sessions, [{**native, "input": 44}]), [])
        self.assertEqual(missing_compactions(sessions, []), [])

        date = correction["hour"][:10]
        raw = {"contributions": [{"date": date, "clients": [
            {"client": "codex", "modelId": "gpt-test", "providerId": "openai", "messages": 1,
             "tokens": {k: native[k] for k in ("input", "cacheRead", "output", "reasoning")}},
            {"client": "dsh", "tokens": {"output": 17, "reasoning": 4}},
        ]}]}
        for _ in range(2):
            codex, dsh = codex_report_graph(raw, [correction])["contributions"][0]["clients"]
            self.assertEqual(codex["messages"], 2)
            self.assertEqual(codex["tokens"], {"input": 20, "cacheRead": 51, "output": 23,
                                               "reasoning": 13, "cacheWrite": 0})
            self.assertEqual(dsh["tokens"]["output"], 17)
            self.assertEqual(raw["contributions"][0]["clients"][0]["tokens"]["output"], 7)


if __name__ == "__main__":
    unittest.main()
