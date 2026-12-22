'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { fakeApi } = require('../../core/tests/support/studio');
const core = require('../../core/main');
const { validateDefinition, loadConfigSource } = require('../../core/lib/declarative');
const expr = require('../../core/lib/expr');
const connector = require('../main');
const hooks = require('../hooks');
const definition = require('../connector.json');

test('the connector config has no problems', () => {
  assert.deepEqual(validateDefinition(definition, { hooks }), []);
});

test('the search body starts a second early and leaves out the cursor on the first page', () => {
  const first = hooks.searchBody(1735689600, null);
  assert.deepEqual(first, { query: { field: 'updated_at', operator: '>', value: 1735689599 }, sort: { field: 'updated_at', order: 'ascending' }, pagination: { per_page: 150 } });
  assert.equal(hooks.searchBody(null, 'abc').query.value, 0);
  assert.equal(hooks.searchBody(null, 'abc').pagination.starting_after, 'abc');
});

test('the region picks the API host', () => {
  const base = (region) => expr.render(definition.vars.base, { config: { region } });
  assert.equal(base('us'), 'https://api.intercom.io');
  assert.equal(base('eu'), 'https://api.eu.intercom.io');
  assert.equal(base('au'), 'https://api.au.intercom.io');
  assert.equal(base(undefined), 'https://api.intercom.io');
});

test('rows: seconds become timestamps, lists of ids stay JSON', async () => {
  const source = loadConfigSource(path.join(__dirname, '..', 'connector.json'));
  const contacts = (await source.streams({ access_token: 't' })).find((s) => s.name === 'contacts');
  const row = contacts.toRow({ id: 'c1', updated_at: 1735689600, tags: { data: [{ id: '700' }] }, companies: { data: [] } }, {});
  assert.deepEqual([row.updated_at, row.tags, row.companies, row.email], ['2025-01-01T00:00:00.000Z', ['700'], [], null]);
});

test('spec: the token is a secret; the region is one of three', () => {
  assert.equal(definition.spec.properties.access_token.secret, true);
  assert.deepEqual(definition.spec.properties.region.enum, ['us', 'eu', 'au']);
});

test('the connector registers with the core and lists its streams', async () => {
  const coreApi = fakeApi();
  const inlet = core.activate(coreApi);
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', inlet);
  connector.activate(api);
  const catalog = await coreApi.invoke('inlet:discover', 'source-intercom', { access_token: 't' });
  assert.deepEqual(catalog.streams.filter((s) => s.sourceDefinedCursor).map((s) => s.name), ['contacts', 'conversations']);
  api.dispose();
  coreApi.dispose();
});

test('without core 0.2.0 the connector says what to install', () => {
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', { apiVersion: 1, registerSource() {} });
  assert.throws(() => connector.activate(api), /0\.2\.0 or later/);
});
