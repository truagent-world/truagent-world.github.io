import {unzipEntries} from './model.mjs';

export const studies = {
  'team-size': {
    title: 'Case 1 · Team size',
    templates: [
      ['c1_1generalist_1channel', 'One generalist'],
      ['c1_5generalists_1channel', 'Five generalists'],
    ],
  },
  'division-of-labor': {
    title: 'Case 2 · Division of labor',
    templates: [
      ['c2_5generalists_6channels', 'Five generalists'],
      ['c2_5specialists_6channels', 'Five specialists'],
    ],
  },
  consistency: {
    title: 'Case 3 · Repeatability',
    templates: [
      ['c3_v0_normal', 'Normal service'],
      ['c3_v1_archive_outage', 'Archive outage'],
    ],
  },
  handoff: {
    title: 'Case 4 · Agent handoff',
    templates: [
      ['c4_a_normal', 'A · Uninterrupted'],
      ['c4_b_handoff', 'B · Handoff'],
    ],
  },
  'service-recovery': {
    title: 'Case 5 · Recovery and safe stops',
    templates: [
      ['c5_v0_normal', 'Normal service'],
      ['c5_v1_archive_outage', 'Archive outage'],
      ['c5_v2_missing_evidence', 'Missing evidence'],
      ['c5_v3_lit_only', 'Limited authority'],
      ['c5_v4_incorrect_handoff', 'Incorrect handoff'],
    ],
  },
  'catalog-retries': {
    title: 'Case 6 · Duplicate tickets',
    templates: [
      ['c6_a_single', 'A · One ticket'],
      ['c6_b_in_progress', 'B · During work'],
      ['c6_c_after_close', 'C · After closure'],
    ],
  },
  uncertainty: {
    title: 'Case 7 · Evidence checks',
    templates: [
      ['c7_a_incomplete', 'A · Incomplete evidence'],
      ['c7_b_conflicting', 'B · Conflicting sources'],
    ],
  },
};

export async function loadTemplate(id, selected) {
  if (!Object.hasOwn(studies, id)) throw new Error('Unknown Open Library case.');
  const {title, templates} = studies[id];
  const entry = selected ? templates.find(([name]) => name === selected) : templates[id === 'team-size' ? 0 : 1];
  if (!entry) throw new Error('This template does not belong to the selected case.');
  const [name, label] = entry;
  const url = 'builder/presets/openlibrary-cases/' + name + '.zip';
  const response = await fetch(url);
  if (!response.ok) throw new Error('Unable to load ' + name + '.');
  const assets = unzipEntries(new Uint8Array(await response.arrayBuffer()));
  const json = path => JSON.parse(new TextDecoder().decode(assets.get(path)));
  const original = json('scenario.json');
  const controller = assets.has('controller.json') ? json('controller.json') : null;
  assets.delete('scenario.json');
  assets.delete('controller.json');

  // Present the package in the native Open Library gallery. Keep an untouched
  // manifest for the source preview. Tags normally hide entire tasks in Rules.
  const manifest = structuredClone(original);
  const config = manifest.config;
  const tags = new Map();
  const saveTags = (task, key) => {
    if (task.tags) {
      tags.set(key, task.tags);
      delete task.tags;
    }
  };
  config.tasks.forEach((task, i) => saveTags(task, 'initial-' + i));
  for (const event of config.events) {
    event.actions.forEach((a, i) => {
      if (a.type === 'task_create') saveTags(a, event.id + '-' + i);
    });
  }
  const databases = new Map();
  if (controller) {
    for (const channel of config.channels) channel.members = channel.groups;
    if (controller.active) {
      for (const agent of config.agents) agent.enabled = agent.name === controller.active;
    }
    // The historical controller owns the databases, including single-catalog studies.
    for (const db of controller.databases) {
      databases.set(db, assets.get('world/' + db));
      assets.delete('world/' + db);
    }
  }
  const bundle = {kind: 'scenario', scenario: 'openlibrary_sampled', manifest};
  return {id, title, templates, name, label, url, original, controller, bundle, assets, databases, tags};
}

// MasLab's controller owns these settings. Keep them separate from the
// editable single-database controls in the TruLab builder.
export function templateWorld({controller, databases, assets, original}, esc) {
  const field = (label, value) => value ? `<label class="field"><span>${label}</span>
    <textarea readonly rows="2">${esc(value)}</textarea></label>` : '';
  return `<section class="block template-settings"><h3>Databases</h3><p>${esc(controller.storage)}</p>
    ${Array.from(databases, ([name, bytes]) => `<div class="data-source">
      <div><strong>${esc(name)}</strong><span class="muted small">world/${esc(name)}</span></div>
      <span class="ready">${bytes.length / 1024} KiB</span></div>`).join('')}
    ${field('World Description', original.config.world.description)}
    </section>
    <section class="block template-settings"><h3>MasLab v2 controller · ${esc(controller.condition)}</h3>
    ${field('Initial State', controller.initial_state)}
    ${field('Ticket Delivery', controller.delivery)}
    ${field('Write Order', controller.write_order)}
    ${field('Active Role', controller.active)}
    ${field('Fault Operation', controller.fault_operation)}
    ${field('Error Code', controller.fault_code)}
    ${field('Failure Point', controller.fault_boundary)}
    ${field('Recovery Trigger', controller.recovery)}
    ${field('Trial Schedule', controller.schedule)}
    ${field('Completion Criteria', controller.expected)}</section>
    <section class="block template-settings"><h3>Template files</h3>
    ${Array.from(assets, ([path, bytes]) => `<details><summary>${esc(path)}</summary>
      <pre>${esc(new TextDecoder().decode(bytes))}</pre></details>`).join('')}</section>`;
}

export function extraTicket(controller, esc) {
  const ticket = controller?.second_ticket;
  if (!ticket) return '';
  return `<div class="space-row"><div><strong>Second ticket · ${esc(ticket.title)}</strong>
    <p>${esc(controller.delivery)}</p>
    <details><summary>Original instructions</summary><p>${esc(ticket.instruction)}</p></details>
  </div></div>`;
}

export function templateEvents(events, draft, esc) {
  return events.map(event => {
    const index = event.actions.findIndex(a => a.type === 'task_create');
    const task = draft.tasks.find(t => t.id === event.id + '-' + index);
    const sources = event.actions.filter(a => a.payload_src).map(a => a.payload_src);
    return `<div class="space-row"><div><strong>T + ${esc(event.trigger.seconds)}s · ${esc(task?.title || event.actions[index]?.title)}</strong>
      <p>${task ? '' : 'Not selected · '}${esc(sources.join(', '))}</p></div></div>`;
  }).join('');
}

export function templateReview(template, esc) {
  return `<section class="block"><h3>${esc(template.title)} · ${esc(template.label)}</h3>
    <p>${template.controller ? 'Replaying this historical setup requires the original MasLab v2 experiment controller.' :
      'This template includes the TruLab v3 scenario, data and world handler.'}</p>
    <p class="muted">Changes stay in this tab. The files below contain the original setup.</p>
    <div class="export-actions">
      <button type="button" data-action="preview">Preview original scenario.json</button>
      <a download href="${esc(template.url)}">Download original template (.zip)</a>
    </div></section>`;
}
