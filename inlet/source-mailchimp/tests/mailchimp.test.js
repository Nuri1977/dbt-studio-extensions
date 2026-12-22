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

test('the connector config has no problems', () => {
  assert.deepEqual(validateDefinition(definition), []);
});

test('the data center comes from the end of the key', async () => {
  const dc = (v) => expr.render(definition.vars.dc, { config: { api_key: v } });
  assert.equal(dc('abc-us21'), 'us21');
  assert.equal(dc(' abc-us7 '), 'us7');
  assert.equal(dc('abc'), null);
  const status = await source().check({ api_key: 'no-data-center' });
  assert.equal(status.connectionStatus.status, 'FAILED');
  assert.match(status.connectionStatus.message, /ends with its data center/);
});

test('rows: a member keeps its audience and its tag names', async () => {
  const members = (await source().streams({ api_key: 'k-us1' })).find((s) => s.name === 'list_members');
  const row = members.toRow({ id: 'h', email_address: 'a@example.com', tags: [{ id: 1, name: 'VIP' }], last_changed: '2025-01-01T10:00:00+00:00' }, { slice: { parent: { id: 'l1' } } });
  assert.deepEqual([row.list_id, row.tags, row.last_changed], ['l1', ['VIP'], '2025-01-01T10:00:00.000Z']);
  assert.deepEqual(members.primaryKey, ['list_id', 'id']);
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
  const catalog = await coreApi.invoke('inlet:discover', 'source-mailchimp', { api_key: 'k-us1' });
  assert.deepEqual(catalog.streams.filter((s) => s.sourceDefinedCursor).map((s) => s.name), ['list_members', 'campaigns', 'reports']);
  api.dispose();
  coreApi.dispose();
});

test('without core 0.2.0 the connector says what to install', () => {
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', { apiVersion: 1, registerSource() {} });
  assert.throws(() => connector.activate(api), /0\.2\.0 or later/);
});
