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
  const catalog = await coreApi.invoke('inlet:discover', definition.type, { access_token: 'x' });
  assert.deepEqual(catalog.streams.map((s) => s.name), definition.streams.map((s) => s.name));
  api.dispose();
  coreApi.dispose();
});

const path = require('node:path');
const { startApi, redirect } = require('../../core/tests/support/apiServer');
const { loadConfigSource } = require('../../core/lib/declarative');
const { createZendeskSellApi, ORIGIN } = require('./recorded/zendeskSellApi');

const source = () => loadConfigSource(path.join(__dirname, '..', 'connector.json'));

test('sign-in: a bearer token; records inside items[].data', async () => {
  assert.deepEqual(definition.requester.auth, { type: 'bearer', token: '{{ vars.token }}' });
  assert.equal(definition.spec.properties.access_token.secret, true);
  const s = (await source().streams({ access_token: 'k' })).find((x) => x.name === 'deals');
  const row = s.toRow({ data: { id: 5, name: 'D', value: 12.5, stage_id: 2 }, meta: { type: 'deal' } }, {});
  assert.deepEqual([row.id, row.name, row.value, row.stage_id], [5, 'D', 12.5, 2]);
});

test('Test source: signed in, refused token, missing token', async () => {
  const api = createZendeskSellApi();
  const server = await startApi(api.handler);
  redirect({ [ORIGIN]: server });
  try {
    const ok = await source().check({ access_token: api.token });
    assert.equal(ok.connectionStatus.message, 'Signed in to Zendesk Sell as Ada Lovelace (ada@acme.example).');
    assert.match((await source().check({ access_token: 'nope' })).connectionStatus.message, /refused the access token/);
    assert.match((await source().check({ access_token: '' })).connectionStatus.message, /Paste a Zendesk Sell access token/);
  } finally {
    await server.close();
    delete process.env.INLET_HTTP_REDIRECT;
  }
});
