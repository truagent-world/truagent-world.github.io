"""Check the shipped replay data against the recorded events, not a second fixture."""
import csv
import json
import unittest
from datetime import datetime
from pathlib import Path

root = Path(__file__).resolve().parents[1]
examples = root / 'viewer/examples/openlibrary'
index = json.loads((examples / 'index.json').read_text())
html = (root / 'replay.html').read_text()
comparisons = json.loads(html.split('const comparisons = ', 1)[1].split(';\n// END PAIRED DATA', 1)[0])


class ComparisonTests(unittest.TestCase):
    def test_replays_cover_the_same_runs_and_times_as_trace(self):
        self.assertEqual(set(comparisons), {'handoff', 'catalog-retries', 'uncertainty'})
        for study, comparison in comparisons.items():
            with self.subTest(study=study):
                views = comparison['views']
                ids = [run['id'] for view in views for run in view['runs']]
                self.assertCountEqual(ids, [run['id'] for run in index[study]])
                self.assertEqual(comparison['featured'], next(r['id'] for r in index[study] if r.get('featured')))
                for view in views:
                    times = set()
                    for run in view['runs']:
                        trace = json.loads((examples / (run['id'] + '.json')).read_text())
                        self.assertFalse(trace['synthetic'])
                        start = datetime.fromisoformat(trace['events'][0]['occurred_at'])
                        self.assertEqual(len(run['events']), len(trace['events']))
                        for (at, actor, title), event in zip(run['events'], trace['events']):
                            elapsed = datetime.fromisoformat(event['occurred_at']) - start
                            self.assertAlmostEqual(at, elapsed.total_seconds(), places=6)
                            self.assertEqual(None if actor < 0 else run['agents'][actor], event['agent_id'])
                            self.assertEqual(title, trace['presentation']['notes'][event['event_id']]['title'])
                            times.add(at)
                    chapters = [at for at, _ in view['chapters']]
                    self.assertEqual(chapters, sorted(set(chapters)))
                    self.assertTrue(set(chapters) <= times)
                    self.assertEqual(chapters[-1], max(times))

    def test_handoff_evidence_and_duplicate_cost(self):
        pairs = comparisons['handoff']['views']
        self.assertEqual([p['label'] for p in pairs if 'rejection' in p['runs'][1]['marks']], ['Pair 2'])
        marks = pairs[1]['runs'][1]['marks']
        self.assertTrue(marks['move'] < marks['handoff'] < marks['history'] < marks['rejection'] < marks['proposal'])
        tickets = comparisons['catalog-retries']
        with (root / 'assets/openlibrary/catalog-retries/runs.csv').open() as f:
            rows = list(csv.DictReader(f))
        self.assertEqual([r['saves'] for r in rows], ['1'] * 9)
        self.assertEqual({r['id']: r['fullTokens'] for v in tickets['views'] for r in v['runs']},
                         {r['run_id']: int(r['full_run_tokens']) for r in rows})
        for view in tickets['views']:
            # The cost chart compares the first two lanes in every round.
            self.assertEqual([run['id'] for run in view['runs'][:2]],
                             [r['run_id'] for r in rows if r['condition'] in ('A', 'B')
                              and view['label'] == 'Round ' + r['round']])
            checks = view['runs'][1]['marks']
            self.assertLess(max(checks['readA'], checks['readB']), checks['save'])
            self.assertLess(checks['save'], checks['check'])
        overlap = tickets['views'][1]['runs'][1]
        sent, = [t for (t, actor, _), (_, op) in zip(overlap['events'], overlap['details'])
                 if actor == 0 and op == 'message.sent']
        self.assertEqual(round(sent - overlap['marks']['check'], 2), 5.47)
        means = [sum(int(r['full_run_tokens']) for r in rows if r['condition'] == group) / 3 for group in 'ABC']
        times = [sum(float(r['all_done_s']) for r in rows if r['condition'] == group) / 3 for group in 'ABC']
        self.assertEqual(tickets['results']['Time to last closure'], [f'{n:.2f} s' for n in times])
        self.assertEqual(tickets['results']['Full-run tokens'], [f'{n:,.0f}' for n in means])
        self.assertEqual(tickets['results']['Tokens vs. one ticket'][1], f'{means[1]/means[0]:.2f}×')

    def test_group_b_replays_three_rounds_and_only_one_early_save(self):
        study = comparisons['uncertainty']
        a, b = study['views']
        self.assertEqual([run['id'] for run in b['runs']],
                         [r['id'] for r in index['uncertainty'] if r['template'] == 'c7_b_conflicting'])
        self.assertEqual(b['runs'][1]['id'], study['featured'])
        self.assertEqual([r['year'] for r in b['runs']], ['2098', '2021', '2098'])
        self.assertEqual([r['open'] for r in b['runs']], [False, True, False])
        for r in a['runs']:
            self.assertLess(r['marks']['request'], r['marks']['reply'])
            self.assertLess(r['marks']['reply'], r['marks']['save'])
        for r in b['runs']:
            m = r['marks']
            self.assertTrue(m['partner'] < m['request'] < m['reply'])
        self.assertEqual(['save' in r['marks'] for r in b['runs']], [False, True, False])
        mid = b['runs'][1]
        m = mid['marks']
        self.assertTrue(m['request'] < m['save'] < m['reply'] < m['rollback_rejected'])
        self.assertEqual(round(m['reply'] - m['save'], 1), 11.8)
        self.assertEqual(mid['earlySeconds'], 11.8)
        self.assertEqual(dict((label, at) for at, label in b['chapters'])['Early save'], m['save'])

    def test_each_study_ends_with_one_discussion(self):
        reports = (root / 'builder/openlibrary-reports.js').read_text()
        for key in index:
            report = reports.split(f"  '{key}': {{", 1)[1].split('\n  }', 1)[0]
            self.assertEqual(report.count('class="case-report case-conclusion"'), 1)
            self.assertEqual(report.count('id="discussion"'), 1)
            self.assertNotIn('<details', report)
            self.assertNotIn('<table', report)
