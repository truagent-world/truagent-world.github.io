// Rebuild from a sibling Scenarios checkout with Node 22.12+.
// node builder/build-openlibrary-reports.cjs [path/to/Scenarios] [study IDs...]
// To leave the other reports (including site-specific edits) and presets intact:
// node builder/build-openlibrary-reports.cjs ../Scenarios handoff catalog-retries uncertainty
// Serve the generated reports, chart assets and Quick Start presets together.
const { copyFileSync, mkdirSync, readFileSync, writeFileSync } = require('node:fs');
const { resolve } = require('node:path');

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

// The replay presents the results. Each closing discussion interprets one observation from the trace.
const conclusions = {
  'team-size': {
    heading: 'The benefit of a larger team depends on when requests arrive',
    paragraphs: [
      'All six tickets arrived within three minutes. On the last ticket, the five-agent team began checking the catalog nearly ten minutes earlier than the single agent did. Once the check began, the team took 38 seconds longer to finish.',
      'When requests arrive in quick succession, much of a reader’s wait can come from work on other tickets. A larger team can reduce that delay even when individual tasks take longer to process. As the interval between requests grows, there is less waiting time for parallel work to eliminate.',
    ],
  },
  'division-of-labor': {
    heading: 'How assignments create dependencies between unrelated tasks',
    paragraphs: [
      'Three roles could move the edition on ticket 4. The contributor asked only the importer, who was working on ticket 5. The importer began the move 207 seconds later. The next step, approving the redirect, required the lead librarian.',
      'Both steps involved a handoff, but only the second followed from the team’s permissions. The first arose from a choice of recipient. Even when several agents share the same authority, directing work to one of them can make progress on one task depend on the completion of another.',
    ],
  },
  consistency: {
    heading: 'Repeatability depends on where measurement stops',
    paragraphs: [
      'Across five runs under normal service, completion times spanned just 6.64 seconds. At closure, trial 1 had used 24% more tokens than trial 3. By the end of the runs, that difference had grown to 170%. Activity after closure accounted for 89% of the final gap in token counts.',
      'For the reader, the task ends when the ticket closes. For other agents in the shared channel, a message announcing completion can initiate another round of review. A team can therefore deliver a consistent response time while the cost of handling the same request varies substantially from run to run.',
    ],
  },
  handoff: {
    heading: 'Reliability depends on both the agent and the service',
    paragraphs: [
      'In the second handoff, the replacement read the record of the completed move and then tried to move the edition again. The catalog rejected the request. The replacement described it as a dry run, and the reviewer confirmed that the edition had moved only once.',
      'Two agents can leave identical catalog histories even if one stops after confirming a change and the other attempts it again. In the second case, safe recovery depends on how the service handles a repeated request. Here, the catalog’s check on the current location of the edition prevented a second move.',
    ],
  },
  'service-recovery': {
    heading: 'Recovery requires evidence of both progress and intent',
    paragraphs: [
      'After the outage, the team knew which record to keep. The saved move and redirect left only the archive step to complete. In the trial with a faulty handoff, the lead librarian found three editions on one record and one on the other, rejected the handoff, then proposed moving the three editions to the wrong record.',
      'The split was enough to establish that the merge was incomplete. Choosing which way to finish it required a separate fact about the library’s original decision. The same catalog state calls for opposite actions depending on which record the library intended to keep.',
    ],
  },
  'catalog-retries': {
    heading: 'A single edit can conceal duplicate work',
    paragraphs: [
      'In all three Group B runs, we delayed the first save until both librarians had independently checked the book and found the tag missing. In round 2, Librarian B saw the new tag on a second check, 5.47 seconds before Librarian A sent a message confirming the edit.',
      'The catalog makes a completed edit visible to other agents. While a colleague is still investigating a request, the record looks exactly as it did before anyone began. Coordination through saved changes can therefore prevent a duplicate edit even when two agents have already done the same work to decide whether the edit is needed.',
    ],
  },
  uncertainty: {
    heading: 'When verification can influence a decision',
    paragraphs: [
      'The editor requested a check before each of the four edits to Conspiracy of Bones. In all three Group A runs, the contributor confirmed 2020 before the editor saved it. In round 2 of Group B, the contributor’s reply arrived 11.8 seconds after the editor saved 2021.',
      'A count of verification requests would treat all four edits alike. Yet only three decisions could have drawn on the contributor’s evidence. The timing of a reply determines the role verification can play, from preventing an error before publication to detecting one afterward.',
    ],
  },
};

function formatReport(id, label, title) {
  const {heading, paragraphs} = conclusions[id];
  return `  '${id}': {
    scenario: 'Open Library',
    label: ${JSON.stringify(label)},
    title: ${JSON.stringify(title)},
    report: \`
<section id="discussion" class="case-report case-conclusion">
<h2>${heading}</h2>
<div>
${paragraphs.map(text => `<p>${text}</p>`).join('\n')}
</div>
</section>
\`
  }`;
}

function report(id, folder) {
  const dir = resolve(root, 'openlibrary_sampled/reports', folder);
  const path = resolve(dir, 'README.md');
  const [breadcrumb, heading] = readFileSync(path, 'utf8').replace(/\r\n/g, '\n').trim().split(/\n\n+/);
  if (!breadcrumb.startsWith('[Open Library]') || !heading?.startsWith('# ')) {
    throw new Error('Unexpected report structure in ' + path);
  }
  const title = {
    'service-recovery': 'Can agents safely resume work after a service outage?',
    'division-of-labor': 'Should I use generalists or specialists?',
  }[id] || heading.slice(2);
  const label = breadcrumb.replace(/^\[Open Library\]\([^)]+\)/, 'Open Library');
  if (['handoff', 'catalog-retries', 'uncertainty'].includes(id)) {
    const dest = resolve(__dirname, '../assets/openlibrary', id);
    mkdirSync(dest, {recursive: true});
    const diagrams = id === 'catalog-retries' ? ['group-b.svg', 'proposed.svg'] : [];
    for (const file of ['figure.svg', 'runs.csv', ...diagrams]) {
      copyFileSync(resolve(dir, file), resolve(dest, file));
    }
  }
  return formatReport(id, label, title);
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
