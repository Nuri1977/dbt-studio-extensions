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
const expr = require('../../core/lib/expr');
const { createInsightlyApi, ORIGIN } = require('./recorded/insightlyApi');

const source = () => loadConfigSource(path.join(__dirname, '..', 'connector.json'));

test('settings: the pod from a name or the API URL; Basic with the key', () => {
  const pod = (p) => expr.render(definition.vars.pod, { config: { pod: p } });
  assert.equal(pod('na1'), 'na1');
  assert.equal(pod('https://api.EU1.insightly.com'), 'eu1');
  assert.equal(pod(undefined), 'na1');
  assert.equal(pod('nowhere'), null);
  assert.deepEqual(definition.requester.auth, { type: 'basic', username: '{{ vars.key }}', password: '' });
});

test('Test source: signed in, refused key, bad settings', async () => {
  const api = createInsightlyApi();
  const server = await startApi(api.handler);
  redirect({ [ORIGIN]: server });
  try {
    const ok = await source().check({ api_key: api.key, pod: 'eu1' });
    assert.equal(ok.connectionStatus.message, 'Signed in to Insightly (api.eu1.insightly.com) as Ada Lovelace (ada@acme.example).');
    assert.match((await source().check({ api_key: 'nope', pod: 'eu1' })).connectionStatus.message, /refused the API key/);
    assert.match((await source().check({ api_key: '', pod: 'eu1' })).connectionStatus.message, /Paste your Insightly API key/);
    assert.match((await source().check({ api_key: 'k', pod: 'moon' })).connectionStatus.message, /The pod is/);
  } finally {
    await server.close();
    delete process.env.INLET_HTTP_REDIRECT;
  }
});
