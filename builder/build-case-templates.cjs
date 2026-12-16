// Generate static Quick Start presets from the same Scenarios checkout as the reports.
const {mkdirSync, readFileSync, readdirSync, writeFileSync} = require('node:fs');
const {relative, resolve} = require('node:path');
const {zipBytes} = require('./model.mjs');
const {studies} = require('./openlibrary-templates.mjs');

module.exports = function buildTemplates(root, folders, selected) {
  const source = resolve(root, 'openlibrary_sampled');
  const output = resolve(__dirname, 'presets/openlibrary-cases');
  mkdirSync(output, {recursive: true});
  for (const [id, study] of Object.entries(studies)) {
    if (selected && !selected.has(id)) continue;
    for (const [name] of study.templates) {
      const dir = resolve(source, 'cases', name);
      const files = readdirSync(dir, {recursive: true, withFileTypes: true})
        .filter(entry => entry.isFile())
        .map(entry => relative(dir, resolve(entry.parentPath, entry.name)).replaceAll('\\', '/'))
        .filter(path => /^(scenario\.json|world\/(handler\.py|\w+\.sqlite)|(events|world\/private|world\/public|public|sources|channels)\/[\w./-]+\.(md|jsonl))$/.test(path))
        .sort();
      const entries = files.map(path => [path, readFileSync(resolve(dir, path))]);
      const manifest = JSON.parse(readFileSync(resolve(dir, 'scenario.json'), 'utf8'));
      if (!files.includes(manifest.config.world.handler)) throw new Error('Missing handler in ' + name);
      if (manifest.schema_version === '2.0') {
        const path = resolve(source, 'reports', folders[id], 'config/conditions.json');
        const {storage, databases, schedule, conditions} = JSON.parse(readFileSync(path, 'utf8'));
        const condition = conditions.find(item => item.condition.toLowerCase() === name.split('_')[1]);
        if (!condition || !databases.every(db => files.includes('world/' + db))) throw new Error('Incomplete template ' + name);
        const {manifest: sourceName, package_hash_prefix, ...settings} = condition;
        const active = {V3: 'LIT', V4: 'SuperLib'}[condition.condition];
        const controller = {storage, databases, schedule, ...settings, active};
        entries.push(['controller.json', Buffer.from(JSON.stringify(controller, null, 2) + '\n')]);
      } else if (!files.includes(manifest.config.world.database.db)) {
        throw new Error('Missing database in ' + name);
      }
      writeFileSync(resolve(output, name + '.zip'), zipBytes(entries));
    }
  }
};
