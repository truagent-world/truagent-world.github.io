const assert = require('node:assert/strict');
const {extractMessageLinks} = require('./message-links.js');
const {project, decorate} = require('./trace-model.js');

const {kind, pack} = require('./trace-views.js');

function checkClustering() {
  const read = {track:'action', cat:'file_read', start:0, e:{run_id:'run', invocation_id:'a'}};
  const nearby = {...read, start:5};
  const write = {...read, cat:'file_write', start:6};
  const separate = {...read, start:7, e:{...read.e, invocation_id:'b'}};
  const {marks, lines} = pack([read, nearby, write, separate], t=>t);
  assert.equal(lines, 3);
  assert.deepEqual(marks.map(m=>m.items), [[read,nearby],[write],[separate]]);
  assert.equal(pack([read, nearby], t=>t*5).marks.length, 2);
  assert.equal(kind({...read, error:true}), 'failed');
}
checkClustering();

function checkRecoveryTakeaways() {
  const runs = require('./examples/openlibrary/index.json')['service-recovery'];
  const takeaways = require('../builder/service-recovery-takeaways.json');
  assert.deepEqual(takeaways.map(t => Object.keys(t.evidence)),
    [['OL3Relay1212A','OL3BaseV0'], ['OL3EdgeV2','OL3EdgeV3']]);
  assert.ok(runs.some(run => run.id === 'OL3EdgeV4A' && run.label === 'Incorrect handoff'));
  const handoff = require('./examples/openlibrary/OL3EdgeV4A.json');
  const titles = handoff.events.map(e => handoff.presentation.notes[e.event_id]?.title);
  for (const title of ['Handoff seeded','Verify handoff','Records checked','Signature refused'])
    assert.ok(titles.includes(title), 'Missing full trace event: '+title);
  for (const {title,detail,evidence} of takeaways) {
    assert.ok(title && detail);
    for (const [id,ids] of Object.entries(evidence)) {
      assert.ok(runs.some(run => run.id === id));
      const {events,presentation} = require('./examples/openlibrary/' + id + '.json');
      const {items} = decorate(project(events),null);
      const linked = items.filter(i => i.track !== 'execution' && ids.includes(i.e.event_id));
      assert.ok(ids.length && linked.every(i => presentation.notes[i.e.event_id]));
      assert.deepEqual(linked.sort((a,b) => a.start-b.start).map(i => i.e.event_id),ids);
      if (id === 'OL3Relay1212A') {
        assert.equal(linked.filter(i => i.error && i.e.data.error_code === 'SERVICE_UNAVAILABLE').length,2);
        const wake = linked.find(i => i.e.data.wake_method === 'thread_wake');
        const archive = linked.find(i => i.e.data.op === 'finalize_catalog' && i.e.data.mutated);
        const closed = linked.find(i => i.e.data.to_status === 'done');
        assert.equal(takeaways[0].focusEvents[id],wake.e.event_id);
        assert.equal(((archive.start - wake.start)/1000).toFixed(2),'3.95');
        assert.equal(((closed.start - wake.start)/1000).toFixed(2),'10.58');
      }
      if (id === 'OL3EdgeV2')
        assert.ok(linked.some(i => i.e.agent_id === 'SuperLib' && i.e.type === 'message.sent'));
    }
  }
}
checkRecoveryTakeaways();

function checkRecordedComparisons() {
  const index = require('./examples/openlibrary/index.json');
  for (const study of ['handoff','catalog-retries','uncertainty']) {
    const cards = require('../builder/' + study + '-takeaways.json');
    const runs = index[study];
    for (const run of runs) {
      assert.ok(cards.some(card=>card.evidence[run.id]));
    }
    for (const card of cards) {
      assert.ok(card.title && card.detail && card.label);
      if (card.preferredRun) assert.ok(card.evidence[card.preferredRun]);
      for (const [id,ids] of Object.entries(card.evidence)) {
        assert.ok(runs.some(run=>run.id===id));
        const data = require('./examples/openlibrary/'+id+'.json');
        assert.equal(data.synthetic,false);
        const linked = data.events.filter(e=>ids.includes(e.event_id));
        assert.ok(linked.length>=2);
        assert.deepEqual(linked.map(e=>e.event_id),ids);
        for (const event of linked) {
          const note=data.presentation.notes[event.event_id];
          assert.ok(note.title && note.text);
        }
      }
    }
  }
}
checkRecordedComparisons();

function checkDivisionTakeaways() {
  const runs = require('./examples/openlibrary/index.json')['division-of-labor'];
  const takeaways = require('../builder/division-of-labor-takeaways.json');
  assert.deepEqual(takeaways.map(t=>t.comparison.id),['waiting','approval','competition']);
  for (const [team,run] of runs.entries()) {
    for (const [index,t] of takeaways.entries()) {
      const folder = t.excerpt ? t.excerpt + '/' : '';
      const {events,presentation,run_id} = require('./examples/openlibrary/' + folder + run.id + '.json');
      assert.equal(run_id,run.id);
      const ids = t.evidence[run.id];
      const linked = events.filter(e => ids.includes(e.event_id));
      assert.ok(ids.length && linked.every(e => presentation.notes[e.event_id]?.text));
      assert.deepEqual(linked.map(e => e.event_id),ids);
      for (const e of events) {
        assert.ok(!e.agent_id || presentation.agents.includes(e.agent_id));
        assert.ok(!e.data.content && !e.data.message && !e.data.arguments);
      }
      const at = e => Date.parse(e.occurred_at);
      if (index === 0) {
        assert.equal(Math.round((at(linked.at(-1))-at(linked[0]))/1000),[97,405][team]);
        if (team) assert.equal(at(linked[4])-at(linked[2]),206650);
      } else if (index === 1) {
        assert.equal(at(linked.at(-1))-at(linked[0]),[5445,44576][team]);
      } else if (t.excerpt === 'claims') {
        const lost = linked.filter(e => e.type==='operation.failed' && e.data.action==='claim');
        assert.equal(lost.length,[6,1][team]);
      }
    }
  }
}
checkDivisionTakeaways();

function checkComparisonFigures() {
  const {series} = require('../builder/trace-comparison.js');
  const cards = require('../builder/division-of-labor-takeaways.json');
  const runs = require('./examples/openlibrary/index.json')['division-of-labor'];
  const find = id => cards.find(c=>c.comparison?.id===id);
  const waiting = find('waiting'), competition = find('competition');
  const approval = find('approval');
  for (const [team,{id}] of runs.entries()) {
    const main = require('./examples/openlibrary/'+id+'.json');
    const claims = require('./examples/openlibrary/claims/'+id+'.json');
    const edits = require('./examples/openlibrary/revisions/'+id+'.json');
    const merged = {...main,events:[...main.events,...claims.events,...edits.events],
      presentation:{...main.presentation,
        notes:{...main.presentation.notes,...claims.presentation.notes,...edits.presentation.notes}}};
    // The full trace still includes the draft, edits and final model call.
    const usage = edits.events.at(-1).data.usage;
    assert.equal(usage.inputTokens+usage.cacheReadTokens,[64188,119689][team]);
    assert.equal(edits.presentation.after_draft.edits,[4,18][team]);
    assert.equal(edits.presentation.after_draft.tokens,[484174,3790826][team]);
    assert.ok(edits.events.every(e=>merged.presentation.notes[e.event_id]?.text));
    const attempt = series(merged,competition);
    assert.equal(attempt.origin,main.events[0]);
    assert.deepEqual([...attempt.lanes.keys()],main.presentation.agents);
    assert.equal(attempt.value,[6,1][team]);
    const failures = [...attempt.lanes.values()].flat();
    assert.deepEqual(failures.map(m=>m.from.event_id).sort(),[...competition.evidence[id]].sort());
    assert.ok(failures.every(m=>m.kind==='failure' && m.from===m.to));
    const merge = series(merged,waiting);
    assert.equal(merge.value,[97,405][team]);
    assert.equal(merge.origin.event_id,waiting.evidence[id][0]);
    const marks = [...merge.lanes.values()].flat();
    assert.equal(merge.lanes.size,team ? 3 : 1);
    assert.ok(marks.every(m=>m.from && m.to && Date.parse(m.from.occurred_at)<=Date.parse(m.to.occurred_at)));
    if (team) {
      const wait = marks.find(m=>m.kind==='wait'), busy = marks.find(m=>m.kind==='busy');
      assert.equal(wait.label,'207s wait');
      assert.equal(wait.from.event_id,waiting.comparison.focus);
      assert.equal(wait.to.agent_id,busy.from.agent_id);
      const times = [busy.from,wait.from,busy.to,wait.to].map(e=>Date.parse(e.occurred_at));
      assert.deepEqual(times,[...times].sort((a,b)=>a-b));
    }
    const handoff = series(merged,approval);
    const steps = [...handoff.lanes.values()].flat();
    assert.equal(handoff.value,[5.45,44.58][team]);
    assert.equal(handoff.origin.data.op,'relink_edition');
    assert.equal(steps.at(-1).to.data.op,'redirect_record');
    assert.deepEqual([steps[0].from,...steps.map(step=>step.to)].map(e=>e.event_id),approval.evidence[id]);
    if (team) {
      assert.deepEqual(steps.map(m=>m.kind),['work','wait','work']);
      assert.deepEqual(steps.map(m=>(Date.parse(m.to.occurred_at)-Date.parse(m.from.occurred_at))/1000),
        [31.46,5.616,7.5]);
    }
  }
  for (const {comparison,evidence} of cards) {
    assert.ok(evidence[comparison.run].includes(comparison.focus));
  }
}
checkComparisonFigures();

function checkTeamSize() {
  const runs = require('./examples/openlibrary/index.json')['team-size'];
  const [queue,claims] = require('../builder/team-size-takeaways.json');
  const sixth = [];
  for (const {id} of runs) {
    const {events,presentation:{links,notes,checks,agents}} = require('./examples/openlibrary/'+id+'.json');
    const pool = agents.length === 5;
    const time = e => Date.parse(e.occurred_at);
    const ticket = e => notes[e.event_id]?.ticket;
    const get = key => events.find(e=>e.event_id===key);
    assert.equal(links.length,6);
    const delays = links.map(({from,to,firstCheck}) => {
      const open = get(from), start = get(firstCheck), call = get(to);
      const closed = events.find(e=>ticket(e)===ticket(open) && e.data.action==='complete');
      assert.ok(['db.schema','get_record'].includes(start.data.op));
      assert.equal(start.agent_id,call.agent_id);
      assert.equal(ticket(start),ticket(open));
      assert.ok(time(call)<=time(start) && time(start)<time(closed));
      const wait = time(start)-time(open);
      if (ticket(open) === queue.focusTicket) sixth.push([wait,time(closed)-time(start)]);
      return wait;
    });
    assert.equal((delays.reduce((a,b)=>a+b,0)/6000).toFixed(2),pool?'14.83':'315.81');
    const evidence = filter => events.filter(filter).map(e=>e.event_id);
    assert.deepEqual(queue.evidence[id],evidence(e=>['Ticket opened','First catalog check','Ticket closed'].includes(notes[e.event_id]?.title)));
    assert.deepEqual(claims.evidence[id],evidence(e=>e.data.action==='claim'||e.type==='message.output'));
    const winners = events.filter(e=>e.type==='task.state_changed' && e.data.action==='claim');
    const failed = events.filter(e=>e.type==='operation.failed');
    assert.equal(winners.length,6);
    assert.equal(failed.length,pool?13:0);
    assert.equal(new Set(winners.map(e=>e.agent_id)).size,pool?4:1);
    assert.ok(failed.every(e=>winners.some(w=>ticket(w)===ticket(e)&&w.agent_id!==e.agent_id)));
    const total = rows => rows.flatMap(r=>r.outputs).reduce((n,o)=>n+o.tokens,0);
    assert.equal(checks.length,pool?11:0);
    assert.equal(total(checks),pool?799978:0);
    const fifth = checks.filter(c=>c.agent==='Generalist_5');
    assert.equal(fifth.length,pool?5:0);
    assert.equal(total(fifth),pool?391838:0);
    assert.ok(winners.every(e=>e.agent_id!=='Generalist_5'));
    const outputIds = checks.flatMap(c=>c.outputs.map(o=>o.id));
    assert.equal(new Set(outputIds).size,outputIds.length);
    for (const check of checks) {
      const last = get(check.outputs.at(-1).id);
      assert.equal(last.agent_id,check.agent);
      assert.equal(last.invocation_id,check.invocation_id);
      assert.equal(last.data.usage.totalTokens,check.outputs.at(-1).tokens);
      assert.ok(notes[last.event_id].text.includes(total([check]).toLocaleString('en-US')));
    }
  }
  assert.equal(sixth[0][0]-sixth[1][0],599824);
  assert.equal(sixth[1][1]-sixth[0][1],38340);
}
checkTeamSize();

function checkRepeatabilityTakeaways() {
  const runs = require('./examples/openlibrary/index.json').consistency;
  const [normal, outage] = require('../builder/consistency-takeaways.json');
  assert.equal(runs.length,10);
  assert.equal(normal.preferredRun,runs[0].id);
  assert.equal(outage.preferredRun,runs[3].id);
  for (const [group,card] of [normal,outage].entries()) {
    const ids = runs.filter((_,i)=>i%2===group).map(r=>r.id);
    assert.deepEqual(Object.keys(card.evidence),ids);
    assert.deepEqual(Object.keys(card.trials),ids);
    for (const id of ids) {
      const trial = card.trials[id];
      assert.equal(runs[trial.number-1].id,id);
      const main = require('./examples/openlibrary/' + id + '.json');
      const extra = require('./examples/openlibrary/consistency/' + id + '.json');
      const {links,afterClose,pollLoop} = extra.presentation;
      const notes = {...main.presentation.notes,...extra.presentation.notes};
      const time = e => Date.parse(e.occurred_at);
      const linked = [...main.events,...extra.events].filter(e=>card.evidence[id].includes(e.event_id))
        .sort((a,b)=>time(a)-time(b));
      assert.deepEqual(linked.map(e=>e.event_id),card.evidence[id]);
      assert.ok(linked.every(e=>notes[e.event_id]?.title && notes[e.event_id].text));
      const closed = linked.find(e=>e.data.to_status==='done');
      // The short replay still ends at closure, even when the trace continues.
      assert.equal(main.events.filter(e=>main.presentation.notes[e.event_id]).at(-1),closed);
      assert.ok(Math.abs(time(closed)-time(main.events[0])-trial.closeSeconds*1000)<2);
      const outputs = afterClose.flatMap(g=>g.outputs);
      assert.equal(new Set(outputs.map(o=>o.id)).size,outputs.length);
      assert.equal(outputs.reduce((sum,o)=>sum+o.tokens,0),trial.afterCloseTokens);
      for (const {agent,invocation,outputs} of afterClose) {
        const last = linked.find(e=>e.event_id===outputs.at(-1).id);
        assert.equal(last.type,'message.output');
        assert.equal(last.invocation_id,invocation);
        assert.equal(last.agent_id,agent);
        assert.equal(last.run_id,closed.run_id);
        assert.deepEqual(last.data,{usage:{totalTokens:outputs.at(-1).tokens}});
        assert.ok(time(last)>time(closed));
      }
      assert.equal(linked.at(-1).type,'message.output');
      if (card===normal) {
        const shared = links.filter(l=>notes[l.from].title==='Shared update');
        assert.equal(shared.length,({1:3,9:1})[trial.number] || 0);
        for (const l of shared) assert.ok(time(linked.find(e=>e.event_id===l.from))<time(closed));
      } else {
        const completion = linked.slice(0,linked.indexOf(closed)+1);
        const endMs = time(linked.at(-1))-time(main.events[0]);
        assert.equal(endMs,[100898,292565,134486,131654,110275][trial.number/2-1]);
        const failures = linked.filter(e=>e.data.error_code==='SERVICE_UNAVAILABLE');
        assert.equal(failures.length,trial.retries+1);
        const polls = linked.filter(e=>e.data.op==='lookup_catalog');
        assert.equal(polls.length,trial.number===4 ? 12 : 0);
        if (polls.length) {
          assert.equal(pollLoop.count,polls.length);
          assert.equal(trial.retries,12);
          assert.ok(time(failures.at(-1))<time(polls[0]));
          assert.ok(time(polls.at(-1))<time(completion.at(-5)));
        }
        assert.equal(completion.at(-5).type,'invocation.ended');
        assert.equal(completion.at(-4).data.op,'repair_catalog_service');
        assert.equal(completion.at(-3).data.wake_method,'thread_wake');
        assert.equal(completion.at(-2).data.op,'finalize_catalog');
        assert.ok(completion.at(-2).data.mutated);
      }
    }
  }
  const byCost = Object.values(normal.trials).sort((a,b)=>b.fullTokens-a.fullTokens);
  const times = byCost.map(t=>t.closeSeconds);
  assert.equal((Math.max(...times)-Math.min(...times)).toFixed(2),'6.64');
  assert.equal((byCost[0].fullTokens/byCost.at(-1).fullTokens).toFixed(2),'2.70');
  const high = byCost[0], low = byCost.at(-1);
  const throughClosure = trial => trial.fullTokens - trial.afterCloseTokens;
  assert.deepEqual([high.number,low.number],[1,3]);
  assert.equal((throughClosure(high)/throughClosure(low)).toFixed(2),'1.24');
  assert.equal(Math.round(100*(high.afterCloseTokens-low.afterCloseTokens)/(high.fullTokens-low.fullTokens)),89);
  assert.deepEqual(byCost.slice(0,2).map(t=>[t.number,t.afterCloseTokens]),[[1,593782],[9,328108]]);
  assert.deepEqual(Object.values(outage.trials).map(t=>Math.round(t.closeSeconds)),[95,216,92,101,90]);
}
checkRepeatabilityTakeaways();

function checkStudyFigures() {
  const {draw} = require('../builder/trace-figures.js');
  const index = require('./examples/openlibrary/index.json');
  const paired = ['handoff','catalog-retries','uncertainty'];
  const examples = {};
  for (const study of ['team-size','consistency','service-recovery',...paired]) {
    const cards = require('../builder/'+study+'-takeaways.json');
    if (study==='uncertainty') assert.deepEqual(cards.map(card=>card.comparison.id),
      ['missing-evidence','order-of-actions','rollback']);
    const runs = index[study].map(({id,label})=>{
      const run = require('./examples/openlibrary/'+id+'.json');
      if (paired.includes(study)) return {...run,label};
      if (study!=='consistency') return run;
      const extra = require('./examples/openlibrary/consistency/'+id+'.json');
      const notes = {...run.presentation.notes,...extra.presentation.notes};
      const events = [...run.events,...extra.events].sort((a,b)=>Date.parse(a.occurred_at)-Date.parse(b.occurred_at));
      return {...run,events,presentation:{...run.presentation,...extra.presentation,notes}};
    });
    for (const card of cards) {
      const nodes = [];
      // Capture the chart marks without a browser or live model.
      const make = (tag,cls,text)=>{
        const node = {tag,cls,text,dataset:{},style:{setProperty(k,v){this[k]=v;}},
          append(child){child.parentElement=this;},setAttribute(){}};
        nodes.push(node);
        return node;
      };
      const figure = draw(card,runs,make,make,cards);
      assert.equal(figure.dataset.view,card.comparison.id);
      const included = runs.filter(run=>card.evidence[run.run_id]);
      const ids = new Set(included.flatMap(run=>run.events.map(e=>e.event_id)));
      if (figure.dataset.view==='queue-time') {
        assert.ok(!nodes.some(n=>n.cls==='plot-value' || n.cls==='plot-annotation' || n.tag==='details'));
        for (const {events,run_id,presentation:{notes,links}} of included) {
          const byId = id=>events.find(e=>e.event_id===id);
          const at = e=>(Date.parse(e.occurred_at)-Date.parse(events[0].occurred_at))/1000;
          const bands = nodes.filter(n=>{
            if (!n.cls?.startsWith('trace-call ')) return false;
            let parent=n.parentElement;
            while (parent && !parent.dataset.run) parent=parent.parentElement;
            return parent?.dataset.run===run_id;
          });
          assert.equal(bands.length,18);
          for (const {from,to,firstCheck} of links) {
            const open=byId(from), turn=byId(to), check=byId(firstCheck);
            const state = status=>events.find(e=>notes[e.event_id]?.ticket===notes[from].ticket && e.data.to_status===status);
            const claim=state('claimed'), done=state('done');
            assert.equal(claim.type,'task.state_changed');
            assert.equal(claim.agent_id,turn.agent_id);
            assert.equal(turn.type,'harness.started');
            const edges=[open,claim,check,done];
            for (const [j,kind] of ['queue-delay','queue-prep','queue-work'].entries()) {
              const a=edges[j], b=edges[j+1];
              const band=bands.find(n=>n.cls==='trace-call '+kind && n.dataset.from===a.event_id);
              assert.equal(band.dataset.to,b.event_id);
              const duration=(Date.parse(b.occurred_at)-Date.parse(a.occurred_at))/1000;
              const phase = nodes.find(n=>n.cls===kind && n.parentElement.cls==='trace-key');
              assert.ok(band.dataset.preview.includes(phase.text+' ('+duration.toFixed(2)+'s)'));
              if (kind==='queue-prep') assert.ok(band.dataset.preview.includes('Turn started '+at(turn).toFixed(2)+'s'));
              // Both teams share the 0–1000 s scale, including staggered arrivals.
              assert.ok(Math.abs(parseFloat(band.style.left)-at(a)/10)<1e-6);
              assert.ok(Math.abs(parseFloat(band.style['--span'])-duration/10)<1e-6);
            }
          }
        }
      }
      if (study==='consistency') {
        for (const run of included) {
          const marks = nodes.filter(n=>n.tag==='button' && n.parentElement.parentElement.dataset.run===run.run_id);
          const merge = marks.find(n=>n.cls==='trace-call');
          const close = marks.find(n=>n.cls==='trace-point write');
          assert.equal(merge.dataset.from,run.events[0].event_id);
          assert.equal(merge.dataset.to,close.dataset.from);
          assert.equal(parseFloat(merge.style.left),0);
          assert.equal(merge.style['--span'],close.style.left);
          const tail = marks.find(n=>n.cls==='trace-call after-close');
          const last = run.events.findLast(e=>e.type==='message.output');
          assert.equal(tail.style.left,close.style.left);
          assert.equal(tail.dataset.from,close.dataset.from);
          assert.equal(tail.dataset.to,last.event_id);
          assert.equal(tail.dataset.target,last.event_id);
          const end = parseFloat(tail.style.left)+parseFloat(tail.style['--span']);
          assert.ok(Math.abs(end-(Date.parse(last.occurred_at)-Date.parse(run.events[0].occurred_at))/3000)<1e-6);
          if (card.comparison.id!=='archive-outage') continue;
          const linked = run.events.filter(e=>card.evidence[run.run_id].includes(e.event_id));
          const blocked = linked.filter(e=>e.data.error_code==='SERVICE_UNAVAILABLE');
          const repair = linked.find(e=>e.data.op==='repair_catalog_service');
          const window = marks.find(n=>n.cls==='trace-call outage-window');
          assert.equal(window.dataset.from,blocked[0].event_id);
          assert.equal(window.dataset.to,repair.event_id);
          const retries = marks.find(n=>n.cls==='trace-point rejected');
          assert.deepEqual(retries.dataset.members.split(' '),blocked.slice(1).map(e=>e.event_id));
          const checks = marks.find(n=>n.cls==='trace-point read');
          assert.deepEqual(checks?.dataset.members.split(' ') || [],
            linked.filter(e=>e.data.op==='lookup_catalog').map(e=>e.event_id));
          assert.ok(marks.filter(n=>n.cls.startsWith('trace-point')).every(n=>n.style.top==='29px'));
        }
      }
      if (paired.includes(study)) {
        // Each mark opens the original event. Elapsed-time bands may span
        // two of those events, but must never create synthetic calls or links.
        const actual = {};
        for (const marker of nodes.filter(n=>n.cls?.startsWith('trace-point '))) {
          assert.equal(marker.tag,'button');
          assert.equal(marker.dataset.from,marker.dataset.to);
          let parent=marker.parentElement;
          while (parent && !parent.dataset.run) parent=parent.parentElement;
          assert.ok(parent);
          (actual[parent.dataset.run] ??= []).push(marker.dataset.from);
        }
        for (const linked of Object.values(actual)) linked.sort();
        const expected = Object.fromEntries(Object.entries(card.evidence).map(([id,linked])=>[id,[...linked].sort()]));
        assert.deepEqual(actual,expected);
        assert.ok(!nodes.some(n=>n.tag==='path'));
        const bands = nodes.filter(n=>n.cls?.startsWith('trace-interval'));
        assert.ok(bands.length);
        assert.ok(nodes.some(n=>n.cls?.includes('takeaway-linked') || n.cls?.includes('interval-focus')));
        for (const band of bands) {
          assert.equal(band.tag,'button','An elapsed interval must link to the full trace');
          assert.equal(band.type,'button');
          const {from,to} = band.dataset;
          const run = band.parentElement.parentElement.dataset.run;
          assert.ok(card.evidence[run].includes(from) && card.evidence[run].includes(to));
          const points = nodes.filter(n=>n.cls?.startsWith('trace-point ') && n.parentElement.parentElement.dataset.run===run);
          const x = id=>parseFloat(points.find(p=>p.dataset.from===id).style.left);
          assert.equal(parseFloat(band.style.left),x(from));
          assert.ok(x(to)>x(from));
          assert.ok(Math.abs(parseFloat(band.style.width)-x(to)+x(from))<1e-6);
        }
      }
      for (const {tag,cls,dataset:{from,to},style,parentElement} of nodes) {
        if (from || to) assert.ok(ids.has(from) && ids.has(to));
        if (from && tag!=='path') assert.equal(tag,'button','Unlinked chart mark: '+cls);
        if (tag==='button') {
          // Resolve both endpoints against the run of this row, including
          // labels, which can share a timestamp with a different trial.
          let parent = parentElement;
          while (parent && !parent.dataset.run) parent=parent.parentElement;
          const run = included.find(r=>r.run_id===parent?.dataset.run);
          assert.ok(run?.presentation.notes[from],'Missing event detail: '+from);
          const first = run.events.find(e=>e.event_id===from);
          const last = run.events.find(e=>e.event_id===to);
          assert.ok(first && last && Date.parse(first.occurred_at)<=Date.parse(last.occurred_at));
          assert.ok(run.presentation.notes[to] || last.type==='harness.ended','Missing end: '+to);
        }
        if (style.left) {
          const start = parseFloat(style.left), end = start+parseFloat(style['--span'] || style.width || '0');
          assert.ok(0<=start && start<=end && end<=100.001);
        }
      }
      examples[figure.dataset.view] = cls=>nodes.filter(n=>n.cls===cls);
    }
  }
  const queue = examples['queue-time'];
  assert.equal(queue('trace-call queue-delay').length,12);
  assert.deepEqual(queue('plot-total').map(n=>n.text),['Average wait · 315.81s','Average wait · 14.83s']);
  assert.equal(examples.claims('trace-point write').length,6);
  assert.equal(examples.claims('trace-point rejected takeaway-linked').length,13);
  assert.equal(examples.claims('plot-value').at(-1).text,'5 · 392k');
  const normal = examples['normal-service'];
  assert.equal(normal('token-bar').length,5);
  assert.equal(normal('trace-point message takeaway-linked').length,2);
  const outage = examples['archive-outage'];
  for (const group of [normal,outage]) {
    assert.deepEqual(group('tick').map(n=>n.text),['0s','60s','120s','180s','240s','300s']);
    assert.equal(group('trace-call after-close').length,5);
    assert.equal(group('trace-call').length,5);
    assert.equal(group('token-bar').length,5);
  }
  assert.equal(outage('trace-call outage-window').length,5);
  assert.equal(outage('trace-point rejected').length,5);
  assert.equal(outage('trace-point read').length,1);
  assert.equal(outage('trace-point write').length,5);
  const service = examples['service-recovery'];
  assert.equal(service('trace-point write').length,6+2);
  assert.equal(service('trace-point rejected takeaway-linked').length,2);
  assert.equal(service('trace-point message takeaway-linked').length,1);
  assert.equal(examples['safe-stops']('trace-point rejected takeaway-linked').length,2);
  assert.ok(!examples['handoff-verification']);
  assert.equal(examples['saved-work']('trace-point turn').length,3);
  assert.equal(examples.retry('trace-point rejected takeaway-linked').length,1);
  assert.equal(examples['one-change']('trace-point write takeaway-linked').length,9);
  assert.equal(examples.overlap('trace-point message takeaway-linked').length,1);
  assert.equal(examples['order-of-actions']('trace-point read').length,3);
  assert.equal(examples['order-of-actions']('trace-point write takeaway-linked').length,1);
  assert.equal(examples.rollback('trace-point rejected takeaway-linked').length,1);
  assert.equal(examples['missing-evidence']('trace-point message takeaway-linked').length,6);
  const checks = examples['missing-evidence']('trace-interval');
  assert.equal(checks.length,6);
  for (const segment of examples['order-of-actions']('trace-interval')) {
    const match = checks.find(b=>b.dataset.from===segment.dataset.from);
    assert.equal(match.dataset.to,segment.dataset.to);
    assert.equal(match.style.left,segment.style.left);
    assert.equal(match.style.width,segment.style.width);
  }
  for (const [view,duration] of [['retry','26.90s'],['overlap','5.47s'],['order-of-actions','11.81s'],['rollback','11.81s']]) {
    const focused = examples[view]('trace-interval interval-focus');
    assert.equal(focused.length,1);
    assert.ok(focused[0].title.endsWith(duration));
  }
  const csv = require('node:fs').readFileSync(__dirname+'/../assets/openlibrary/catalog-retries/runs.csv','utf8');
  const [columns,...lines] = csv.trim().split(/\r?\n/).map(line=>line.split(','));
  const totals = Object.fromEntries(lines.map(row=>[row[columns.indexOf('run_id')],Number(row[columns.indexOf('full_run_tokens')])]));
  assert.deepEqual(require('../builder/catalog-retries-takeaways.json')[0].comparison.tokens,totals);
}
checkStudyFigures();

function checkStudyClocks() {
  const index = require('./examples/openlibrary/index.json');
  for (const study of ['team-size','division-of-labor','consistency','service-recovery']) {
    const cards = require('../builder/' + study + '-takeaways.json');
    assert.ok(cards.every(t => t.label && !/\bV\d+\b/.test(t.label + ' ' + t.detail)));
    for (const run of index[study]) {
      assert.doesNotMatch(run.label,/\bV\d+\b/);
      const main = require('./examples/openlibrary/' + run.id + '.json');
      const parts = [main,...new Set(cards.filter(t => t.excerpt).map(t =>
        require('./examples/openlibrary/' + t.excerpt + '/' + run.id + '.json')))];
      if (study==='division-of-labor') parts.push(require('./examples/openlibrary/revisions/'+run.id+'.json'));
      const all = parts.flatMap(p => p.events);
      const notes = Object.assign({},...parts.map(p=>p.presentation.notes));
      const lookup = new Map(all.map(e=>[e.event_id,e]));
      const {links,agents} = parts.find(p=>p.presentation.links).presentation;
      const endTime = Math.max(...all.filter(e=>['harness.ended','run.ended'].includes(e.type))
        .map(e=>Date.parse(e.occurred_at)));
      assert.ok(links.length);
      assert.equal(new Set(links.map(l=>l.context)).size,links.length);
      for (const {kind,from,to,context} of links) {
        const message = lookup.get(from), call = lookup.get(to);
        assert.equal(message.type,'message.sent');
        assert.equal(call.type,'harness.started');
        assert.ok(notes[from]?.title && notes[to]?.title && notes[to].text);
        assert.match(context,/^[0-9a-f-]{36}$/);
        assert.ok(Date.parse(message.occurred_at) <= Date.parse(call.occurred_at));
        assert.ok(!message.data.content && !message.data.receipt);
        if (kind === 'task') {
          assert.equal(message.data.system_kind,'task_root');
          assert.equal(notes[from].ticket,notes[to].ticket);
        } else if (kind === 'wake') {
          assert.equal(message.data.wake_method,'thread_wake');
          assert.equal(call.agent_id,'SuperLib');
        } else {
          assert.equal(kind,'message');
          assert.ok(message.agent_id && message.agent_id !== call.agent_id);
        }
      }
      for (const call of all.filter(e=>e.type==='harness.started')) {
        const end = all.find(e=>e.type==='harness.ended' && e.invocation_id===call.invocation_id);
        assert.ok(notes[call.event_id]?.title && notes[call.event_id].text);
        assert.ok(end && end.agent_id===call.agent_id && Date.parse(end.occurred_at)>Date.parse(call.occurred_at));
      }
      if (run.id === 'OL3EdgeV3') assert.ok(links.every(l=>l.kind==='task'));
      if (run.id === 'OL3Relay1212A') assert.ok(links.some(l=>l.kind==='wake'));
      if (run.id === 'OL3EdgeV4A') assert.ok(links.some(l=>notes[l.from].title==='Handoff seeded'));
      if (run.id === 'OLP51c5e066c8da495a_1') {
        const wait = links.find(l=>notes[l.from].title==='Handoff requested');
        const start = all.find(e=>e.type==='invocation.started' && e.invocation_id===lookup.get(wait.to).invocation_id);
        assert.equal(Date.parse(start.occurred_at)-Date.parse(lookup.get(wait.from).occurred_at),206650);
        assert.ok(links.some(l=>notes[l.from].title==='Move confirmed' && lookup.get(l.to).agent_id==='SuperLib'));
      }
      assert.ok(parts.every(part => part.run_id === run.id));
      // The incorrect handoff was seeded in an earlier execution of the same ticket.
      if (parts.length > 1) assert.equal(new Set(all.map(e=>e.run_id)).size,1);
      assert.equal(new Set(all.map(e=>e.event_id)).size,all.length);
      for (const e of all) {
        assert.ok(!e.agent_id || agents.includes(e.agent_id));
        assert.ok(Date.parse(e.occurred_at) >= Date.parse(main.events[0].occurred_at));
        assert.ok(Date.parse(e.occurred_at) <= endTime);
      }
      if (study === 'team-size' || study === 'division-of-labor') {
        assert.equal(main.events[0].type,'run.started');
        assert.equal(main.events.at(-1).type,'run.ended');
        for (const title of ['Ticket opened','Ticket closed']) {
          const tickets = Object.values(notes).filter(n=>n.title===title).map(n=>n.ticket);
          assert.deepEqual(tickets.sort(),[1,2,3,4,5,6]);
        }
      }
    }
  }
}
checkStudyClocks();

async function check(name, rejection) {
  const {events, presentation, synthetic} = require('./examples/' + name + '.json');
  assert.equal(synthetic, true);
  const graph = await extractMessageLinks(events);
  const {items} = decorate(project(events), graph);
  const byId = new Map(items.map(item => [item.e.event_id, item]));
  assert(graph.links.length > 0);
  for (const item of items) {
    if (!item.message && item.track !== 'action' && item.track !== 'execution') continue;
    if (item.message) assert.equal(kind(item), 'message');
    if (item.track === 'action')
      assert.equal(kind(item), item.error ? 'rejected' : item.e.data.mutated ? 'write' : 'read');
    const {title, text} = presentation.notes[item.e.event_id];
    assert(title && (text || item.message?.body), item.e.event_id);
    assert(!item.e.agent_id || presentation.agents.includes(item.e.agent_id));
  }
  const evidence = Object.keys(presentation.evidence).map(id => byId.get(id));
  assert(evidence.every(item => item?.track === 'action'));
  assert(evidence.some(item => item.error && item.e.data.error_code === rejection));
  for (const [id, [other, caption]] of Object.entries(presentation.related)) {
    assert(caption && byId.get(other).start < byId.get(id).start);
  }
}

(async () => {
  await check('library', 'CONFLICT');
  await check('retail', 'INVALID_STATUS');
  await check('research', 'FORBIDDEN_SELF_VERIFICATION');
  console.log('PASS: All seven cases: takeaways, synthetic timelines, event explanations and evidence');
})().catch(error => { console.error(error); process.exitCode = 1; });
