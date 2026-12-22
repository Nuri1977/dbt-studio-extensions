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

test('the profile filter starts a second before where the read starts', () => {
  const f = definition.streams.find((s) => s.name === 'profiles').request.query.filter;
  assert.equal(expr.render(f, { start: '2025-03-01T10:00:00.000Z' }), 'greater-than(updated,2025-03-01T09:59:59Z)');
  assert.equal(expr.render(f, { start: null }), null);
});

test('rows: attributes and relationships are flattened', async () => {
  const source = loadConfigSource(path.join(__dirname, '..', 'connector.json'));
  const events = (await source.streams({ api_key: 'pk_x' })).find((s) => s.name === 'events');
  const row = events.toRow({ id: 'e1', attributes: { datetime: '2025-01-01T10:00:00+00:00', event_properties: { value: 3 } }, relationships: { metric: { data: { id: 'M1' } }, profile: { data: { id: 'P1' } } } }, {});
  assert.deepEqual(row, { id: 'e1', metric_id: 'M1', profile_id: 'P1', uuid: null, event_properties: { value: 3 }, datetime: '2025-01-01T10:00:00.000Z' });
});

test('spec: the key is a secret; the revision is pinned', () => {
  assert.equal(definition.spec.properties.api_key.secret, true);
  assert.equal(definition.spec.properties.revision.default, '2026-10-15');
});

test('the connector registers with the core and lists its streams', async () => {
  const coreApi = fakeApi();
  const inlet = core.activate(coreApi);
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', inlet);
  connector.activate(api);
  const catalog = await coreApi.invoke('inlet:discover', 'source-klaviyo', { api_key: 'pk_x' });
  assert.deepEqual(catalog.streams.filter((s) => s.sourceDefinedCursor).map((s) => s.name), ['profiles', 'events']);
  api.dispose();
  coreApi.dispose();
});

test('without core 0.2.0 the connector says what to install', () => {
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', { apiVersion: 1, registerSource() {} });
  assert.throws(() => connector.activate(api), /0\.2\.0 or later/);
});
