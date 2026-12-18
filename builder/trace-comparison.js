// Each pair of traces uses the same starting milestone and scale.
const TraceComparison = (() => {
  const time = event => Date.parse(event.occurred_at);
  const seconds = (from,to) => Math.round((time(to)-time(from))/1000);
  const tenths = (from,to) => ((time(to)-time(from))/1000).toFixed(1)+'s';
  const views = {
    competition: {
      step:50, caption:'All six tickets · Seconds from run start', metric:'Failed claims',
      legend:{'claim-key':'Failed claim'}
    },
    waiting: {
      step:100, caption:'Ticket 4 · Seconds from claim to close', metric:'Claim to close',
      legend:{'work-key':'Work on ticket 4','wait-key':'Handoff wait','busy-key':'Work on ticket 5','approval-key':'Redirect approval'}
    },
    approval: {
      step:10, caption:'Ticket 4 · Seconds from edition move to redirect approval', metric:'Move to approval',
      legend:{'work-key':'Work on ticket 4','wait-key':'Handoff wait'}
    }
  };
  const names = {Contributor:'Contributor', LIT:'Trainee', ImportOp:'Importer',
    SuperLib:'Lead librarian', Maintainer:'Maintainer'};
  const agent = (id,grouped) => grouped ? TraceFigures.recordedActor(id) : names[id] || id.replace('Generalist_','Agent ');

  function series(example,card) {
    const {events,presentation,run_id} = example;
    const linked = events.filter(e => card.evidence[run_id].includes(e.event_id));
    const ticket = e => presentation.notes[e.event_id]?.ticket;
    const lanes = new Map();
    const lane = id => {
      if (!lanes.has(id)) lanes.set(id,[]);
      return lanes.get(id);
    };
    function add(id,kind,from,to,label,side) {
      lane(id).push({kind,from,to,label,side});
    }
    if (card.comparison.id === 'competition') {
      presentation.agents.forEach(lane);
      const failures = linked.filter(e=>e.type==='operation.failed' && e.data.action==='claim');
      for (const e of failures) add(e.agent_id,'failure',e,e,'#'+ticket(e));
      return {origin:events[0],lanes,value:failures.length,unit:failures.length===1?'failed claim':'failed claims'};
    }

    if (card.comparison.id === 'approval') {
      const moved = linked.find(e=>e.data.op==='relink_edition');
      const saved = linked.find(e=>e.data.op==='redirect_record');
      const report = linked.find(e=>e.type==='message.sent');
      if (report) {
        const review = linked.find(e=>e.type==='invocation.started');
        add(moved.agent_id,'work',moved,report,'Check & report · '+tenths(moved,report));
        add(report.agent_id,'wait',report,review,tenths(report,review)+' wait','above');
        add(review.agent_id,'work',review,saved,'Review & approve · '+tenths(review,saved),'before');
      } else {
        add(moved.agent_id,'work',moved,saved,'Approved directly','after');
      }
      const value = Math.round((time(saved)-time(moved))/10)/100;
      return {origin:moved,lanes,value,unit:'s'};
    }

    const claimed = linked.find(e=>ticket(e)===4 && e.data.action==='claim');
    const closed = linked.find(e=>ticket(e)===4 && e.data.action==='complete');
    const request = linked.find(e=>e.type==='message.sent');
    if (!request) {
      add(claimed.agent_id,'work',claimed,closed,'Merged and closed','after');
    } else {
      const busy = linked.find(e=>ticket(e)===5 && e.data.action==='claim');
      const free = linked.find(e=>ticket(e)===5 && e.data.action==='complete');
      const start = linked.find(e=>e.type==='invocation.started');
      const step = (who,type) => events.find(e=>ticket(e)===4 && e.agent_id===who && e.type===type);
      const confirmed = step(start.agent_id,'message.sent');
      const review = step('SuperLib','invocation.started');
      const saved = events.find(e=>ticket(e)===4 && e.data.op==='redirect_record' && e.data.mutated);
      add(claimed.agent_id,'work',claimed,request,'Asked importer','above');
      add(claimed.agent_id,'wait',request,start,seconds(request,start)+'s wait');
      add(claimed.agent_id,'finish',closed,closed,'Closed','before');
      add(busy.agent_id,'busy',busy,free,'Ticket 5');
      add(start.agent_id,'work',start,confirmed,'Move edition','above');
      add(review.agent_id,'approval',review,saved,'Approve redirect','before');
    }
    return {origin:claimed,lanes,value:seconds(claimed,closed),unit:'s'};
  }

  function drawTeams(card,runs,make) {
    const teams = runs.map(run=>series(run,card));
    const {step,caption,metric,legend} = views[card.comparison.id];
    const end = Math.max(...teams.flatMap(team=>[...team.lanes.values()].flat()
      .map(mark=>(time(mark.to)-time(team.origin))/1000)));
    const scale = Math.ceil(end/step)*step;
    const percent = ms => (ms/1000/scale*100)+'%';
    const figure = make('figure','comparison-chart study-figure');
    figure.dataset.view = card.comparison.id;
    figure.append(make('figcaption','comparison-caption',caption));
    teams.forEach(({origin,lanes,value,unit},index) => {
      const team = make('div','comparison-team');
      team.dataset.run = runs[index].run_id;
      const head = make('div','comparison-team-head');
      const total = make('span','plot-total',metric+' · '+value+(unit==='s'?'s':''));
      const specialists = runs[index].presentation.agents.includes('SuperLib');
      head.append(make('strong','',specialists ? 'Specialists' : 'Generalists'),total);
      const axis = make('div','comparison-axis trace-lane trace-axis');
      const ticks = make('div','trace-track');
      axis.append(make('span','trace-role','Time'),ticks);
      for (let sec=0; sec<=scale; sec+=step) {
        const tick = make('span','tick',sec+'s');
        tick.style.left = percent(sec*1000);
        ticks.append(tick);
      }
      team.style.setProperty('--step',percent(step*1000));
      team.append(head,axis);
      for (const [id,marks] of lanes) {
        const row = make('div','comparison-lane');
        const track = make('div','comparison-track');
        row.append(make('span','comparison-agent',agent(id)),track);
        for (const [i,mark] of marks.entries()) {
          const {kind,from,to,label,side} = mark;
          const at = time(from)-time(origin);
          const node = make('button','comparison-mark '+kind);
          node.type = 'button';
          node.style.left = percent(at);
          node.style.width = percent(time(to)-time(from));
          node.dataset.from = from.event_id;
          node.dataset.to = to.event_id;
          const start = (at/1000).toFixed(2)+'s';
          const stop = ((time(to)-time(origin))/1000).toFixed(2)+'s';
          node.title = kind==='failure' ? agent(id)+' · Ticket '+label.slice(1)+' · '+start
            : label+' · '+start+(to===from?'':' – '+stop);
          node.setAttribute('aria-label',node.title);
          if (kind==='failure') {
            // Separate the two close attempts without moving either in time.
            const near = other => other && Math.abs(time(other.from)-time(from))<scale*100;
            if (near(marks[i+1])) node.classList.add('pair-first');
            if (near(marks[i-1])) node.classList.add('pair-last');
            if (near(marks[i+1]) || at>scale*900) node.classList.add('before');
          } else if (side) node.classList.add(side);
          node.append(make('span','mark-caption',label));
          track.append(node);
        }
        team.append(row);
      }
      figure.append(team);
    });
    const key = make('div','trace-key team-key');
    for (const [kind,label] of Object.entries(legend)) key.append(make('span',kind,label));
    figure.append(key);
    return figure;
  }

  function mount({trace,frame,picker,takeaways,runs,make,button,clockFor,grouped,onChange,onOpen,onClear}) {
    const paired = Object.hasOwn(views,takeaways[0].comparison.id);
    const cards = paired ? Object.keys(views).map(id=>takeaways.find(t=>t.comparison.id===id)) : takeaways;
    const params = new URLSearchParams(location.search);
    const defaultRun = card => card.comparison.run || card.preferredRun || Object.keys(card.evidence)[0];
    // Keep a paired experiment on the same round when the topic changes.
    function topicRun(card) {
      if (!grouped) return defaultRun(card);
      if (card.evidence[picker.value]) return picker.value;
      const group = id => runs.find(r=>r.run_id===id)?.label.split(' · ')[0];
      return Object.keys(card.evidence).find(id=>group(id)===group(picker.value)) || defaultRun(card);
    }
    const forRun = id => cards.find(card=>card.evidence[id]);
    const heading = document.getElementById('trace-heading');
    const hint = document.getElementById('trace-hint');
    const top = make('div','comparison-head');
    const tabs = make('div','comparison-tabs');
    tabs.setAttribute('role','group');
    tabs.setAttribute('aria-label','Takeaways');
    tabs.dataset.count = cards.length;
    const panel = make('div','comparison-panel');
    const source = make('div','trace-source');
    const locationLabel = make('span','trace-location');
    const selection = make('div','trace-selection');
    const eventLabel = make('span','trace-location');
    const instruction = grouped
      ? 'The trace shows selected events. Choose a marker to inspect an event or a bar to see both endpoints.'
      : 'Select a marker to inspect an event or a bar to see both endpoints in the full trace.';
    const sources = new Map();
    for (const run of runs) {
      const label = [...picker.options].find(option=>option.value===run.run_id).textContent;
      const events = new Map();
      const stamp = clockFor(run.events);
      for (const e of run.events) {
        const note = run.presentation.notes[e.event_id];
        if (!note && e.type!=='harness.ended') continue;
        const ticket = note?.ticket ? 'Ticket '+note.ticket+' · ' : '';
        const role = e.agent_id ? agent(e.agent_id,grouped) : run.presentation.external;
        const title = ticket+(note?.title || 'Activity ended');
        events.set(e.event_id,{label,stamp:stamp(time(e)),role,title});
      }
      sources.set(run.run_id,events);
    }
    const footer = make('div','comparison-footer');
    const explorer = make('details','comparison-explorer');
    const summary = make('summary','','Explore trace and events');
    const controls = make('div','comparison-controls');
    const filter = make('label','trace-picker','Highlight');
    const select = make('select');
    select.add(new Option('All events',''));
    cards.forEach((card,i)=>select.add(new Option(card.label,String(i))));
    filter.append(select);
    controls.append(picker.parentElement,filter);
    const back = button('comparison-back','↑ Back to excerpt',()=>{
      explorer.open=false;
      const target = panel.querySelector('.source-selected');
      (target || tabs.querySelector('[aria-pressed=true]'))?.focus({preventScroll:true});
      if (target) target.scrollIntoView({block:'center',inline:'nearest'});
      else top.scrollIntoView({block:'start'});
    });
    source.append(locationLabel);
    selection.append(eventLabel,back);
    explorer.append(summary,hint,controls,selection,frame);
    top.append(heading,tabs);
    trace.append(top,panel,footer,explorer);
    panel.id = 'comparison-panel';
    panel.setAttribute('aria-live','polite');
    explorer.id = 'trace-explorer';
    explorer.addEventListener('toggle',()=>{ if (explorer.open) onOpen(); });
    let active, selectedText, selectedMarker, targets=[];
    const eventFor = marker => marker.dataset.target || marker.dataset.from;
    function describe(run,id,range,preview) {
      if (!id) return '';
      const events = sources.get(run);
      const start = events.get(range?.from || id);
      if (!range) return [start.label,start.stamp,start.role,start.title].join(' · ');
      const end = events.get(range.to);
      return [start.label,start.stamp+' – '+end.stamp,preview || start.title+' → '+end.title].join(' · ');
    }
    function selectEvent(run,id,range) {
      const fullText = describe(run,id,range);
      // Overlapping bars can share a start, so match both endpoints.
      const matches = marker => marker.dataset.run===run && (range
        ? marker.dataset.from===range.from && marker.dataset.to===range.to
        : eventFor(marker)===id || marker.dataset.members?.split(' ').includes(id));
      if (!selectedMarker || !matches(selectedMarker)) {
        selectedMarker = targets.find(m=>m.classList.contains('trace-point') && matches(m)) || targets.find(matches);
      }
      for (const marker of targets) marker.classList.toggle('source-selected',marker===selectedMarker);
      selectedText = selectedMarker ? fullText : null;
      locationLabel.textContent = selectedText || instruction;
      eventLabel.textContent = fullText || 'Select a marker or an event to inspect it.';
      summary.textContent = 'Explore trace and events · '+(select.value===''?'All events':active.label);
    }
    document.addEventListener('click',event=>{
      if (event.target.closest('button,a,input,select,option,label,summary,.trace-navigator,[role="slider"]')) return;
      onClear();
    });
    async function inspect(run,eventId,range) {
      explorer.open = true;
      focusTopic(active);
      await onChange(active,run,eventId,range);
      if (!explorer.open || picker.value!==run) return;
      summary.focus({preventScroll:true});
      summary.scrollIntoView({block:'start',behavior:'instant'});
      // On a short screen the selected agent may still be below the fold.
      const target = frame.querySelector('[aria-pressed=true][data-event-id]');
      if (target && target.getBoundingClientRect().bottom>innerHeight-32)
        target.scrollIntoView({block:'center',behavior:'instant'});
    }
    function linkMarkers(figure) {
      targets = [...figure.querySelectorAll('button')];
      for (const marker of targets) {
        let parent=marker.parentElement;
        while (parent && !parent.dataset.run) parent=parent.parentElement;
        const run = parent.dataset.run;
        const id = eventFor(marker);
        const {from,to} = marker.dataset;
        const range = from!==to ? {from,to} : null;
        const text = describe(run,id,range,marker.dataset.preview);
        marker.dataset.run=run;
        const action = marker.dataset.members ? marker.textContent+' · View first' : 'View';
        marker.title = action+(grouped ? ' in trace · ' : ' in full trace · ')+text;
        marker.setAttribute('aria-label',marker.title);
        marker.setAttribute('aria-controls',explorer.id);
        const preview = ()=>{locationLabel.textContent=text;};
        const restore = ()=>{locationLabel.textContent=selectedText || instruction;};
        marker.addEventListener('pointerenter',preview);
        marker.addEventListener('pointerleave',restore);
        marker.addEventListener('focus',preview);
        marker.addEventListener('blur',restore);
        marker.addEventListener('click',()=>{
          selectedMarker=marker;
          inspect(run,id,range);
        });
      }
    }
    function focusTopic(card) {
      select.value = card ? String(cards.indexOf(card)) : '';
    }
    function show(card) {
      if (card===active) return focusTopic(card);
      const figure = paired ? drawTeams(card,runs,make) : TraceFigures.draw(card,runs,make,undefined,cards);
      active = card;
      tabs.querySelectorAll('button').forEach((tab,i)=>tab.setAttribute('aria-pressed',String(card===cards[i])));
      linkMarkers(figure);
      panel.replaceChildren(make('h3','',card.title),make('p','',card.detail),source,figure);
      selectEvent();
      focusTopic(card);
    }
    cards.forEach((card,i)=>{
      const tab = button('comparison-tab',null,()=>{
        show(card);
        onChange(card,topicRun(card));
      });
      tab.append(make('span','',String(i+1).padStart(2,'0')),make('strong','',card.label));
      tab.setAttribute('aria-controls',panel.id);
      tabs.append(tab);
    });
    const jump = button('comparison-jump','View in trace',()=>{
      inspect(active.evidence[picker.value] ? picker.value : defaultRun(active));
    });
    jump.setAttribute('aria-controls',explorer.id);
    footer.append(jump);
    select.addEventListener('change',()=>{
      const card = cards[select.value];
      if (card) show(card);
      onChange(card,!card || card.evidence[picker.value] ? picker.value : topicRun(card));
    });
    const requested = params.get('trace');
    const topic = cards.find(c=>c.comparison.id===params.get('takeaway'));
    show(topic || forRun(requested) || cards[0]);
    picker.value = sources.has(requested) && (!topic || topic.evidence[requested]) ? requested : topicRun(active);
    return {focusTopic,selectEvent,selectRun(id) {
      // A run without an excerpt stays available under All events.
      if (active.evidence[id]) return active;
      const card = forRun(id);
      if (card) show(card);
      return card;
    }};
  }
  return {mount,series,agent};
})();

if (typeof module!=='undefined') module.exports = TraceComparison;
