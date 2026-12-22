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

test('the connector config has no problems', () => {
  assert.deepEqual(validateDefinition(definition), []);
});

test('the bases setting is a list of IDs, or nothing for every base', () => {
  const ids = (v) => expr.render(definition.vars.base_ids, { config: { base_ids: v } });
  assert.deepEqual(ids('appA, appB ,'), ['appA', 'appB']);
  assert.ok(!expr.truthy(ids(undefined)));
});

test('rows: a record keeps its fields as JSON with its base and table', async () => {
  const source = loadConfigSource(path.join(__dirname, '..', 'connector.json'));
  const records = (await source.streams({ access_token: 't' })).find((s) => s.name === 'records');
  const row = records.toRow({ id: 'rec1', createdTime: '2025-01-01T00:00:00.000Z', fields: { Name: 'x', Tags: ['a'] } }, { slice: { parent: { id: 'tbl1', base_id: 'app1', name: 'Deals' } } });
  assert.deepEqual(row, { id: 'rec1', base_id: 'app1', table_id: 'tbl1', table_name: 'Deals', created_time: '2025-01-01T00:00:00.000Z', fields: { Name: 'x', Tags: ['a'] } });
});

test('spec: the token is a secret', () => {
  assert.equal(definition.spec.properties.access_token.secret, true);
});

test('the connector registers with the core and lists its streams', async () => {
  const coreApi = fakeApi();
  const inlet = core.activate(coreApi);
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', inlet);
  connector.activate(api);
  const catalog = await coreApi.invoke('inlet:discover', 'source-airtable', { access_token: 't' });
  assert.deepEqual(catalog.streams.map((s) => s.name), ['bases', 'tables', 'records']);
  assert.ok(catalog.streams.every((s) => !s.sourceDefinedCursor));
  api.dispose();
  coreApi.dispose();
});

test('without core 0.2.0 the connector says what to install', () => {
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', { apiVersion: 1, registerSource() {} });
  assert.throws(() => connector.activate(api), /0\.2\.0 or later/);
});
