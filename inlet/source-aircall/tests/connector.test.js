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
  const catalog = await coreApi.invoke('inlet:discover', definition.type, { api_id: 'x', api_token: 'y' });
  assert.deepEqual(catalog.streams.map((s) => s.name), definition.streams.map((s) => s.name));
  api.dispose();
  coreApi.dispose();
});

const path = require('node:path');
const { startApi, redirect } = require('../../core/tests/support/apiServer');
const { loadConfigSource } = require('../../core/lib/declarative');
const { createAircallApi, ORIGIN } = require('./recorded/aircallApi');

const source = () => loadConfigSource(path.join(__dirname, '..', 'connector.json'));

test('sign-in: Basic with the API ID and token', () => {
  assert.deepEqual(definition.requester.auth, { type: 'basic', username: '{{ vars.id }}', password: '{{ vars.token }}' });
  assert.equal(definition.spec.properties.api_token.secret, true);
});

test('Test source: signed in, refused token, missing settings', async () => {
  const api = createAircallApi();
  const server = await startApi(api.handler);
  redirect({ [ORIGIN]: server });
  try {
    const ok = await source().check({ api_id: api.id, api_token: api.token });
    assert.equal(ok.connectionStatus.message, 'Signed in to Aircall: Acme Support (8 users, 3 numbers).');
    assert.match((await source().check({ api_id: api.id, api_token: 'nope' })).connectionStatus.message, /refused the API ID or token/);
    assert.match((await source().check({ api_id: '', api_token: 't' })).connectionStatus.message, /Fill in the API ID and API token/);
  } finally {
    await server.close();
    delete process.env.INLET_HTTP_REDIRECT;
  }
});
