'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { fakeApi } = require('../../core/tests/support/studio');
const core = require('../../core/main');
const { validateDefinition, loadConfigSource } = require('../../core/lib/declarative');
const hooks = require('../hooks');
const connector = require('../main');
const definition = require('../connector.json');

test('the connector config has no problems', () => {
  assert.deepEqual(validateDefinition(definition, { hooks }), []);
});

test('rows: an issue takes its state, team, labels and dates', async () => {
  const source = loadConfigSource(path.join(__dirname, '..', 'connector.json'));
  const issues = (await source.streams({ api_key: 'k' })).find((s) => s.name === 'issues');
  const row = issues.toRow({ id: 'i1', identifier: 'ENG-1', state: { name: 'Todo', type: 'unstarted' }, team: { id: 't1' }, labels: { nodes: [{ name: 'Bug' }] }, dueDate: '2025-02-01', updatedAt: '2025-01-01T00:00:00.000Z' }, {});
  assert.deepEqual([row.identifier, row.state, row.state_type, row.team_id, row.labels, row.due_date, row.updated_at], ['ENG-1', 'Todo', 'unstarted', 't1', ['Bug'], '2025-02-01', '2025-01-01T00:00:00.000Z']);
});

test('every query pages with first and after, and the incremental ones filter on updatedAt', () => {
  for (const s of definition.streams) {
    assert.match(s.request.json.query, /first: 100, after: \$after/, s.name);
    if (s.incremental) assert.match(s.request.json.query, /updatedAt: \{ gte: \$since \}/, s.name);
  }
});

test('linearData turns an errors list into an error', () => {
  assert.deepEqual(hooks.linearData({ data: { teams: { nodes: [] } } }), { teams: { nodes: [] } });
  assert.throws(() => hooks.linearData({ errors: [{ message: 'Forbidden', extensions: { code: 'FORBIDDEN' } }] }), (e) => /FORBIDDEN/.test(e.message) && e.failureType === 'config_error');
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
  const catalog = await coreApi.invoke('inlet:discover', 'source-linear', { api_key: 'k' });
  assert.deepEqual(catalog.streams.filter((s) => s.sourceDefinedCursor).map((s) => s.name), ['issues', 'comments']);
  api.dispose();
  coreApi.dispose();
});

test('without core 0.2.0 the connector says what to install', () => {
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', { apiVersion: 1, registerSource() {} });
  assert.throws(() => connector.activate(api), /0\.2\.0 or later/);
});
