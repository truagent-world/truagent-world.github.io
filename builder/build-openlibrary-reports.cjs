// Rebuild from a sibling Scenarios checkout with Node 22.12+ and marked 17.
// node builder/build-openlibrary-reports.cjs [path/to/Scenarios]
// Only the generated JS is needed to view the site.
const { readFileSync, writeFileSync } = require('node:fs');
const { resolve } = require('node:path');
const { marked } = require('marked');

const root = process.argv[2] || resolve(__dirname, '../../Scenarios');
const cases = {
  'team-size': 'case_1_team_size',
  'division-of-labor': 'case_2_division_of_labor',
  'consistency': 'case_3_repeatability', // Keep the original Explore URL.
  'service-recovery': 'case_5_recovery',
};

// The interactive Takeaways replace the narrative results in the web edition.
const interactiveReports = {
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
    results: 'What changed when agents specialized?',
    question: 'Which steps need independent review?',
    heading: 'How should teams balance clear roles and flexible assignments?',
    conclusion: '**Define responsibilities clearly and keep scheduling flexible.** Specialization reduced competing claims, but rigid assignments blocked work and added handoff and review costs. Let any available agent with the right permissions do the work. Reserve independent review for key business decisions.',
  },
};

// Report bodies contain prose, lists and tables. Do not import repository
// links, images or executable HTML into the public page.
function render(markdown) {
  return marked.parse(markdown, {
    async: false,
    walkTokens(token) {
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
  // Use the same cutoff as the replay (17,807,099 vs 7,953,543 tokens).
  if (id === 'division-of-labor') {
    paragraphs[0] = paragraphs[0].replace('used 2.23 times as many tokens.', 'used 2.24 times as many tokens by the time all six tickets closed.');
  }
  const body = [render(paragraphs.join('\n\n'))];
  const interactive = interactiveReports[id];
  for (const section of sections) {
    const [question, ...content] = section.trim().split('\n');
    if (question === interactive?.results) continue;
    const afterTrace = question === interactive?.question;
    const start = afterTrace ? '<section class="case-report case-conclusion">' : '<section>';
    const heading = afterTrace && interactive.heading || question;
    const markdown = afterTrace ? interactive.conclusion : content.join('\n');
    const html = render(id === 'service-recovery' ? markdown.replace(/^\| V\d+ · /gm, '| ') : markdown);
    body.push(`${start}\n${render('## ' + heading)}\n<div>\n${html}\n</div>\n</section>`);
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

const reports = Object.entries(cases).map(([id, folder]) => report(id, folder));
require('./build-case-templates.cjs')(root, cases);
writeFileSync(resolve(__dirname, 'openlibrary-reports.js'),
  '// Generated by build-openlibrary-reports.cjs from Scenarios.\n' +
  'const openLibraryReports = {\n' + reports.join(',\n') + '\n};\n');
