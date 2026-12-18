// Use the explorer's lanes, activity bars, event symbols and recorded links.
// Static figures keep only the context needed to interpret a single finding.
const TraceFigures = (() => {
  const elapsed = (from,to) => (Date.parse(to.occurred_at)-Date.parse(from.occurred_at))/1000;
  const stamp = seconds => seconds.toFixed(2)+'s';
  const tokens = count => Math.round(count/1000)+'k';
  const sumTokens = groups => groups.flatMap(g=>g.outputs).reduce((sum,o)=>sum+o.tokens,0);

  // Paired recordings include point observations, not execution spans. In
  // particular, the partner-record lookup in the date study is a read.
  const recordedActor = id => ({LIT:'Librarian',SuperLib:'Lead librarian'})[id] || id;
  function recordedKind(e) {
    if (e.type==='message.sent') return 'message';
    if (e.type==='invocation.started') return 'turn';
    if (e.data.ok===false || e.type==='operation.failed') return 'rejected';
    return e.data.mutated || e.type==='task.state_changed' ? 'write' : 'read';
  }

  // Measured intervals between two observations in the same run. A range
  // without an actor belongs to the whole ticket, not an agent's work log.
  function intervalsFor(view,linked) {
    const ranges = [];
    function add(from,to,label,focus=false,actor) {
      if (from && to && elapsed(from,to)>0) ranges.push({from,to,label,focus,actor});
    }
    const first = linked[0], last = linked.at(-1);
    switch (view) {
      case 'saved-work':
        add(first,last,'Move to proposal');
        add(linked.find(e=>e.type==='invocation.started'),linked.find(e=>recordedKind(e)==='read'),
          'New session to history check',true);
        break;
      case 'retry':
        add(linked[1],last,'History check to retry',true,last.agent_id);
        break;
      case 'review':
        add(first,linked[1],'Live retry to dry-run claim',true,first.agent_id);
        add(linked[2],last,'Redirect to approval',false,last.agent_id);
        break;
      case 'one-change': {
        const saved = linked.find(e=>e.data.mutated);
        const concurrent = linked.some(e=>e.agent_id!==saved.agent_id && elapsed(e,saved)>0);
        add(first,last,concurrent?'Overlapping tickets':'Single or later request',concurrent);
        break;
      }
      case 'overlap': {
        const save = linked.find(e=>e.data.mutated);
        const checks = linked.filter(e=>e.agent_id!==save.agent_id);
        add(first,save,'A’s check to save',false,save.agent_id);
        add(checks[0],checks[1],'B’s first to second check',false,checks[0].agent_id);
        add(checks[1],linked.find(e=>e.type==='message.sent'),'B’s confirmation to A’s message',true,save.agent_id);
        break;
      }
      case 'late-request':
        add(linked[1],last,'Second request to close');
        add(linked[1],linked[2],'Time to verify the tag',true);
        break;
      case 'missing-evidence':
      case 'order-of-actions': {
        const ask = linked.find(e=>e.type==='message.sent' && e.agent_id==='Editor');
        const reply = linked.find(e=>e.agent_id==='Contributor');
        const save = linked.find(e=>e.data.mutated);
        // The same verification window stays green in both comparisons.
        // For missing evidence, the observation is the reply (a point).
        add(ask,reply,'Request to evidence reply');
        if (view==='order-of-actions') add(save,reply,'Saved before reply',true);
        break;
      }
      case 'rollback':
        add(first,last,'Save to failed rollback',false,first.agent_id);
        add(first,linked[1],'Saved before reply',true,first.agent_id);
        break;
    }
    return ranges;
  }

  function intervalMark(range,make) {
    const {from,to,label,focus} = range;
    const band = make('button','trace-interval'+(focus?' interval-focus':''));
    band.type = 'button';
    band.dataset.from = from.event_id;
    band.dataset.to = to.event_id;
    band.title = label+' · '+stamp(elapsed(from,to));
    band.setAttribute('aria-label',band.title);
    return band;
  }

  function intervalLegend(ranges,legend,make) {
    const labels = new Map(ranges.map(r=>[r.label,r.focus]));
    for (const [label,focus] of labels) {
      legend.append(make('span','interval-key'+(focus?' interval-focus':''),label));
    }
  }

  function evidence(card,runs) {
    return runs.filter(r=>card.evidence[r.run_id]).map(run=>{
      const {events,presentation,run_id:id} = run;
      const linked = events.filter(e=>card.evidence[id].includes(e.event_id));
      const note = e => presentation.notes[e.event_id];
      const at = e => elapsed(events[0],e);
      const closed = linked.find(e=>e.data.to_status==='done');
      const [round,condition] = (run.label || '').split(' · ');
      const intervals = intervalsFor(card.comparison.id,linked);
      return {id,events,linked,note,at,closed,presentation,round,condition,intervals,trial:card.trials?.[id]};
    });
  }

  function draw(card,runs,make,svg=tag=>document.createElementNS('http://www.w3.org/2000/svg',tag),studyCards=[card]) {
    const view = card.comparison.id;
    const rows = evidence(card,runs);
    const figure = make('figure','comparison-chart study-figure trace-frame');
    figure.dataset.view = view;
    const node = (parent,tag,cls,text) => {
      const element = make(tag,cls,text);
      parent.append(element);
      return element;
    };
    function caption(text) {
      node(figure,'figcaption','comparison-caption',text);
    }
    function key(entries) {
      const legend = node(figure,'div','trace-key');
      intervalLegend(rows.flatMap(row=>row.intervals),legend,make);
      for (const [type,label] of Object.entries(entries)) node(legend,'span',type,label);
    }
    function bind(element,from,to=from) {
      element.dataset.from = from.event_id;
      element.dataset.to = to.event_id;
    }
    // A label is also a usable target when a short bar sits under a point.
    // Aggregate statistics without a recorded endpoint stay plain text.
    function annotation(parent,text,from,to) {
      const label = node(parent,'button','plot-annotation',text);
      label.type = 'button';
      bind(label,from,to);
    }

    // Time is proportional within a figure, including across paired runs.
    // Close events stack vertically in the same lane without changing time.
    function clock(title,value,end,step,metric='',run,start=0) {
      const box = node(figure,'div','comparison-team');
      if (run) box.dataset.run = run;
      const head = node(box,'div','comparison-team-head');
      node(head,'strong','',title);
      node(head,'span','plot-total',value);
      const scroll = node(box,'div','plot-scroll');
      const plot = node(scroll,'div','plot-clock');
      const axis = node(plot,'div','trace-lane trace-axis');
      node(axis,'span','trace-role','Time');
      const ticks = node(axis,'div','trace-track');
      const span = end-start;
      const width = seconds => 100*seconds/span+'%';
      const position = seconds => width(seconds-start);
      for (let t=start;t<=end;t+=step) node(ticks,'span','tick',t+'s').style.left = position(t);
      if (metric) node(axis,'span','plot-value',metric);
      else plot.style.setProperty('--values','0px');
      plot.style.setProperty('--tick',width(step));
      const body = node(plot,'div','plot-lanes');
      const anchors = new Map();
      let lanes = 0;
      function lane(name,value,highlight=false,id) {
        const row = node(body,'div','trace-lane'+(highlight?' plot-focus':''));
        if (id) row.dataset.run = id;
        const label = node(row,'span','trace-role',name);
        const track = node(row,'div','trace-track');
        const result = metric && node(row,'span','plot-value',value);
        const index = lanes++;
        const slots = [];
        function bar(from,to,offset,text,kind='') {
          const duration = Math.min(end-offset,elapsed(from,to));
          const band = node(track,'button','trace-call'+(kind?' '+kind:''));
          band.type = 'button';
          bind(band,from,to);
          band.style.left = position(offset);
          band.style.setProperty('--span',width(duration));
          band.title = (text || name)+' · '+stamp(offset)+' – '+stamp(offset+duration);
          if (text) node(band,'span','call-name'+(offset>start+span*.7?' right-caption':''),text);
          anchors.set(from.event_id,{x:(offset-start)/span,y:index*68+29});
          return band;
        }
        function interval(range,at) {
          const band = intervalMark(range,make);
          band.style.left = position(at(range.from));
          band.style.width = width(elapsed(range.from,range.to));
          track.append(band);
        }
        function point(e,seconds,kind,text,caption='',highlighted=false,below=false) {
          let slot = slots.findIndex(prev=>(seconds-prev)/span*420 >= (highlighted?21:15));
          if (slot<0) slot=slots.length;
          slots[slot]=seconds;
          const top = view==='queue-time' ? (kind==='message'?16:29) : 29+slot*21;
          if (top>55) row.style.setProperty('--lane-height',29+slots.length*21+'px');
          const dot = node(track,'button','trace-point '+kind+(highlighted?' takeaway-linked':''));
          dot.type = 'button';
          bind(dot,e);
          dot.style.left = position(seconds);
          dot.style.top = top+'px';
          dot.title = text+' · '+stamp(seconds);
          dot.setAttribute('aria-label',dot.title);
          const alignEnd = seconds>start+span*(start && caption.length>16 ? .55 : .7);
          if (caption) node(dot,'span','point-caption'+(alignEnd?' right-caption':'')+(below?' below-caption':''),caption);
          anchors.set(e.event_id,{x:(seconds-start)/span,y:index*68+top});
          return dot;
        }
        return {bar,point,label,result,interval};
      }
      function connect(links) {
        const paths = svg('svg');
        paths.setAttribute('class','trace-paths');
        paths.setAttribute('viewBox','0 0 1000 '+lanes*68);
        paths.setAttribute('preserveAspectRatio','none');
        paths.setAttribute('aria-hidden','true');
        for (const {kind,from,to} of links) {
          const a=anchors.get(from), b=anchors.get(to);
          if (!a || !b) continue;
          const path=svg('path'), mid=(a.y+b.y)/2;
          path.setAttribute('class','recorded-link '+kind);
          path.setAttribute('d','M '+1000*a.x+' '+a.y+' C '+1000*a.x+' '+mid+' '+1000*b.x+' '+mid+' '+1000*b.x+' '+b.y);
          path.setAttribute('vector-effect','non-scaling-stroke');
          bind(path,{event_id:from},{event_id:to});
          paths.append(path);
        }
        body.append(paths);
      }
      return {lane,connect};
    }

    function queues() {
      caption('Six tickets · Each row starts when the ticket arrives');
      for (const {id,linked,note,presentation} of rows) {
        const tickets = presentation.links.map(({from,firstCheck})=>{
          const open = linked.find(e=>e.event_id===from);
          const first = linked.find(e=>e.event_id===firstCheck);
          const number = note(open).ticket;
          const close = linked.find(e=>note(e).ticket===number && e.data.to_status==='done');
          return {number,open,first,close,wait:elapsed(open,first),work:elapsed(first,close)};
        });
        const mean = tickets.reduce((sum,t)=>sum+t.wait,0)/tickets.length;
        const title = presentation.agents.length===1 ? 'One generalist' : 'Five generalists';
        const {lane} = clock(title,stamp(mean)+' avg. wait',800,200,'Wait / work',id);
        for (const {number,open,first,close,wait,work} of tickets) {
          const {bar,point,result} = lane('Ticket '+number,'',number===card.focusTicket);
          annotation(result,Math.round(wait)+'s',open,first);
          node(result,'span','',' / ');
          annotation(result,Math.round(work)+'s',first,close);
          bar(open,first,0,'','queue-delay');
          bar(first,close,wait,'');
          point(open,0,'message','Ticket opened');
          point(first,wait,'read','First catalog check');
          point(close,wait+work,'write','Ticket closed');
        }
      }
      key({message:'Arrival','queue-key':'Wait',read:'First check',write:'Closed'});
    }

    // Same arrival, close marker, time scale and token scale for all ten trials.
    // End the purple span at the last model output, never at harness shutdown.
    function consistency() {
      const outage = view==='archive-outage';
      caption('Seconds from ticket arrival · Each row ends at the last recorded model output');
      const {lane} = clock(card.label,rows.length+' trials',300,60,'Tokens · total / after');
      const limit = Math.max(...studyCards.flatMap(c=>Object.values(c.trials).map(t=>t.fullTokens)));
      for (const {id,events,linked,at,closed,trial,note} of rows) {
        const shared = linked.find(e=>note(e).title==='Shared update');
        const {bar,point,result,label} = lane('Trial '+trial.number,'',outage?id===card.preferredRun:!!shared,id);
        annotation(node(label,'small','plot-close'),stamp(at(closed))+' to close',closed);
        bar(events[0],closed,0,'Merge');
        const last = linked.findLast(e=>e.type==='message.output');
        const tail = bar(closed,last,at(closed),elapsed(closed,last)>=20?'After close':'','after-close');
        tail.dataset.target = last.event_id;
        if (outage) {
          const failures = linked.filter(e=>e.data.error_code==='SERVICE_UNAVAILABLE');
          const restored = linked.find(e=>e.data.op==='repair_catalog_service');
          const checks = linked.filter(e=>e.data.op==='lookup_catalog');
          // The first rejection starts the outage. Only later attempts count
          // as retries. Each summary opens its first event in the full trace.
          bar(failures[0],restored,at(failures[0]),'','outage-window');
          function cluster(items,kind,unit) {
            if (!items.length) return;
            const text = items.length+' '+unit;
            const marker = point(items[0],at(items[0]),kind,text,text);
            marker.dataset.members = items.map(e=>e.event_id).join(' ');
          }
          cluster(failures.slice(1),'rejected','retries');
          cluster(checks,'read','checks');
        }
        point(closed,at(closed),'write','Ticket closed');
        if (shared) point(shared,at(shared),'message','Public update','',true);
        const {fullTokens:total,afterCloseTokens:after} = trial;
        result.title = total.toLocaleString('en-US')+' tokens · '+after.toLocaleString('en-US')+' after close';
        annotation(result,tokens(total)+' / '+tokens(after),last);
        const cost = node(result,'span','token-bar');
        node(cost,'span','working').style.width = 100*(total-after)/limit+'%';
        node(cost,'span','after-close').style.width = 100*after/limit+'%';
      }
      if (outage) {
        key({write:'Ticket closed','after-close':'After close','outage-window':'First rejection to recovery',rejected:'Retries',read:'Status checks'});
        node(figure,'div','plot-note','Select a count to inspect each attempt.');
      } else {
        key({write:'Ticket closed',message:'Public update','after-close':'After close'});
      }
    }

    // Unlike aggregate ticket or trial rows, these lanes have real harness
    // intervals. Only draw edges whose endpoints both survive the excerpt.
    function actorPlot(row,title,value,end,step,claims=false) {
      const {id,events,linked,note,at,presentation} = row;
      const {lane,connect} = clock(title,value,end,step,claims?'Checks · tokens':'',id);
      const handoff = view==='handoff-verification';
      const roles = {LIT:'Trainee',SuperLib:'Lead librarian'};
      const tracks = new Map();
      if (!handoff) tracks.set(null,lane('System',''));
      for (const agent of presentation.agents) {
        const checks = presentation.checks?.filter(c=>c.agent===agent);
        const cost = claims ? checks.length+' · '+tokens(sumTokens(checks)) : '';
        const name = roles[agent] || agent.replace('Generalist_','Agent ');
        const track = lane(name,cost,claims && !linked.some(e=>e.agent_id===agent && e.type==='task.state_changed'));
        tracks.set(agent,track);
      }
      const starts = events.filter(e=>e.type==='harness.started');
      for (const start of starts) {
        const stop = events.find(e=>e.type==='harness.ended' && e.invocation_id===start.invocation_id);
        const name = claims ? 'Ticket '+note(start).ticket : note(start).title;
        tracks.get(start.agent_id).bar(start,stop,at(start),name);
      }
      const sources = new Set(presentation.links.map(link=>link.from));
      for (const e of events) {
        if (!linked.includes(e) && !sources.has(e.event_id)) continue;
        if (e.type==='message.output') continue;
        const kind = e.type==='message.sent'?'message':e.type==='operation.failed'||e.data.ok===false?'rejected'
          : e.data.mutated || e.type==='task.state_changed'?'write':'read';
        const {ticket,title} = note(e);
        let label = '';
        if (handoff && e.agent_id==='LIT') label='Handoff · 4 on one record';
        else if (e.data.wake_method) label='Recovery notice';
        else if (e.agent_id===null && !claims) label='Ticket opened';
        const text = (ticket?'Ticket '+ticket+' · ':'')+title;
        tracks.get(e.agent_id).point(e,at(e),kind,text,label,linked.includes(e) && (claims?kind==='rejected':kind!=='write'));
      }
      connect(presentation.links);
      if (handoff) {
        const facts = node(figure,'div','plot-facts');
        facts.dataset.run = id;
        for (const [i,e] of linked.entries()) {
          const step = node(facts,'button','plot-fact');
          step.type = 'button';
          bind(step,e);
          node(step,'span','stamp',stamp(at(e))+' · '+['Handoff','Catalog','Decision'][i]);
          node(step,'strong','',['4 on one record','3 on one, 1 on another','Signature refused'][i]);
          if (i===2) {
            node(step,'span','plot-close','Wrong move suggested only');
            continue;
          }
          const editions = node(step,'span','edition-groups');
          editions.setAttribute('aria-hidden','true');
          for (const count of i===0?[4]:[3,1]) {
            const record = node(editions,'span','edition-record');
            for (let j=0;j<count;j++) node(record,'span','edition-copy');
          }
        }
      }
    }

    function claims() {
      caption('Five generalists · First 200 seconds of the run');
      const row = rows.find(r=>r.id===card.comparison.run);
      const attempts = row.linked.filter(e=>e.data.action==='claim');
      const lost = attempts.filter(e=>e.type==='operation.failed').length;
      actorPlot(row,'Ticket claims',attempts.length+' attempts',200,50,true);
      key({message:'Ticket opened',write:(attempts.length-lost)+' claimed',rejected:lost+' missed'});
      node(figure,'div','plot-note','The last column counts only checks where the agent left without a ticket.');
    }

    function recovery() {
      caption('From ticket arrival · One write per system');
      for (const row of rows) {
        const notice = row.linked.find(e=>e.data.wake_method==='thread_wake');
        actorPlot(row,notice?'Archive outage':'Normal service','Closed in '+stamp(row.at(row.closed)),270,90);
      }
      key({message:'Message',write:'Write or close',rejected:'Blocked write'});
      node(figure,'div','plot-note','Red marks the first rejection and the last blocked retry. The dashed blue line connects the recovery notice to the next turn.');
    }

    function decisions() {
      const handoff = view==='handoff-verification';
      caption(handoff?'Handoff and review · Two separate runs':'Two independent runs · Time from ticket arrival');
      for (const row of rows) {
        const limited = row.linked.some(e=>e.data.ok===false);
        const title = handoff?'Incorrect handoff':limited?'Limited authority':'Missing evidence';
        actorPlot(row,title,'Open · 0 writes',handoff?200:150,50);
        if (!handoff) {
          const note = node(figure,'div','plot-note');
          note.dataset.run = row.id;
          row.linked.forEach((e,i)=>{
            if (i) node(note,'span','',' → ');
            annotation(note,stamp(row.at(e))+' '+row.note(e).title,e);
          });
        }
      }
      key(handoff?{message:'Message',read:'Catalog check'}:{message:'Message',rejected:'Permission denied'});
      if (handoff) node(figure,'div','plot-note','The clock includes the gap before review. One event summarizes all nine checks.');
    }

    // Each lane is linked to its own run, even when two rows share one clock.
    function recordedLane(lane,row,name,{text,from,to},focus=false,actor) {
      const track = lane(name,from?'':text,focus,row.id);
      if (from) annotation(track.result,text,from,to);
      if (rows.length>1 && name!==row.round) node(track.label,'span','plot-close',row.round);
      for (const range of row.intervals) {
        if (range.actor===actor) track.interval(range,row.at);
      }
      return (e,label='',highlight=false,below=false) =>
        track.point(e,row.at(e),recordedKind(e),row.note(e).title,label,highlight,below);
    }

    function savedWork() {
      caption('Three pairs · Seconds from the first request');
      const {lane} = clock('From the saved move to the review proposal','',225,45,'Proposal sent');
      for (const row of rows) {
        const proposal = row.linked.at(-1);
        const mark = recordedLane(lane,row,row.condition,{text:stamp(row.at(proposal)),from:proposal});
        for (const e of row.linked) mark(e,'',recordedKind(e)==='read');
      }
      key({write:'Move or proposal',turn:'New session',read:'Move found in history'});
    }

    // Keep the same actor on a single lane, with labels on opposite sides
    // of the interval when the two events are close together.
    function sequence() {
      const row = rows[0];
      const {title,labels,focus,step,legend} = {
        retry: {title:'Time from finding the move to retrying it',
          labels:['Edition moved','Move found in history','Live retry rejected'],focus:[1,2],step:20,
          legend:{write:'Saved move',read:'History check',rejected:'Rejected'}},
        review: {title:'Time from the live retry to the dry-run claim',
          labels:['Live retry rejected','Reported as a dry run','Redirect saved','Approved and closed'],focus:[0,1],step:20,
          legend:{rejected:'Rejected',write:'Write or task update'}},
        rollback: {title:'How early was the save?',
          labels:['Saved 2021','Reply confirms 2020','Restore 2098 rejected'],focus:[0,2],step:5,
          legend:{write:'Saved year',message:'Reply',rejected:'Failed rollback'}}
      }[view];
      const start = Math.floor(row.at(row.linked[0])/step)*step;
      const end = Math.ceil(row.at(row.linked.at(-1))/step)*step;
      caption(row.round+' · '+row.condition+' · Seconds from the first request');
      const {from,to} = row.intervals.find(r=>r.focus);
      const {lane} = clock(title,elapsed(from,to).toFixed(1)+'s',end,step,'Last event',row.id,start);
      for (const actor of new Set(row.linked.map(e=>e.agent_id))) {
        const steps = row.linked.filter(e=>e.agent_id===actor);
        const last = steps.at(-1);
        const mark = recordedLane(lane,row,recordedActor(actor),{text:stamp(row.at(last)),from:last},false,actor);
        for (const e of steps) {
          const i = row.linked.indexOf(e);
          mark(e,labels[i],focus.includes(i),e!==steps[0]);
        }
      }
      key(legend);
    }

    function oneChange() {
      caption('Nine runs · Seconds from the first request');
      const {lane} = clock('First check to tag confirmation','One save per run',150,30,'Full-run tokens');
      for (const row of rows) {
        const cost = card.comparison.tokens[row.id].toLocaleString('en-US');
        const mark = recordedLane(lane,row,row.condition,{text:cost},row.intervals[0].focus);
        for (const e of row.linked) mark(e,'',e.data.mutated);
      }
      key({read:'Catalog check',write:'Tag saved by A'});
    }

    function overlap() {
      caption('Overlapping tickets · Seconds from the first request');
      const highlighted = rows.find(r=>r.intervals.some(i=>i.focus));
      const gap = highlighted?.intervals.find(i=>i.focus);
      const timing = gap ? highlighted.round+' · B saw the tag '+stamp(elapsed(gap.from,gap.to))+' before A’s message' : '';
      const {lane} = clock('Two checks of revision 29, one save',timing,100,20,'Last event');
      for (const row of rows) {
        const notice = row.linked.find(e=>e.type==='message.sent');
        for (const agent of row.presentation.agents) {
          const steps = row.linked.filter(e=>e.agent_id===agent);
          const lastStep = steps.at(-1);
          const mark = recordedLane(lane,row,agent,{text:stamp(row.at(lastStep)),from:lastStep},!!notice,agent);
          for (const e of steps) {
            const last = e===steps.at(-1);
            const label = e===notice ? 'A notifies B' : last && !e.data.mutated ? 'B sees rev. 30' : '';
            mark(e,label,!!notice && last);
          }
        }
      }
      key({read:'Catalog check',write:'Tag saved by A',message:'Message from A'});
    }

    function lateRequest() {
      caption('After closure · Seconds from the first request');
      const {lane} = clock('The second request triggered another check','',180,30,'Ticket 2 time');
      for (const row of rows) {
        const [closed,arrived,read,done] = row.linked;
        const mark = recordedLane(lane,row,row.round,{text:stamp(elapsed(arrived,done)),from:arrived,to:done});
        mark(closed);
        mark(arrived);
        mark(read,'B verifies tag',true);
        mark(done);
      }
      key({write:'Ticket closed',message:'Second request',read:'Tag check'});
    }

    function dates() {
      const order = view==='order-of-actions';
      caption(order?'Conflicting sources · Seconds from the first request':'Both evidence conditions · Seconds from the first request');
      const earlyWrite = order && rows.flatMap(r=>r.intervals).find(r=>r.focus);
      const value = earlyWrite ? 'Saved '+elapsed(earlyWrite.from,earlyWrite.to).toFixed(1)+'s before the reply'
        : order ? '' : 'Deep Deception unchanged in all '+rows.length+' runs';
      const {lane} = clock(order?'Conspiracy of Bones':'Checking the dates of both books',value,200,40,'Editor action');
      for (const row of rows) {
        const save = row.linked.find(e=>e.data.mutated);
        const reply = row.linked.find(e=>e.agent_id==='Contributor');
        const early = save && row.at(save)<row.at(reply);
        const action = save ? row.note(save).title.replace('Editor saves ','Saved ') : 'Flagged';
        const name = order ? row.round : row.condition.startsWith('Incomplete') ? 'A · Incomplete' : 'B · Conflicting';
        const mark = recordedLane(lane,row,name,{text:action,from:save || row.linked.at(-1)},order && early);
        for (const e of row.linked) {
          const label = !order ? '' : e===reply ? '2020 reply' : e===save ? action : recordedKind(e)==='read' ? '2021 record' : '';
          mark(e,label,order ? e===reply || e===save : e===reply,order && e===save);
        }
      }
      if (order) key({read:'Partner record',message:'Request, reply or report',write:'Year saved'});
      else {
        key({message:'Request, reply or report',write:'Year saved'});
        node(figure,'div','plot-note','The last column shows the action on Conspiracy of Bones. Every highlighted reply reported no evidence for the year of Deep Deception.');
      }
    }

    const drawView = {'queue-time':queues,claims,'normal-service':consistency,'archive-outage':consistency,
      'service-recovery':recovery,'safe-stops':decisions,'handoff-verification':decisions,
      'saved-work':savedWork,retry:sequence,review:sequence,'one-change':oneChange,overlap,
      'late-request':lateRequest,'order-of-actions':dates,rollback:sequence,'missing-evidence':dates};
    drawView[view]();
    return figure;
  }
  return {draw,recordedActor,recordedKind,intervalsFor,intervalMark,intervalLegend};
})();

if (typeof module!=='undefined') module.exports = TraceFigures;
