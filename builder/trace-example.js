// The case page and the run viewer use the same events and context matching.
(function showExamples() {
  const trace = document.querySelector('#case-trace[data-example], #case-trace[data-study]');
  if (!trace) return;
  const study = trace.dataset.study;
  const windowSeconds = {'team-size':240, 'division-of-labor':240, consistency:45, 'service-recovery':45, handoff:120, 'catalog-retries':60, uncertainty:60}[study];
  const timeline = document.querySelector('#timeline');
  const info = document.querySelector('#event-info');
  const make = (tag, cls, text) => {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text != null) node.textContent = text;
    return node;
  };
  const button = (cls, text, click) => {
    const node = make('button', cls, text);
    node.type = 'button';
    node.addEventListener('click', click);
    return node;
  };

  const frame = timeline.parentElement;
  let current;
  let resetSelection;
  let drawLinks;
  frame.addEventListener('keydown', event => {
    if (event.key === 'Escape') resetSelection?.();
  });
  new ResizeObserver(() => drawLinks?.()).observe(timeline);

  // Use the existing example viewer for excerpts from recorded runs. The
  // index maps each report to the same run IDs as the experiment's runs.csv.
  let picker, takeaways, selectedTakeaway;
  let caseComparison, refreshExplorer;
  const comparedRuns = new Map();
  const runLabels = new Map();
  function syncTrial() {
    if (!['consistency','handoff','catalog-retries','uncertainty'].includes(study)) return;
    const doc = document.querySelector('#example iframe')?.contentDocument;
    doc?.dispatchEvent(new CustomEvent('inspect-trial',{detail:picker.value}));
  }
  document.addEventListener('replay-run', ({detail}) => {
    if (picker && picker.value !== detail && [...picker.options].some(o=>o.value===detail)) {
      picker.value=detail;
      load();
    }
  });
  async function selectRun(signal) {
    if (!picker) {
      const response = await fetch('viewer/examples/openlibrary/index.json', {signal});
      if (!response.ok) throw Error('Trace index unavailable');
      const records = (await response.json())[study];
      if (windowSeconds) {
        const summary = await fetch('builder/' + study + '-takeaways.json', {signal});
        if (!summary.ok) throw Error('Takeaways unavailable');
        takeaways = await summary.json();
        trace.dataset.takeaways = '';
      }
      const label = make('label','trace-picker','Run');
      picker = make('select');
      for (const entry of records) {
        const option = new Option(entry.label, entry.id);
        runLabels.set(entry.id,entry.label);
        picker.add(option);
      }
      const saved = new URLSearchParams(location.search).get('trace');
      const selected = records.findIndex(r => r.id === saved);
      const featured = records.findIndex(r => r.featured);
      const fallback = {'team-size':1, 'division-of-labor':1, 'service-recovery':1};
      picker.selectedIndex = selected >= 0 ? selected : featured >= 0 ? featured : fallback[study] || 0;
      picker.addEventListener('change', () => {
        syncTrial();
        load();
      });
      label.append(picker);
      frame.before(label);
    }
    // Keep the question fixed when comparing teams. A run can have several excerpts.
    if (!caseComparison && !selectedTakeaway?.evidence[picker.value]) {
      selectedTakeaway = takeaways?.find(t => t.evidence[picker.value]);
    }
    return 'openlibrary/' + encodeURIComponent(picker.value);
  }

  // Every excerpt of a run uses the same clock, lanes and event list.
  async function readExample(file,signal) {
    const read = async path => {
      const response = await fetch('viewer/examples/' + path + '.json', {signal});
      if (!response.ok) throw Error('Trace unavailable');
      return response.json();
    };
    const folders = [...new Set(takeaways?.map(t => t.excerpt).filter(Boolean))];
    if (!folders.length) return read(file);
    const [main,...parts] = await Promise.all([read(file),...folders.map(folder =>
      read('openlibrary/' + encodeURIComponent(folder) + '/' + file.split('/').at(-1)))]);
    const events = new Map();
    const notes = {};
    for (const part of [main,...parts]) {
      if (part.run_id !== main.run_id) throw Error('Mismatched run');
      for (const event of part.events) events.set(event.event_id,event);
      Object.assign(notes,part.presentation.notes);
    }
    // The replay stops at closure. Its trace may include later reviewers.
    const extension = parts.find(part => part.presentation.links)?.presentation;
    const afterDraft = parts.find(part => part.presentation.after_draft)?.presentation.after_draft;
    return {...main,events:[...events.values()].sort((a,b)=>TraceModel.time(a)-TraceModel.time(b)),
      presentation:{...main.presentation,...extension,after_draft:afterDraft,notes}};
  }

  async function prepareComparison(signal) {
    const runs = await Promise.all([...runLabels.keys()].map(id=>
      readExample('openlibrary/'+encodeURIComponent(id),signal)));
    if (signal.aborted) return;
    for (const run of runs) comparedRuns.set(run.run_id,run);
    caseComparison = TraceComparison.mount({
      trace,frame,picker,takeaways,runs,make,button,
      onChange(card,run) {
        selectedTakeaway = card;
        picker.value = run;
        load();
      },
      onOpen() { refreshExplorer?.(); }
    });
    selectedTakeaway = caseComparison.active;
    if (!runLabels.has(new URLSearchParams(location.search).get('trace'))) {
      picker.value = selectedTakeaway.comparison.run;
    }
  }

  async function load() {
    current?.abort();
    const request = current = new AbortController();
    frame.setAttribute('aria-busy', 'true');
    frame.setAttribute('aria-label', document.getElementById('scenario-name').textContent + ' timeline');
    try {
      const file = study ? await selectRun(request.signal) : trace.dataset.example;
      if (study==='division-of-labor' && !caseComparison) {
        await prepareComparison(request.signal);
        if (request.signal.aborted) return;
      }
      const example = comparedRuns.get(picker?.value) || await readExample(file,request.signal);
      // Recorded studies carry only verified endpoint IDs, never private context.
      const graph = study ? null : await MessageLinks.extractMessageLinks(example.events);
      if (request.signal.aborted) return;
      timeline.replaceChildren();
      render(example, graph || {links:[]});
    } catch (error) {
      if (request.signal.aborted) return;
      console.error(error);
      resetSelection = drawLinks = null;
      timeline.textContent = 'Could not load this example. ';
      timeline.append(button('back-to-analysis', 'Try again', () => load()));
      info.replaceChildren();
    } finally {
      if (request === current) frame.removeAttribute('aria-busy');
    }
  }

  function render({events, scenario_id, presentation}, graph) {
    const {items} = TraceModel.decorate(TraceModel.project(events), study ? null : graph);
    const origin = TraceModel.time(events[0]), end = TraceModel.time(events.at(-1));
    // A read and the ensuing write can be only a few milliseconds apart.
    const fine = new Set();
    if (study) for (let j = 1; j < events.length; j++) {
      const t = TraceModel.time(events[j]), prev = TraceModel.time(events[j-1]);
      if (t - prev < 10) fine.add(prev).add(t);
    }
    const stamp = time => Number(((time - origin) / 1000).toFixed(fine.has(time) ? 3 : 2)) + 's';
    const position = time => 100 * (time - origin) / (end - origin) + '%';
    const role = id => caseComparison && id ? TraceComparison.agent(id)
      : TraceModel.agentLabel(scenario_id, id)?.replace(/^Generalist_/, 'Generalist ') || presentation.external;
    const calls = items.filter(i => i.track === 'execution' && !i.terminal).sort((a,b) => a.start-b.start);
    // Curated excerpts can cite turn boundaries and token counts that the full
    // viewer normally folds into an execution bar or a model step.
    if (study) for (const e of events) {
      if (['invocation.started','invocation.ended','message.output'].includes(e.type) && !items.some(i => i.e.event_id === e.event_id))
        items.push({e, start:TraceModel.time(e), track:'event'});
    }
    const records = items.filter(i => study ? i.track !== 'execution' && presentation.notes[i.e.event_id]
      : i.message || i.track === 'action').sort((a,b) => a.start-b.start);
    // Keep model usage in the event list without adding an activity marker.
    const points = records.filter(i => i.e.type !== 'message.output');
    const byMessage = key => records.find(i => i.message?.key === key);
    const byCall = id => id && calls.find(i => i.e.invocation_id === id);
    const parent = i => i.track === 'execution' ? i : byCall(i.e.invocation_id);
    const title = item => presentation.notes[item.e.event_id].title;
    const byId = new Map(records.map(item => [item.e.event_id, item]));
    const marks = new Map(), lanes = new Map();
    let selected = null;

    function mark(i, cls, text) {
      const node = button(cls,text,()=>choose(selected === i ? null : i));
      const ticket = presentation.notes[i.e.event_id].ticket;
      node.setAttribute('aria-label',[ticket && 'Ticket '+ticket,role(i.e.agent_id),title(i),stamp(i.start)].filter(Boolean).join(' · '));
      node.setAttribute('aria-controls','event-info');
      node.dataset.eventId = i.e.event_id;
      node.style.left = position(i.start);
      marks.set(i,node);
      return node;
    }
    function lane(name) {
      const row = make('div','trace-lane');
      const track = make('div','trace-track');
      row.append(make('span','trace-role',name),track);
      timeline.append(row);
      return track;
    }
    const axis = lane('Time');
    axis.parentNode.classList.add('trace-axis');
    if (!study) {
      timeline.style.setProperty('--tick',position(origin+15000));
      for (let t=origin; t<end-5000; t+=15000) {
        const tick = make('span','tick',stamp(t));
        tick.style.left = position(t);
        axis.append(tick);
      }
      axis.append(make('span','tick end',stamp(end)));
    }
    lanes.set(null,lane(presentation.external));
    for (const id of presentation.agents) lanes.set(id,lane(role(id)));
    for (const call of calls) {
      const bar = mark(call,'trace-call');
      if (takeaways) bar.title = bar.getAttribute('aria-label');
      bar.style.setProperty('--span',position(origin+call.stop-call.start));
      const ticket = presentation.notes[call.e.event_id].ticket;
      bar.append(make('span','call-name',(takeaways && ticket ? ticket+' · ' : '') + title(call)));
      bar.append(make('span','mobile-time',stamp(call.start)+' – '+stamp(call.stop)));
    }
    for (const i of points) {
      if (i.e.type === 'operation.failed') i.error = true;
      const type = i.message || i.e.type === 'message.sent' ? 'message' : i.error ? 'rejected' :
        i.e.type === 'tool.returned' ? 'write' :
        i.e.data.mutated || i.e.type === 'task.state_changed' ? 'write' : i.e.type.startsWith('invocation.') ? 'turn' : 'read';
      const point = mark(i,'trace-point '+type);
      if (takeaways && !calls.length) point.append(make('span','point-caption',title(i)));
      if (study) point.title = point.getAttribute('aria-label');
      if (!i.e.agent_id && (!study || i === records[0]) && !takeaways) point.append(make('span','call-name',presentation.request));
      point.append(make('span','mobile-time',stamp(i.start)));
    }
    // Keep keyboard and compact layouts in event order, including repeated calls.
    for (const item of [...calls,...points].sort((a,b)=>a.start-b.start))
      lanes.get(item.e.agent_id).append(marks.get(item));
    const paths = document.createElementNS('http://www.w3.org/2000/svg','svg');
    paths.setAttribute('class','trace-paths');
    paths.setAttribute('aria-hidden','true');
    timeline.append(paths);
    const legend = make('div','trace-key');
    for (const key of ['Message','Read','Write','Rejected','Turn']) {
      const cls = key.toLowerCase();
      if (study ? timeline.querySelector('.trace-point.' + cls) : key !== 'Turn') legend.append(make('span',cls,key));
    }
    timeline.append(legend);

    // A task match and a message in a turn's context are different evidence.
    // Never connect neighboring activities on the strength of timing alone.
    function recordedLinks(nav) {
      const links = presentation.links.map(({kind,from,to,firstCheck}) => {
        const call = calls.find(c => c.e.event_id === to);
        const turn = records.find(r => r.e.type === 'invocation.started' && r.e.invocation_id === call.e.invocation_id);
        return {kind,source:byId.get(from),target:byId.get(firstCheck) || turn || call,call};
      });
      const row = make('div','trace-connection');
      const label = make('span','connection-kind');
      const source = button('connection-end',null,()=>choose(active.source));
      const target = button('connection-end',null,()=>choose(active.target));
      const hint = make('span','connection-hint','Select a ticket, message or activity to inspect a recorded link.');
      const arrow = make('span','connection-arrow','→');
      row.append(label,source,arrow,target,hint);
      nav.append(row);
      let active = null;
      const note = item => presentation.notes[item.e.event_id];
      function caption(node,item) {
        const ticket = note(item).ticket;
        node.textContent = stamp(item.start)+' · '+(ticket ? 'Ticket '+ticket+' · ' : '')+title(item);
        node.setAttribute('aria-label','Go to '+marks.get(item).getAttribute('aria-label'));
      }
      function update(link) {
        if (active) marks.get(active.call).classList.toggle('link-target',false);
        active = link;
        hint.hidden = !!link;
        for (const node of [label,source,arrow,target]) node.hidden = !link;
        if (!link) return;
        const wait = link.kind === 'task' && link.target !== link.call;
        const metric = study === 'team-size' ? 'Queue time' : 'Task wait';
        label.textContent = wait ? metric+' · '+((link.target.start-link.source.start)/1000).toFixed(2)+'s'
          : {task:'Task start',message:'Message in context',wake:'Recovery notice'}[link.kind];
        row.dataset.kind = link.kind;
        caption(source,link.source);
        caption(target,link.target);
        marks.get(link.call).classList.toggle('link-target',true);
      }
      return (from,to,ids) => {
        const visible = item => item.start >= from && item.start <= to;
        const inView = l => visible(l.source) || visible(l.target);
        const linked = item => ids.includes(item.e.event_id);
        const ticket = ids.length && note(byId.get(ids[0])).ticket;
        let link;
        if (selected) {
          link = links.find(l => l.source === selected || l.target === selected || l.call === selected ||
            l.call.e.invocation_id === selected.e.invocation_id);
        } else {
          // Keep long waits and edits tied to the same ticket even if its
          // opening event is outside the fixed window.
          const focus = ids.length && selectedTakeaway?.focusTicket;
          const relevant = (focus && links.find(l => note(l.source).ticket === focus)) ||
            links.find(l => linked(l.source) || linked(l.target)) ||
            (ticket && links.find(l => note(l.source).ticket === ticket));
          const visibleMessage = links.find(l => l.kind !== 'task' && inView(l));
          link = relevant && (ticket || inView(relevant)) ? relevant : visibleMessage || relevant || links.find(inView);
        }
        if (link !== active) update(link);
        paths.replaceChildren();
        if (!link || !paths.clientWidth || !visible(link.source)) return;
        // A single public message can reach several reviewers. A selected
        // recipient isolates its own link.
        for (const edge of links) {
          if (edge.source !== link.source || !visible(edge.target)) continue;
          if (selected && selected !== link.source && edge !== link) continue;
          drawConnection(edge);
        }
      };
      function drawConnection(link) {
        const a = marks.get(link.source).getBoundingClientRect();
        const b = marks.get(link.target).getBoundingClientRect();
        const box = timeline.getBoundingClientRect();
        const x = a.left+a.width/2-box.left, y = a.top+a.height/2-box.top;
        const u = b.left-box.left+(link.target === link.call ? 0 : b.width/2);
        const v = b.top-box.top+(link.target === link.call ? 29 : b.height/2);
        const path = document.createElementNS(paths.namespaceURI,'path');
        path.setAttribute('class','recorded-link '+link.kind);
        path.setAttribute('d',`M ${x} ${y} C ${x} ${(y+v)/2} ${u} ${(y+v)/2} ${u} ${v}`);
        paths.append(path);
      }
    }

    function timeNavigator() {
      const span = end-origin;
      // Compare like-for-like across runs. The six-ticket study has a longer
      // working interval than the single-ticket recovery study.
      const fixedWidth = Math.min(span,(windowSeconds || 0)*1000);
      const minSpan = span * .08;
      const nav = make('div','trace-navigator');
      const tools = make('div','range-tools');
      const range = make('span','range-value');
      const rail = make('div','range-rail');
      const thumb = make('div','range-thumb');
      const showConnection = presentation.links?.length && recordedLinks(nav);
      let highlighted = [];
      let from = origin, to = origin+(fixedWidth || span), drag = null, manual = false;
      let out, into, all;
      tools.append(range);
      if (!fixedWidth) {
        const zoom = factor => setWindow((from+to)/2,(to-from)*factor);
        out = button('range-zoom','−',()=>zoom(2));
        into = button('range-zoom','+',()=>zoom(.5));
        all = button('range-full','Full trace',()=>setWindow(origin,span));
        out.setAttribute('aria-label','Zoom out');
        into.setAttribute('aria-label','Zoom in');
        tools.append(out,into,all);
      }
      const dots = records.map(item => {
        const dot = make('span','range-event');
        dot.style.left = position(item.start);
        rail.append(dot);
        return dot;
      });
      thumb.tabIndex = 0;
      thumb.setAttribute('role','slider');
      thumb.setAttribute('aria-label','Visible time range. Drag or use arrow keys to pan.');
      thumb.setAttribute('aria-valuemin','0');
      rail.append(thumb);
      const ends = make('div','range-ends');
      ends.append(make('span','','0s'),make('span','','Drag to pan'),make('span','',stamp(end)));
      nav.append(tools,rail,ends);
      timeline.append(nav);

      function paint() {
        const width = to-from;
        const local = time => 100*(time-from)/width + '%';
        const pixels = axis.clientWidth || 560;
        const ticks = Math.max(2,Math.min(6,Math.floor(pixels/82)));
        const seconds = [1,2,5,10,15,20,30,45,60,90,120,180,240,300].find(s=>s*1000*ticks>=width);
        const step = fixedWidth && ticks >= 3
          ? width / (width === 240000 && ticks >= 4 ? 4 : width === 180000 && ticks === 6 ? 6 : 3)
          : seconds ? seconds*1000 : width/ticks;
        timeline.style.setProperty('--tick',local(from+step));
        axis.replaceChildren();
        for (let t=from; t<to-step*.62; t+=step) {
          const tick = make('span','tick',stamp(t));
          tick.style.left = local(t);
          axis.append(tick);
        }
        axis.append(make('span','tick end',stamp(to)));
        const labelEdges = new Map();
        for (const item of calls.slice().reverse()) {
          const bar = marks.get(item);
          bar.hidden = item.stop <= from || item.start >= to;
          if (bar.hidden) continue;
          const start = Math.max(from,item.start), stop = Math.min(to,item.stop);
          bar.style.left = local(start);
          bar.style.setProperty('--span',100*(stop-start)/width+'%');
          bar.classList.toggle('near-end',start>from+width*.78);
          if (takeaways) {
            // Keep adjacent labels apart, including bars clipped by panning.
            const edge = labelEdges.get(item.e.agent_id) ?? pixels;
            const left = (start-from)*pixels/width;
            const name = bar.querySelector('.call-name');
            const offset = Math.min(0,Math.max(-left,edge-left-(name.scrollWidth || 0)));
            name.style.left = offset+'px';
            name.style.maxWidth = Math.max(0,edge-left-offset)+'px';
            labelEdges.set(item.e.agent_id,left+offset-6);
          }
        }
        // Use full-run spacing to keep the lanes and overview still while panning.
        const slots = new Map();
        const rowHeight = takeaways && !calls.length ? 40 : 22;
        for (const item of points) {
          const point = marks.get(item);
          point.hidden = item.start < from || item.start > to;
          if (!point.hidden) point.style.left = local(item.start);
          const lane = lanes.get(item.e.agent_id);
          const rows = slots.get(lane) || [];
          let row = rows.findIndex(last => (item.start-last)*pixels >= (fixedWidth || span)*24);
          if (row < 0) row = rows.length;
          point.style.top = (29+row*rowHeight)+'px';
          rows[row] = item.start;
          slots.set(lane,rows);
        }
        // Excerpts without execution intervals have point events only.
        // Fit captions between neighboring markers without implying a duration.
        if (takeaways && !calls.length) {
          const edges = new Map();
          for (const item of points) {
            const point = marks.get(item);
            if (point.hidden) continue;
            const caption = point.querySelector('.point-caption');
            const key = item.e.agent_id + ':' + point.style.top;
            const x = pixels*(item.start-from)/width;
            const prev = edges.get(key);
            const left = prev ? (prev.x+x)/2+3 : 0;
            if (prev) prev.caption.style.maxWidth = Math.max(0,left-6-prev.start)+'px';
            const start = Math.max(left,Math.min(x-75,pixels-150));
            caption.style.left = (11+start-x)+'px';
            caption.style.maxWidth = Math.max(0,pixels-start)+'px';
            edges.set(key,{x,start,caption});
          }
        }
        for (const lane of lanes.values()) {
          const rows = slots.get(lane)?.length || 1;
          lane.style.height = 54+rowHeight*(rows-1)+'px';
        }
        range.textContent = stamp(from)+' – '+stamp(to);
        thumb.style.left = position(from);
        thumb.style.width = 100*width/span+'%';
        thumb.setAttribute('aria-valuenow',String(Math.round((from-origin)/10)/100));
        thumb.setAttribute('aria-valuemax',String(Math.round((span-width)/10)/100));
        thumb.setAttribute('aria-valuetext',range.textContent);
        if (!fixedWidth) {
          out.disabled = all.disabled = width >= span;
          into.disabled = width <= minSpan+1;
        }
        if (showConnection) showConnection(from,to,highlighted);
      }
      function setWindow(center,width,custom=true) {
        manual = custom;
        width = fixedWidth || Math.min(span,Math.max(Math.ceil(minSpan),Math.round(width)));
        from = Math.max(origin,Math.min(end-width,Math.round(center-width/2)));
        to = from+width;
        paint();
      }
      function at(event) {
        const box = rail.getBoundingClientRect();
        return origin + (event.clientX-box.left)*span/box.width;
      }
      rail.addEventListener('pointerdown',event => {
        if (event.button !== 0 || drag) return;
        event.preventDefault();
        thumb.focus({preventScroll:true});
        const time = at(event);
        if (to-from === span || time < from || time > to)
          setWindow(time,to-from === span ? span*.4 : to-from);
        drag = {pointer:event.pointerId,offset:time-(from+to)/2};
        rail.setPointerCapture(event.pointerId);
      });
      rail.addEventListener('pointermove',event => {
        if (drag && event.pointerId===drag.pointer) setWindow(at(event)-drag.offset,to-from);
      });
      for (const event of ['pointerup','pointercancel','lostpointercapture'])
        rail.addEventListener(event,()=>{ drag = null; });
      thumb.addEventListener('keydown',event => {
        const center = (from+to)/2, width = to-from;
        const centers = {ArrowLeft:center-width/10,ArrowRight:center+width/10,
          PageUp:center-width,PageDown:center+width,Home:origin,End:end};
        if (!Object.hasOwn(centers,event.key)) return;
        event.preventDefault();
        setWindow(centers[event.key],width);
      });
      return {
        paint,
        get manual() { return manual; },
        focus(item,ids,anchor) {
          highlighted = ids;
          records.forEach((record,index) => {
            dots[index].classList.toggle('linked',ids.includes(record.e.event_id));
            dots[index].classList.toggle('selected',record === item);
          });
          const targets = item ? [item] : ids.map(id=>byId.get(id)).filter(Boolean);
          if (!targets.length) return setWindow(origin,span,false);
          const first = anchor?.start ?? Math.min(...targets.map(t=>t.start));
          if (fixedWidth) {
            // Give the first linked event a little lead-in, even for long handoffs.
            const center = item ? first : first+fixedWidth*.4;
            return setWindow(center,fixedWidth,false);
          }
          const last = Math.max(...targets.map(t=>t.track==='execution' ? t.stop : t.start));
          const padding = Math.max(span*.07,(last-first)*.1);
          setWindow((first+last)/2,Math.max(last-first+2*padding,item ? Math.min(to-from,span*.3) : 0),false);
        }
      };
    }

    function showPaths() {
      paths.replaceChildren();
      if (!selected || !paths.clientWidth) return;
      const bounds = timeline.getBoundingClientRect();
      const sx = bounds.width / timeline.offsetWidth, sy = bounds.height / timeline.offsetHeight;
      for (const link of graph.links) {
        const from = byMessage(link.message_key), to = byCall(link.target_invocation_id);
        if (!from || !to || !(selected === from || selected === to || selected === parent(from))) continue;
        const a = marks.get(from).getBoundingClientRect(), b = marks.get(to).getBoundingClientRect();
        const x1 = (a.left+a.width/2-bounds.left)/sx, x2 = (b.left-bounds.left)/sx;
        const y1 = (a.top+a.height/2-bounds.top)/sy, y2 = (b.top-bounds.top)/sy+34;
        const line = document.createElementNS(paths.namespaceURI,'path');
        line.setAttribute('d','M '+x1+' '+y1+' C '+x1+' '+(y1+y2)/2+' '+x2+' '+(y1+y2)/2+' '+x2+' '+y2);
        paths.append(line);
      }
    }

    function explain(i) {
      return i.message ? i.message.body : presentation.notes[i.e.event_id].text;
    }

    function evidence(i, text = title(i), click = () => choose(i,true)) {
      const row = button('evidence-row',null,click);
      row.append(make('span','stamp',stamp(i.start)),make('span','',text));
      const ticket = presentation.notes[i.e.event_id]?.ticket;
      if (ticket) row.children[1].prepend(make('span','event-ticket','Ticket '+ticket));
      if (i.error) row.append(make('span','denied',study === 'team-size' || caseComparison ? role(i.e.agent_id) : 'Rejected'));
      else row.append(make('span','actor',role(i.e.agent_id)));
      return row;
    }
    function overview(left,right) {
      left.append(make('h3','',presentation.heading));
      for (const text of presentation.summary) left.append(make('p','',text));
      for (const [id, caption] of Object.entries(presentation.evidence)) {
        right.append(evidence(byId.get(id), caption));
      }
    }
    function detail(i,left,right) {
      const d = i.e.data;
      const time = stamp(i.start) + (i.track === 'execution' ? ' – '+stamp(i.stop) : '');
      left.append(make('div','trace-meta',role(i.e.agent_id)+' · '+time),make('h3','',title(i)),make('p','',explain(i)));
      if (study) {
        left.append(make('code','',d.error_code || d.action || d.op || i.e.type),
          make('code','',picker.value + ' · ' + i.e.event_id));
        right.append(make('h4','','Selected events'));
        for (const item of records) {
          const row = evidence(item);
          if (item === i) row.setAttribute('aria-current','true');
          right.append(row);
        }
        left.append(button('back-to-analysis','Back to overview',()=>choose(null,true)));
        return;
      }
      if (i.track === 'action') {
        const rev = d.revisions?.[0];
        const key = rev?.resource_key || d.details.target_key || d.details.from_key;
        left.append(make('code','',d.op+' · '+key));
        if (d.error_code) left.append(make('code','',d.error_code));
        else if (d.mutated) left.append(make('code','','Revision '+rev.before_rev+' → '+rev.after_rev));
      }
      if (i.message) {
        if (i.message.consumers.length) right.append(make('h4','','Included in context'));
        for (const link of i.message.consumers) {
          const call = byCall(link.target_invocation_id);
          if (call) right.append(evidence(call));
        }
        if (parent(i)) right.append(evidence(parent(i),'Sent during '+title(parent(i)).toLowerCase()));
      } else {
        const call = parent(i);
        right.append(make('h4','','Activity'));
        const inputs = graph.links.filter(l=>l.target_invocation_id===call.e.invocation_id).map(l=>byMessage(l.message_key));
        const steps = records.filter(r=>parent(r)===call);
        for (const r of [...inputs,...steps]) {
          const row = evidence(r, r.message ? (inputs.includes(r)?'Received · ':'Sent · ')+title(r) : title(r));
          if (r===i) row.setAttribute('aria-current','true');
          right.append(row);
        }
        const related = presentation.related[i.e.event_id];
        if (related) right.append(evidence(byId.get(related[0]),related[1]));
      }
      left.append(button('back-to-analysis','Back to overview',()=>choose(null,true)));
    }
    // Takeaways belong to the case. Only the current run's evidence is drawn.
    function takeawayPanel() {
      const run = picker.value;
      const grouped = ['handoff','catalog-retries','uncertainty'].includes(study);
      const groupOf = id => runLabels.get(id)?.split(' · ')[0];
      let current = selectedTakeaway;
      document.getElementById('trace-hint').textContent = grouped
        ? 'Time starts at the first ticket message. Select a takeaway to highlight its events, or choose another run to compare.'
        : study === 'team-size'
        ? 'All six tickets share one clock. Queue time runs from arrival to the first catalog check, excluding help commands.'
        : study === 'consistency'
        ? 'Time starts when the ticket arrives. Select a takeaway, then compare the five trials in that group.'
        : study === 'division-of-labor'
        ? 'Time starts with the run. Drag to pan or select an event to inspect it.'
        : presentation.timeNote || 'Select a takeaway to see its trace, then select an event to inspect it. Time starts when the ticket arrived.';
      let ids = current?.evidence[run] || [];
      let expanded = !!current;
      const left = make('div','analysis-events takeaway-list');
      const right = make('div','analysis-events takeaway-evidence');
      const inspector = make('div','analysis-copy trace-inspector');
      inspector.id = 'trace-event-detail';
      const count = make('span','linked-count');
      const heading = make('h4','','Events');
      heading.append(count);
      left.append(make('h4','','Takeaways'));
      right.append(heading);
      async function switchRun(id,focus,takeaway=current) {
        selectedTakeaway = takeaway;
        picker.value = id;
        syncTrial();
        await load();
        if (picker.value === id) info.querySelector(focus)?.focus({preventScroll:true});
      }
      const choices = (caseComparison ? [] : takeaways).map((takeaway,index) => {
        const runs = Object.keys(takeaway.evidence);
        const row = button('takeaway-row',null,() => {
          const peer = grouped && runs.find(id=>groupOf(id)===groupOf(run));
          if (!runs.includes(run)) return switchRun(peer || takeaway.preferredRun || runs[0],'.takeaway-row[aria-expanded=true]',takeaway);
          expanded = current !== takeaway || !expanded || viewport.manual || !!selected;
          const changed = current !== takeaway;
          selectedTakeaway = current = takeaway;
          ids = current.evidence[run];
          if (changed) updateComparison();
          choose(null);
        });
        const detail = make('span','takeaway-detail',takeaway.detail);
        row.append(make('span','takeaway-version',String(index+1).padStart(2,'0')+' · '+takeaway.label),
          make('strong','',takeaway.title),detail);
        row.setAttribute('aria-controls','timeline event-info');
        left.append(row);
        return {row,detail,takeaway};
      });
      const comparison = make('div','takeaway-comparison');
      if (!caseComparison) right.append(comparison);
      function updateComparison() {
        if (caseComparison) return caseComparison.focusTopic(current);
        comparison.replaceChildren();
        if (!current) {
          comparison.append(make('p','trace-baseline',presentation.summary[0]));
        } else if (Object.keys(current.evidence).length > 1) {
          const switches = make('div','takeaway-runs');
          const tokens = current.metric === 'fullTokens';
          if (current.trials) {
            switches.classList.add('trial-switches');
            comparison.append(make('div','trial-caption',tokens ? 'Full-run tokens' : 'Time to close'));
          }
          const options = Object.keys(current.evidence);
          const peers = options.filter(id=>groupOf(id)===groupOf(run));
          // Compare conditions within a round, or rounds for one condition.
          const tabs = grouped && peers.length>1 ? peers : options;
          for (const id of tabs) {
            const trial = current.trials?.[id];
            const tabLabel = grouped ? (peers.length > 1 ? runLabels.get(id).split(' · ')[1] : groupOf(id)) : runLabels.get(id);
            const tab = button('takeaway-run',trial ? 'Trial '+trial.number : tabLabel,() => {
              if (run !== id) return switchRun(id,'.takeaway-run[aria-pressed=true]');
              expanded = true;
              choose(null);
            });
            if (trial) {
              const value = tokens ? Math.round(trial.fullTokens/1000)+'k' : trial.closeSeconds.toFixed(1)+' s';
              tab.append(make('strong','trial-value',value));
              tab.setAttribute('aria-label',runLabels.get(id)+' · '+value+(tokens ? ' tokens' : ''));
            }
            tab.setAttribute('aria-pressed',String(run === id));
            tab.setAttribute('aria-controls','timeline event-info');
            switches.append(tab);
          }
          comparison.append(switches);
          if (current.trials) {
            const trial = current.trials[run];
            const detail = tokens
              ? trial.fullTokens.toLocaleString('en-US')+' tokens · '+trial.afterCloseTokens.toLocaleString('en-US')+' after close'
              : trial.retries+' retries'+(presentation.pollLoop ? ' · '+presentation.pollLoop.count+' status checks' : '');
            comparison.append(make('p','trial-summary','Closed in '+trial.closeSeconds.toFixed(2)+' s · '+detail));
          }
        }
      }
      updateComparison();
      const list = make('div','trace-events-list');
      right.append(list);
      const rows = records.map(item => {
        const row = evidence(item,title(item),() => choose(selected === item ? null : item));
        row.dataset.eventId = item.e.event_id;
        row.setAttribute('aria-controls','timeline trace-event-detail');
        list.append(row);
        return row;
      });
      if (caseComparison) info.replaceChildren(right);
      else info.replaceChildren(left,right);
      resetSelection = () => {
        expanded = false;
        if (caseComparison) {
          current = selectedTakeaway = null;
          ids = [];
          caseComparison.focusTopic(null);
        }
        choose(null);
      };
      timeline.onclick = event => {
        if (!event.target.closest('button,.trace-navigator')) resetSelection();
      };
      if (caseComparison) refreshExplorer = () => choose(selected);
      return item => {
        const id = item?.e.event_id;
        choices.forEach(({row,detail,takeaway}) => {
          const active = expanded && takeaway === current;
          row.setAttribute('aria-expanded',String(active));
          row.classList.toggle('related-takeaway',!active && !!takeaway.evidence[run]?.includes(id));
          detail.hidden = !active;
        });
        records.forEach((record,index) => {
          const linked = expanded && ids.includes(record.e.event_id);
          marks.get(record)?.classList.toggle('takeaway-linked',linked);
          rows[index].classList.toggle('takeaway-linked',linked);
          rows[index].setAttribute('aria-expanded',String(item === record));
          if (item === record) rows[index].setAttribute('aria-current','true');
          else rows[index].removeAttribute('aria-current');
        });
        count.textContent = expanded ? ids.length + ' of ' + records.length + ' linked' : '';
        inspector.replaceChildren();
        inspector.hidden = !item;
        if (item) {
          inspector.append(make('p','',explain(item)));
          const row = rows[records.indexOf(item)];
          if (row) row.after(inspector);
          else {
            const next = records.findIndex(record => record.start >= item.start);
            if (next < 0) list.append(inspector);
            else rows[next].before(inspector);
          }
        } else {
          list.append(inspector);
        }
        const focus = current?.comparison;
        const anchor = !item && expanded && focus?.run===run && byId.get(focus.focus);
        const target = item || anchor || (expanded && records.find(record => ids.includes(record.e.event_id)));
        const row = rows[records.indexOf(target)] || (item && inspector);
        list.style.height = '';
        list.style.paddingBottom = '';
        if (row && !item) {
          // A short run can end just below the first linked event. Allow the
          // list to scroll that row to the top without moving the whole page.
          const height = list.clientHeight;
          const extra = row.offsetTop + height - list.scrollHeight;
          if (extra > 0) {
            list.style.height = height+'px';
            list.style.paddingBottom = extra+'px';
          }
        }
        list.scrollTop = row ? Math.max(0,row.offsetTop-(item ? list.clientHeight*.25 : 0)) : 0;
        viewport.focus(item,expanded ? ids : [],anchor || null);
      };
    }
    function choose(i, restoreFocus=false) {
      const before = selected;
      selected = i;
      for (const [item,node] of marks) {
        node.setAttribute('aria-pressed',String(i===item));
        node.classList.toggle('related',!!i && parent(i)===item);
      }
      if (updateTakeaways) {
        updateTakeaways(i);
        return;
      }
      viewport?.focus(i,[]);
      const left = make('div','analysis-copy'), right = make('div','analysis-events');
      if (i) detail(i,left,right);
      else overview(left,right);
      info.replaceChildren(left,right);
      showPaths();
      if (restoreFocus) marks.get(i || before)?.focus({preventScroll:true});
      if (i && info.getBoundingClientRect().top > innerHeight - 105) {
        info.scrollIntoView({block:'nearest'});
      }
    }
    resetSelection = () => choose(null,true);
    const viewport = study ? timeNavigator() : null;
    const updateTakeaways = takeaways && takeawayPanel();
    drawLinks = viewport ? viewport.paint : showPaths;
    choose(null);
  }

  load();
})();
