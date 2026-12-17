// Rebuild from a sibling Scenarios checkout with Node 22.12+ and marked 17.
// node builder/build-openlibrary-reports.cjs [path/to/Scenarios] [study IDs...]
// To leave the other reports (including site-specific edits) and presets intact:
// node builder/build-openlibrary-reports.cjs ../Scenarios handoff catalog-retries uncertainty
// Serve the generated reports, chart assets and Quick Start presets together.
const { copyFileSync, mkdirSync, readFileSync, writeFileSync } = require('node:fs');
const { resolve } = require('node:path');
const { marked } = require('marked');

const root = process.argv[2] || resolve(__dirname, '../../Scenarios');
const cases = {
  'team-size': 'case_1_team_size',
  'division-of-labor': 'case_2_division_of_labor',
  'consistency': 'case_3_repeatability', // Keep the original Explore URL.
  'handoff': 'case_4_handoff',
  'service-recovery': 'case_5_recovery',
  'catalog-retries': 'case_6_duplicate_tickets',
  'uncertainty': 'case_7_evidence_checks',
};

// The interactive Takeaways replace the narrative results in the web edition.
const interactiveReports = {
  handoff: {
    question: 'How should we check a handoff?',
    conclusion: '**Check the handoff against the request log.** A dry run and a rejected write can leave the same final record. The log shows what the agent actually tried.',
  },
  'catalog-retries': {
    question: 'What should businesses measure?',
    conclusion: '**One edit hid the cost of two investigations.** Count tokens across all tickets for the same issue. Linking duplicates early and assigning one investigator and one reviewer could cut repeated work. The 3.56× total includes verification and replies, so actual savings need a separate test.',
  },
  uncertainty: {
    question: 'How much autonomy should businesses give agents?',
    conclusion: '**Which actions must the workflow control?** The same evidence arrived in the same order, yet the editor didn’t always wait. Let the agent propose a date. When verification is required, the workflow must block submission until checks pass and conflicts are resolved.',
  },
  'consistency': {
    results: 'How much did time and token use vary?',
    question: 'What should we track beyond the success rate?',
    heading: 'How can we make delivery more predictable?',
    conclusion: '**All ten merges were correct, yet completion time and cost varied.** Set a limit on retries and tell agents when to wait for a recovery notice. Specify who needs to review a change and when to notify the wider team.',
  },
  'team-size': {
    results: 'What changed across all six tickets?',
    question: 'How should we size the team?',
    conclusion: '**The right team size depends on how many tickets can be handled at once.** Adding agents shortened the queue. When few tickets overlapped, extra agents repeated checks and competed for the same work. Adjust team size as the arrival rate and the number of tickets that can run in parallel change.',
  },
  'service-recovery': {
    results: 'How did the team respond to each problem?',
    question: 'Which decisions can agents make on their own?',
    conclusion: '**Match agent autonomy to decision authority.** Let agents resume approved work when recovery steps are clear. When records conflict or evidence is missing, define the decision rule and when a human must step in.',
  },
  'division-of-labor': {
    // The replay and four comparisons already show the design and results.
    details: [
      '**Channel access** — Each generalist could see all six channels. Specialists could see one to five, depending on their role.',
      '**Work limits** — Each agent could claim one ticket per turn. Both teams needed approval to take on extra work.',
      '**Measurement** — Team time and token counts stop when the last ticket closes, even if the run continues.',
    ],
    question: 'Which steps need independent review?',
    heading: 'How should teams balance clear roles and flexible assignments?',
    conclusion: '**Define responsibilities clearly and keep scheduling flexible.** Specialization reduced competing claims, but rigid assignments blocked work and added handoff and review costs. Let any available agent with the right permissions do the work. Reserve independent review for key business decisions.',
  },
};

// Only these studies have charts and per-run CSVs prepared for the static site.
const charts = {
  handoff: 'Compare completion times in all three pairs',
  'catalog-retries': 'Compare token use across nine runs',
  'uncertainty': 'Compare the three checks in Group B'
};

// Allow only these local figures in the introduction. Keep repository
// links, arbitrary images and executable HTML out of the public page.
const workflows = { 'catalog-retries': ['group-b.svg', 'proposed.svg'] };

function render(markdown, id) {
  return marked.parse(markdown, {
    async: false,
    walkTokens(token) {
      if (token.type === 'image' && workflows[id]?.includes(token.href)) {
        token.href = 'assets/openlibrary/' + id + '/' + token.href;
        return;
      }
      if (['html', 'link', 'image'].includes(token.type)) {
        throw new Error('Unexpected markup in report body: ' + token.raw);
      }
    },
  }).trim();
}

function report(id, folder) {
  const path = resolve(root, 'openlibrary_sampled/reports', folder, 'README.md');
  const source = readFileSync(path, 'utf8').replace(/\r\n/g, '\n').trim();
  const [intro, ...sections] = source.split(/^## /m);
  const [breadcrumb, heading, ...paragraphs] = intro.trim().split(/\n\n+/);
  if (!breadcrumb.startsWith('[Open Library]') || !heading.startsWith('# ') || !sections.length) {
    throw new Error('Unexpected report structure in ' + path);
  }
  const title = {
    'service-recovery': 'Can agents safely resume work after a service outage?',
    'division-of-labor': 'Should I use generalists or specialists?',
  }[id] || heading.slice(2);
  const label = breadcrumb.replace(/^\[Open Library\]\([^)]+\)/, 'Open Library');
  // Show the two real-world examples before the animated experiment.
  const examples = id === 'catalog-retries' ? paragraphs.splice(0, 2) : [];
  const interactive = interactiveReports[id];
  const introHtml = render((interactive?.details || paragraphs).join('\n\n'), id);
  const body = [workflows[id] ? `<div class="case-workflows">\n${introHtml}\n</div>` : introHtml];
  if (examples.length) body.unshift(`<div class="case-report case-workflows case-examples">\n${render(examples.join('\n\n'))}\n</div>`);
  for (const section of sections) {
    const [question, ...content] = section.trim().split('\n');
    const afterTrace = question === interactive?.question;
    if (question === interactive?.results || (interactive?.details && !afterTrace)) continue;
    const start = afterTrace ? '<section class="case-report case-conclusion">' : '<section>';
    const heading = afterTrace && interactive.heading || question;
    const markdown = afterTrace ? interactive.conclusion : content.join('\n');
    const html = render(id === 'service-recovery' ? markdown.replace(/^\| V\d+ · /gm, '| ') : markdown);
    let chart = '';
    if (section === sections[0] && charts[id]) {
      const dir = resolve(__dirname, '../assets/openlibrary', id);
      mkdirSync(dir, {recursive: true});
      for (const file of ['figure.svg', 'runs.csv', ...(workflows[id] || [])]) {
        copyFileSync(resolve(root, 'openlibrary_sampled/reports', folder, file), resolve(dir, file));
      }
      const url = 'assets/openlibrary/' + id;
      chart = `
<details class="case-measurements">
<summary>${charts[id]}</summary>
<a href="${url}/figure.svg" target="_blank" rel="noopener"><img src="${url}/figure.svg" alt="${charts[id]} (full size)" loading="lazy"></a>
<a href="${url}/runs.csv" download="${id}-runs.csv">Download run data (CSV)</a>
</details>`;
    }
    body.push(`${start}\n${render('## ' + heading)}\n<div>\n${html}${chart}\n</div>\n</section>`);
  }
  // Keep generated HTML readable in diffs without interpolating report text.
  const html = body.join('\n').replace(/(\\|`|\$\{)/g, '\\$1');
  return `  '${id}': {
    scenario: 'Open Library',
    label: ${JSON.stringify(label)},
    title: ${JSON.stringify(title)},
    report: \`
${html}
\`
  }`;
}

const output = resolve(__dirname, 'openlibrary-reports.js');
const requested = process.argv.slice(3);
for (const id of requested) {
  if (!Object.hasOwn(cases, id)) throw new Error('Unknown study: ' + id);
}
const selected = new Set(requested.length ? requested : Object.keys(cases));
const retained = new Map();
if (requested.length) {
  // Keep unselected report blocks verbatim. Do not evaluate the generated JS.
  const existing = readFileSync(output, 'utf8');
  for (const match of existing.matchAll(/^  '([a-z-]+)': \{\n[\s\S]*?^  \}(?=,?$)/gm)) {
    retained.set(match[1], match[0]);
  }
}
const reports = Object.entries(cases).map(([id, folder]) => {
  if (selected.has(id)) return report(id, folder);
  if (!retained.has(id)) throw new Error('Missing report. Include this study in the build: ' + id);
  return retained.get(id);
});
require('./build-case-templates.cjs')(root, cases, selected);
writeFileSync(output,
  '// Generated by build-openlibrary-reports.cjs from Scenarios.\n' +
  'const openLibraryReports = {\n' + reports.join(',\n') + '\n};\n');
