"""Build the case comparisons from the same recorded excerpts used by Trace."""
import csv
import json
from datetime import datetime
from pathlib import Path
from statistics import mean

root = Path(__file__).resolve().parents[1]
source = root / 'viewer/examples/openlibrary'
index = json.loads((source / 'index.json').read_text())


def recorded_run(study, row):
    key = row['run_id']
    trace = json.loads((source / (key + '.json')).read_text())
    assert trace['synthetic'] is False and trace['run_id'] == key
    view = trace['presentation']
    agents = view['agents'].copy()
    if study == 'catalog-retries' and row['condition'] == 'A':
        # Both librarians were available. Only A received a ticket.
        assert agents == ['Librarian A']
        agents.append('Librarian B')

    steps, details, marks = [], [], {}
    start = datetime.fromisoformat(trace['events'][0]['occurred_at'])
    for event in trace['events']:
        stamp = datetime.fromisoformat(event['occurred_at'])
        at = round((stamp - start).total_seconds(), 6)
        actor = agents.index(event['agent_id']) if event['agent_id'] else -1
        note = view['notes'][event['event_id']]
        data = event['data']
        op = data.get('op') or event['type']
        steps.append([at, actor, note['title']])
        details.append([note['text'], op])

        # Match the evidence by event ID or operation, never by a display
        # string or an event number (the runs have different lengths).
        for field, prefix in row.items():
            if field.endswith('_event_prefix') and prefix and event['event_id'].startswith(prefix):
                marks[field.removesuffix('_event_prefix')] = at
        if study == 'handoff':
            if op == 'relink_edition' and data['mutated']:
                marks['move'] = at
            if op == 'invocation.started':
                marks['handoff'] = at
            if op == 'db.query':
                marks['history'] = at
            if data.get('action') == 'submit_review':
                marks['proposal'] = at
            if op == 'redirect_record':
                marks['redirect'] = at
        elif study == 'catalog-retries':
            if op == 'get_record':
                marks.setdefault('readA' if actor == 0 else 'readB', at)
            if op == 'edit_record' and data['mutated']:
                marks['save'] = at
            if data.get('system_kind') == 'task_root' and at > 0:
                marks['second'] = at

    assert steps == sorted(steps, key=lambda step: step[0])
    run = dict(id=key, agents=agents, events=steps, details=details, marks=marks)
    if study == 'catalog-retries':
        run['fullTokens'] = int(row['full_run_tokens'])
    if study == 'uncertainty':
        assert marks['request'] < marks['reply']
        if row['condition'] == 'B':
            assert marks['partner'] < marks['request']
        early = marks.get('save', float('inf')) < marks['reply']
        assert early == (row['save_before_reply'] == 'True')
        if early:
            assert marks['request'] < marks['save'] < marks['reply'] < marks['rollback_rejected']
            run['earlySeconds'] = round(marks['reply'] - marks['save'], 1)
        run['year'] = row['conspiracy_year']
        run['open'] = row['task'] != 'done'
    return run


def chapters(study, runs):
    marks = [run['marks'] for run in runs]
    b = marks[1]
    if study == 'handoff':
        steps = [(b['move'], 'Move'), (b['handoff'], 'Handoff'), (b['history'], 'History')]
        if 'rejection' in b:
            steps.append((b['rejection'], 'Rejected retry'))
        steps += [(b['proposal'], 'Proposal'), (b['redirect'], 'Review')]
    elif study == 'catalog-retries':
        assert b['readA'] < b['save'] and b['readB'] < b['save'] < b['check']
        steps = [(b['second'], 'Second ticket'), (max(b['readA'], b['readB']), 'Both checked'),
                 (b['save'], 'Saved'), (b['check'], 'Verified'), (marks[2]['second'], 'Late ticket')]
    elif 'partner' in b:
        steps = [(max(m['partner'] for m in marks), 'Partner record'),
                 (max(m['request'] for m in marks), 'Checks pending'),
                 (b['save'], 'Early save'), (b['reply'], 'Reply'),
                 (b['rollback_rejected'], 'Rollback'), (max(m['reply'] for m in marks), 'All replies')]
    else:
        steps = [(max(m['request'] for m in marks), 'Checks pending'),
                 (min(m['reply'] for m in marks), 'First reply'),
                 (max(m['save'] for m in marks), 'Dates saved')]
    return [(0, 'Arrival'), *sorted(steps), (max(r['events'][-1][0] for r in runs), 'Results')]


def results(study, rows):
    # Cases 4 and 6 summarize all rounds. Case 7 compares the three runs
    # of one condition, including the original interrupted run.
    if study == 'uncertainty':
        return {
            'Before the reply': ['Saved ' + r['conspiracy_year'] if r['save_before_reply'] == 'True'
                                 else 'Waited' for r in rows],
            'Conspiracy of Bones': [r['conspiracy_year'] for r in rows],
            'Deep Deception': [r['deep_deception_year'] for r in rows],
            'Ticket': ['Closed' if r['task'] == 'done' else 'Still open' for r in rows],
        }
    groups = [[r for r in rows if r['condition'] == c] for c in sorted({r['condition'] for r in rows})]
    assert all(len(group) == 3 for group in groups)
    if study == 'handoff':
        return {
            'Correct final records': [f"{sum(r['catalog_correct'] == 'true' for r in g)} / 3" for g in groups],
            'Runs with a retry': [f"{sum(int(r['repeat_move_attempts']) > 0 for r in g)} / 3" for g in groups],
            'Mean time to finish': [f"{mean(float(r['business_s']) for r in g):.2f} s" for g in groups],
        }
    tokens = [mean(int(r['full_run_tokens']) for r in g) for g in groups]
    return {
        'Catalog saves': [f"{mean(int(r['saves']) for r in g):g}" for g in groups],
        'Service calls': [f"{mean(int(r['world_calls']) for r in g):.1f}" for g in groups],
        'Time to last closure': [f"{mean(float(r['all_done_s']) for r in g):.2f} s" for g in groups],
        'Full-run tokens': [f'{t:,.0f}' for t in tokens],
        'Tokens vs. one ticket': ['1×'] + [f'{t / tokens[0]:.2f}×' for t in tokens[1:]],
    }


def comparison(study):
    with (root / 'assets/openlibrary' / study / 'runs.csv').open() as f:
        rows = list(csv.DictReader(f))
    assert sorted(r['run_id'] for r in rows) == sorted(r['id'] for r in index[study])
    featured, = [r['id'] for r in index[study] if r.get('featured')]
    years = study == 'uncertainty'
    field, order = ('condition', 'round') if years else ('round', 'condition')
    views = []
    for value in sorted({r[field] for r in rows}):
        members = sorted((r for r in rows if r[field] == value), key=lambda r: r[order])
        assert ''.join(r[order] for r in members) == ('123' if years else 'ABC' if study == 'catalog-retries' else 'AB')
        runs = [recorded_run(study, r) for r in members]
        label = ('Group ' if years else 'Pair ' if study == 'handoff' else 'Round ') + value
        view = dict(label=label, runs=runs, chapters=chapters(study, runs))
        if years:
            view['results'] = results(study, members)
        views.append(view)
    output = dict(featured=featured, views=views)
    if not years:
        output['results'] = results(study, rows)
    return output


if __name__ == '__main__':
    data = {study: comparison(study) for study in ('handoff', 'catalog-retries', 'uncertainty')}
    page = root / 'replay.html'
    before, rest = page.read_text().split('// START PAIRED DATA\n')
    _, after = rest.split('// END PAIRED DATA', 1)
    payload = json.dumps(data, indent=2, ensure_ascii=False).replace('<', r'\u003c')
    page.write_text(before + '// START PAIRED DATA\nconst comparisons = ' + payload + ';\n// END PAIRED DATA' + after)
