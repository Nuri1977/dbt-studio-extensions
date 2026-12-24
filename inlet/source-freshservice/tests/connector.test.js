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
  const catalog = await coreApi.invoke('inlet:discover', definition.type, { domain: 'acme', api_key: 'x' });
  assert.deepEqual(catalog.streams.map((s) => s.name), definition.streams.map((s) => s.name));
  api.dispose();
  coreApi.dispose();
});

const path = require('node:path');
const { startApi, redirect } = require('../../core/tests/support/apiServer');
const { loadConfigSource } = require('../../core/lib/declarative');
const expr = require('../../core/lib/expr');
const { createFreshserviceApi, ORIGIN } = require('./recorded/freshserviceApi');

const source = () => loadConfigSource(path.join(__dirname, '..', 'connector.json'));
const domainOf = (domain) => expr.render(definition.vars.domain, { config: { domain } });

test('sign-in: Basic with the key and X; the domain from an address or a name', () => {
  assert.deepEqual(definition.requester.auth, { type: 'basic', username: '{{ vars.key }}', password: 'X' });
  assert.equal(definition.spec.properties.api_key.secret, true);
  assert.equal(domainOf('acme'), 'acme');
  assert.equal(domainOf('https://Acme.freshservice.com/a/tickets'), 'acme');
  assert.equal(domainOf('acme.example.com'), null);
});

test('Test source: signed in, refused key, bad settings', async () => {
  const api = createFreshserviceApi();
  const server = await startApi(api.handler);
  redirect({ [ORIGIN]: server });
  try {
    const ok = await source().check({ domain: 'acme', api_key: api.key });
    assert.equal(ok.connectionStatus.message, 'Signed in to Freshservice (acme.freshservice.com) as Ada Admin (ada@acme.example).');
    assert.match((await source().check({ domain: 'acme', api_key: 'nope' })).connectionStatus.message, /refused the API key/);
    assert.match((await source().check({ domain: '', api_key: 'k' })).connectionStatus.message, /The domain is your Freshservice address/);
    assert.match((await source().check({ domain: 'acme', api_key: '' })).connectionStatus.message, /Paste your Freshservice API key/);
  } finally {
    await server.close();
    delete process.env.INLET_HTTP_REDIRECT;
  }
});
