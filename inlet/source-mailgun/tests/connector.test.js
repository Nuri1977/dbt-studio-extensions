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
const { createMailgunApi, ORIGIN } = require('./recorded/mailgunApi');

const source = () => loadConfigSource(path.join(__dirname, '..', 'connector.json'));

test('sign-in: Basic with the user api; the region picks the host', () => {
  assert.deepEqual(definition.requester.auth, { type: 'basic', username: 'api', password: '{{ vars.key }}' });
  assert.equal(definition.spec.properties.api_key.secret, true);
  assert.deepEqual(definition.spec.properties.region.enum, ['us', 'eu']);
});

test('streams: events per domain, incremental on timestamp, the rest full refresh', async () => {
  const streams = await source().streams({ api_key: 'k' });
  assert.deepEqual(streams.filter((s) => s.def.incremental).map((s) => s.name), ['events']);
  const ev = streams.find((s) => s.name === 'events');
  assert.equal(ev.def.request.query.limit, 300);
  assert.deepEqual(ev.def.paginate, { type: 'next_url', url: '{{ response.paging.next }}' });
});

test('Test source: signed in, refused key, bad settings', async () => {
  const api = createMailgunApi();
  const server = await startApi(api.handler);
  redirect({ [ORIGIN]: server });
  try {
    const ok = await source().check({ api_key: api.key, region: 'eu' });
    assert.equal(ok.connectionStatus.status, 'SUCCEEDED', ok.connectionStatus.message);
    assert.equal(ok.connectionStatus.message, 'Signed in to Mailgun (api.eu.mailgun.net); the account has 3 domains.');
    const refused = await source().check({ api_key: 'nope', region: 'eu' });
    assert.match(refused.connectionStatus.message, /refused the API key/);
    assert.match((await source().check({ api_key: '' })).connectionStatus.message, /Paste your Mailgun private API key/);
    assert.match((await source().check({ api_key: 'k', region: 'asia' })).connectionStatus.message, /Pick the region/);
  } finally {
    await server.close();
    delete process.env.INLET_HTTP_REDIRECT;
  }
});
