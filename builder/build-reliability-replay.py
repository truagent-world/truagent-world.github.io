"""Refresh replay excerpts from the sibling Scenarios checkout and published traces."""
import csv
from datetime import datetime
import json
from pathlib import Path

root = Path(__file__).resolve().parents[1]
traces = root / 'viewer/examples/openlibrary'
reports = root.parent / 'Scenarios/openlibrary_sampled/reports'
index = json.loads((traces / 'index.json').read_text())
studies = {}
for study, folder in [('consistency','case_3_repeatability'), ('service-recovery','case_5_recovery')]:
    with (reports / folder / 'runs.csv').open() as source:
        rows = {row['run_id']:row for row in csv.DictReader(source)}
    # The report retains the incorrect-handoff trial outside the Case 5 replay.
    if study == 'service-recovery':
        rows.pop('OL3EdgeV4A', None)
    assert set(rows) == {r['id'] for r in index[study]}
    studies[study] = []
    for ref in index[study]:
        row = rows[ref['id']]
        data = json.loads((traces / (ref['id']+'.json')).read_text())
        assert data['synthetic'] is False and data['run_id'] == row['run_id']
        first = datetime.fromisoformat(data['events'][0]['occurred_at'])
        endpoint = row.get('close_event_prefix') or row['event_prefix']
        steps = []
        for event in data['events']:
            note = data['presentation']['notes'].get(event['event_id'])
            if not note:
                continue
            title = note['title']
            if study == 'service-recovery':
                # The merge diagram uses stable step names across both runs.
                if title in ('Move reported', 'Recovery notice sent'):
                    continue
                if title in ('Redirect and archive', 'Archive blocked'):
                    title = 'Register redirect'
                elif title == 'Resume archive':
                    title = 'Archive'
            time = (datetime.fromisoformat(event['occurred_at'])-first).total_seconds()
            detail = note['text'] if not note['text'].startswith('Recorded agent activity') else ''
            steps.append([round(time,3),event['agent_id'],title,detail,event['type']])
            # The full trace can include additional review after the reported stop.
            if event['event_id'].startswith(endpoint):
                break
        else:
            raise ValueError(f"Missing replay endpoint {endpoint} in {ref['id']}")
        assert abs(steps[-1][0]-float(row.get('release_to_close_s') or row['release_to_event_s'])) < .006
        run = dict(id=ref['id'],label=ref['label'],condition=row['condition'],
                   tokens=int(row['full_run_tokens']),steps=steps)
        if study == 'consistency':
            run.update(retries=int(row['archive_retries']),passed=row['passed']=='true')
        studies[study].append(run)
target = root / 'replay.html'
before, rest = target.read_text().split('// START RELIABILITY DATA')
_, after = rest.split('// END RELIABILITY DATA')
payload = json.dumps(studies,ensure_ascii=False).replace('</','<\\/').replace('}, {"id"', '},\n{"id"')
target.write_text(before+'// START RELIABILITY DATA\nconst studies = '+payload+';\n// END RELIABILITY DATA'+after)
