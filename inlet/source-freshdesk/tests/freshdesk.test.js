'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { fakeApi } = require('../../core/tests/support/studio');
const core = require('../../core/main');
const { validateDefinition, loadConfigSource } = require('../../core/lib/declarative');
const expr = require('../../core/lib/expr');
const connector = require('../main');
const definition = require('../connector.json');

const source = () => loadConfigSource(path.join(__dirname, '..', 'connector.json'));
const config = { domain: 'rosetta', api_key: 'k' };

test('the connector config has no problems', () => {
  assert.deepEqual(validateDefinition(definition), []);
});

test('the domain is read from a name, a domain or a link', async () => {
  const d = (v) => expr.render(definition.vars.domain, { config: { domain: v } });
  assert.equal(d('rosetta'), 'rosetta');
  assert.equal(d('https://Rosetta.freshdesk.com/a/tickets/1'), 'rosetta');
  assert.equal(d('help.example.com'), null);
  const status = await source().check({ ...config, domain: 'help.example.com' });
  assert.equal(status.connectionStatus.status, 'FAILED');
  assert.match(status.connectionStatus.message, /first part of your Freshdesk address/);
});

test('rows: times as ISO, an agent takes its name from its contact', async () => {
  const streams = await source().streams(config);
  const agents = streams.find((s) => s.name === 'agents');
  const row = agents.toRow({ id: 1, contact: { name: 'Ana', email: 'ana@example.com' }, created_at: '2025-01-01T00:00:00Z' }, {});
  assert.deepEqual([row.name, row.email, row.created_at], ['Ana', 'ana@example.com', '2025-01-01T00:00:00.000Z']);
});

test('spec: the key is a secret', () => {
  assert.equal(definition.spec.properties.api_key.secret, true);
});

test('the connector registers with the core and lists its streams', async () => {
  const coreApi = fakeApi();
  const inlet = core.activate(coreApi);
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', inlet);
  connector.activate(api);
  const catalog = await coreApi.invoke('inlet:discover', 'source-freshdesk', config);
  assert.deepEqual(catalog.streams.filter((s) => s.sourceDefinedCursor).map((s) => s.name), ['tickets', 'contacts', 'satisfaction_ratings']);
  api.dispose();
  coreApi.dispose();
});

test('without core 0.2.0 the connector says what to install', () => {
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', { apiVersion: 1, registerSource() {} });
  assert.throws(() => connector.activate(api), /0\.2\.0 or later/);
});
