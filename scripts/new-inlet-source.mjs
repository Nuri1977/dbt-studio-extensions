// Starts a config-only Inlet source: inlet/source-<name>/ with its manifest,
// the main.js that registers connector.json, a connector.json with one
// example stream, a README, a CHANGELOG and a test, and its registry entry.
// See inlet/core/CONNECTORS.md for the format.
//
//   npm run new:inlet-source -- <name> "<Display name>"
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const [name, displayArg] = process.argv.slice(2);
if (!name || !/^[a-z][a-z0-9-]*$/.test(name)) {
  console.error('Usage: npm run new:inlet-source -- <name> "<Display name>"   (name: lowercase letters, digits and dashes, like acme-crm)');
  process.exit(1);
}
const displayName = displayArg || name.split('-').map((w) => w[0].toUpperCase() + w.slice(1)).join(' ');
const folder = path.join(root, 'inlet', `source-${name}`);
if (fs.existsSync(folder)) {
  console.error(`inlet/source-${name} already exists`);
  process.exit(1);
}
const id = `rosetta-studio.inlet-source-${name}`;
const badge = displayName.replace(/[^A-Za-z0-9 ]/g, '').split(/\s+/).map((w) => w[0]).join('').slice(0, 2).toUpperCase() || name.slice(0, 2).toUpperCase();

const write = (relative, text) => {
  const file = path.join(folder, relative);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
};

write('package.json', `${JSON.stringify({
  name: `inlet-source-${name}`,
  publisher: 'rosetta-studio',
  displayName: `Inlet source: ${displayName}`,
  description: `Reads ${displayName} data into Rosetta Inlet.`,
  category: 'ingestion',
  version: '0.1.0',
  engines: { rosettaStudio: '>=2.0.0' },
  main: 'main.js',
  extensionDependencies: ['rosetta-studio.inlet'],
  requiresRestart: false,
  license: 'MIT',
  scripts: { test: 'node --test tests/*.test.js' },
}, null, 2)}\n`);

write('main.js', `'use strict';
// Main half of the ${displayName} source for Rosetta Inlet. The connector is
// a config file (connector.json) that the Inlet core's connector engine runs;
// the core (rosetta-studio.inlet) 0.2.0 or later must be installed and switched
// on first.

exports.activate = (api) => {
  const inlet = api.extensions.getExports('rosetta-studio.inlet');
  if (!inlet || typeof inlet.registerConfigSource !== 'function') {
    throw new Error('Rosetta Inlet (rosetta-studio.inlet) 0.2.0 or later is not running. Install or update it and switch it on, then switch this extension on again.');
  }
  api.subscriptions.push(inlet.registerConfigSource(require('./connector.json'), { baseDir: __dirname }));
};

exports.deactivate = () => {};
`);

write('connector.json', `${JSON.stringify({
  inlet: 1,
  type: `source-${name}`,
  displayName,
  description: `Reads data from ${displayName}.`,
  icon: { badge, color: '#475569' },
  documentationUrl: `https://github.com/Nuri1977/rosetta-studio-extensions/tree/main/inlet/source-${name}`,
  spec: {
    type: 'object',
    title: displayName,
    required: ['api_key'],
    properties: {
      api_key: { type: 'string', title: 'API key', description: `Where to find it in ${displayName}.`, secret: true, order: 0 },
      start_date: { type: 'string', title: 'Start date', description: 'Records changed on or after this day (YYYY-MM-DD). Empty for all history.', format: 'date', pattern: '^(\\d{4}-\\d{2}-\\d{2})?$', order: 1 },
    },
  },
  requester: {
    base: 'https://api.example.com/v1',
    auth: { type: 'bearer', token: '{{ config.api_key }}' },
  },
  check: { request: { path: '/me' }, success: `${displayName} answered.` },
  defaults: {
    records: 'data',
    primaryKey: 'id',
    paginate: { type: 'token', token: '{{ response.next_cursor }}' },
    request: { query: { limit: 100, cursor: '{{ page.token }}' } },
  },
  streams: [
    {
      name: 'items',
      request: { path: '/items', query: { updated_since: '{{ start | iso }}' } },
      incremental: { cursor: 'updated_at', start: '{{ config.start_date }}' },
      columns: { id: 'string', name: 'string', created_at: 'timestamp', updated_at: 'timestamp' },
    },
  ],
}, null, 2)}\n`);

write('README.md', `# Inlet source: ${displayName}

The **${displayName}** source for [Rosetta Inlet](../core), written as a config ([connector.json](connector.json)) that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)).

## Install

1. Install and switch on **Rosetta Inlet** (\`rosetta-studio.inlet\`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick \`${id}-<version>.zip\` from this repository's \`dist/\` folder, and switch it on.
3. In the Inlet screen, **New connection → ${displayName}**.

## Signing in

## Streams

| Stream | Cursor | Notes |
|---|---|---|

## Tests

\`node --test\` in this folder.
`);

write('CHANGELOG.md', `# Changelog

## 0.1.0

- First version.
`);

write('tests/connector.test.js', `'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { fakeApi } = require('../../core/tests/support/studio');
const { validateDefinition } = require('../../core/lib/declarative');
const core = require('../../core/main');
const connector = require('../main');
const definition = require('../connector.json');

test('the connector config has no problems', () => {
  assert.deepEqual(validateDefinition(definition), []);
});

test('the core lists the connector and its streams', async () => {
  const coreApi = fakeApi();
  const inlet = core.activate(coreApi);
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', inlet);
  connector.activate(api);
  assert.ok(inlet.listConnectors().some((c) => c.type === definition.type));
  const catalog = await coreApi.invoke('inlet:discover', definition.type, { api_key: 'x' });
  assert.deepEqual(catalog.streams.map((s) => s.name), definition.streams.map((s) => s.name));
  api.dispose();
  coreApi.dispose();
});
`);

// The registry entry, after the other Inlet extensions.
const registryFile = path.join(root, 'registry.json');
const registry = JSON.parse(fs.readFileSync(registryFile, 'utf8'));
const list = Array.isArray(registry) ? registry : registry.extensions;
const entry = {
  id,
  name: `inlet-source-${name}`,
  displayName: `Inlet source: ${displayName}`,
  description: `Reads ${displayName} data into Rosetta Inlet.`,
  version: '0.1.0',
  tier: 'official',
  category: 'ingestion',
  path: `inlet/source-${name}`,
  download: `dist/${id}-0.1.0.zip`,
  studio: '>=2.0.0',
  author: 'Rosetta Studio core team',
  repository: 'https://github.com/Nuri1977/rosetta-studio-extensions',
};
let at = list.length;
list.forEach((e, i) => { if (e.category === 'ingestion') at = i + 1; });
list.splice(at, 0, entry);
fs.writeFileSync(registryFile, `${JSON.stringify(registry, null, 2)}\n`);

console.log(`Made inlet/source-${name}. Next: fill in connector.json from ${displayName}'s API reference, then
  node --test            in inlet/source-${name}
  npm run pack -- inlet/source-${name}`);
