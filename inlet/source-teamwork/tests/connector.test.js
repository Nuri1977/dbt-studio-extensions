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
  const catalog = await coreApi.invoke('inlet:discover', definition.type, { site: 'acme', api_key: 'x' });
  assert.deepEqual(catalog.streams.map((s) => s.name), definition.streams.map((s) => s.name));
  api.dispose();
  coreApi.dispose();
});

const path = require('node:path');
const { startApi, redirect } = require('../../core/tests/support/apiServer');
const { loadConfigSource } = require('../../core/lib/declarative');
const expr = require('../../core/lib/expr');
const { createTeamworkApi, ORIGIN } = require('./recorded/teamworkApi');

const source = () => loadConfigSource(path.join(__dirname, '..', 'connector.json'));

test('settings: the site from a name or an address; Basic with the key', () => {
  const host = (site) => expr.render(definition.vars.host, { config: { site } });
  assert.equal(host('acme'), 'acme.teamwork.com');
  assert.equal(host('https://Acme.teamwork.com/app/home'), 'acme.teamwork.com');
  assert.equal(host('acme.teamwork.eu'), 'acme.teamwork.eu');
  assert.equal(host(''), null);
  assert.deepEqual(definition.requester.auth, { type: 'basic', username: '{{ vars.key }}', password: 'x' });
});

test('Test source: signed in, refused key, bad settings', async () => {
  const api = createTeamworkApi();
  const server = await startApi(api.handler);
  redirect({ [ORIGIN]: server });
  try {
    const ok = await source().check({ site: 'acme', api_key: api.key });
    assert.equal(ok.connectionStatus.message, 'Signed in to Teamwork (acme.teamwork.com) as Ada Lovelace (ada@acme.example).');
    assert.match((await source().check({ site: 'acme', api_key: 'nope' })).connectionStatus.message, /refused the API key/);
    assert.match((await source().check({ site: '', api_key: 'k' })).connectionStatus.message, /The site is your Teamwork address/);
    assert.match((await source().check({ site: 'acme', api_key: '' })).connectionStatus.message, /Paste your Teamwork API key/);
  } finally {
    await server.close();
    delete process.env.INLET_HTTP_REDIRECT;
  }
});
