"""A compressed archive, a live copy and a second scan contain one response."""
import json
from pathlib import Path
import subprocess
import tempfile
import unittest

from codex_side_usage import collect_side_usage


class SideReceiptsTest(unittest.TestCase):
    def test_owned_first_compaction_once_after_archive_and_removal(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            sessions = root / 'sessions'
            sessions.mkdir()
            plain = sessions / 'rollout-side.jsonl'
            stamp = '2026-11-21T12:00:00.000Z'
            def record(kind, **payload):
                return json.dumps(dict(type=kind, timestamp=stamp, payload=payload)) + '\n'
            own = dict(turn_id='turn', response_id='own', thread_id='child',
                       usage=dict(input_tokens=100, cached_input_tokens=20, output_tokens=5,
                                  reasoning_output_tokens=2, total_tokens=105))
            plain.write_text(record('session_meta', id='child', attached_thread=True, forked_from_id='parent')
                             + record('token_usage_record', **dict(own, thread_id='parent', response_id='replay'))
                             + record('token_usage_record', **own) + record('compacted')
                             + record('turn_context', turn_id='turn', model='known-model'))
            archive = root / 'archived_sessions'
            archive.mkdir()
            zipped = archive / 'rollout-side.jsonl.zst'
            subprocess.run(['zstd','-q',str(plain),'-o',str(zipped)], check=True)
            ledger = root / 'receipts.sqlite3'
            first = collect_side_usage(root, ledger)
            self.assertEqual(first['days'], {'2026-11-21': {'tokens': 105, 'calls': 1}})
            candidate, = first['sessions']['child']['candidates']
            self.assertEqual((candidate['input'], candidate['cacheRead'], candidate['output'],
                              candidate['reasoning'], candidate['model']), (80, 20, 5, 2, 'known-model'))
            plain.unlink()
            zipped.unlink()
            self.assertEqual(collect_side_usage(root, ledger), first)


if __name__ == '__main__':
    unittest.main()
