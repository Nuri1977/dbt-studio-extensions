'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { fakeApi } = require('../../core/tests/support/studio');
const core = require('../../core/main');
const { validateDefinition, loadConfigSource } = require('../../core/lib/declarative');
const connector = require('../main');
const definition = require('../connector.json');

test('the connector config has no problems', () => {
  assert.deepEqual(validateDefinition(definition), []);
});

test('rows: Stripe seconds become timestamps, nested objects stay JSON, missing fields are null', async () => {
  const source = loadConfigSource(path.join(__dirname, '..', 'connector.json'));
  const charges = (await source.streams({ api_key: 'sk_test_x', window_days: 30 })).find((s) => s.name === 'charges');
  const row = charges.toRow({ id: 'ch_1', object: 'charge', created: 1735689600, amount: 1099, outcome: { type: 'authorized' }, extra: 'dropped' }, {});
  assert.equal(row.created, '2025-01-01T00:00:00.000Z');
  assert.deepEqual(row.outcome, { type: 'authorized' });
  assert.equal(row.customer, null);
  assert.equal('extra' in row, false);
  const schema = charges.getJsonSchema();
  assert.equal(schema.properties.created['x-inlet-type'], 'timestamp_with_timezone');
  assert.equal(schema.properties.outcome['x-inlet-type'], 'json');
  assert.deepEqual(schema.properties.amount.type, ['null', 'integer']);
  assert.deepEqual(schema.properties.id, { type: 'string' });
});

test('spec: the key is a secret; every object has a path', () => {
  assert.equal(definition.spec.properties.api_key.secret, true);
  for (const s of definition.streams) assert.match(s.request.path, /^\/v1\/[a-z_]+$/);
});

test('the connector registers with the core and lists its streams', async () => {
  const coreApi = fakeApi();
  const inlet = core.activate(coreApi);
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', inlet);
  connector.activate(api);
  const listed = inlet.listConnectors().find((s) => s.type === 'source-stripe');
  assert.ok(listed, 'listed');
  assert.match(listed.icon, /^data:image\/svg\+xml;base64,/);
  const catalog = await coreApi.invoke('inlet:discover', 'source-stripe', { api_key: 'sk_test_x' });
  assert.equal(catalog.streams.length, 12);
  assert.ok(catalog.streams.every((s) => s.sourceDefinedCursor && s.defaultCursorField[0] === 'created'));
  api.dispose();
  coreApi.dispose();
});

test('without core 0.2.0 the connector says what to install', () => {
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', { apiVersion: 1, registerSource() {} });
  assert.throws(() => connector.activate(api), /0\.2\.0 or later/);
});
