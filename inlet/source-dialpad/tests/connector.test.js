'use strict';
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

const path = require('node:path');
const { startApi, redirect } = require('../../core/tests/support/apiServer');
const { loadConfigSource } = require('../../core/lib/declarative');
const { createDialpadApi, ORIGIN } = require('./recorded/dialpadApi');

const source = () => loadConfigSource(path.join(__dirname, '..', 'connector.json'));

test('sign-in: a bearer key; cursor paging', () => {
  assert.deepEqual(definition.requester.auth, { type: 'bearer', token: '{{ vars.key }}' });
  assert.deepEqual(definition.defaults.paginate, { type: 'token', token: '{{ response.cursor }}' });
  assert.equal(definition.spec.properties.api_key.secret, true);
});

test('Test source: signed in, refused key, missing key', async () => {
  const api = createDialpadApi();
  const server = await startApi(api.handler);
  redirect({ [ORIGIN]: server });
  try {
    const ok = await source().check({ api_key: api.key });
    assert.equal(ok.connectionStatus.message, 'Signed in to Dialpad: Acme Inc (acme.example).');
    assert.match((await source().check({ api_key: 'nope' })).connectionStatus.message, /Dialpad refused the API key/);
    assert.match((await source().check({ api_key: '' })).connectionStatus.message, /Paste a Dialpad company API key/);
  } finally {
    await server.close();
    delete process.env.INLET_HTTP_REDIRECT;
  }
});

test('rows: user times without a zone are read as UTC', async () => {
  const s = (await source().streams({ api_key: 'k' })).find((x) => x.name === 'users');
  const row = s.toRow({ id: '1', date_added: '2024-03-01T10:00:00.123456', date_active: '2024-03-02T10:00:00Z' }, {});
  assert.deepEqual([row.date_added, row.date_active], ['2024-03-01T10:00:00.123Z', '2024-03-02T10:00:00.000Z']);
});
