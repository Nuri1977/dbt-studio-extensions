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
const { createKeapApi, ORIGIN } = require('./recorded/keapApi');

const source = () => loadConfigSource(path.join(__dirname, '..', 'connector.json'));

test('sign-in: the X-Keap-API-Key header', () => {
  assert.deepEqual(definition.requester.auth, { type: 'header', name: 'X-Keap-API-Key', value: '{{ vars.key }}' });
  assert.equal(definition.spec.properties.api_key.secret, true);
});

test('Test source: signed in, refused key, missing key', async () => {
  const api = createKeapApi();
  const server = await startApi(api.handler);
  redirect({ [ORIGIN]: server });
  try {
    const ok = await source().check({ api_key: api.key });
    assert.equal(ok.connectionStatus.message, 'Signed in to Keap as Ada Lovelace (ada@acme.example) on ab123.infusionsoft.com.');
    assert.match((await source().check({ api_key: 'nope' })).connectionStatus.message, /Keap refused the API key/);
    assert.match((await source().check({ api_key: '' })).connectionStatus.message, /Paste your Keap/);
  } finally {
    await server.close();
    delete process.env.INLET_HTTP_REDIRECT;
  }
});
