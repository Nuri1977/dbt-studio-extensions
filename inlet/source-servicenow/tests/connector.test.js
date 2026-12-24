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
  const catalog = await coreApi.invoke('inlet:discover', definition.type, { instance: 'acme', username: 'u', password: 'p' });
  assert.deepEqual(catalog.streams.map((s) => s.name), definition.streams.map((s) => s.name));
  api.dispose();
  coreApi.dispose();
});

const path = require('node:path');
const { startApi, redirect } = require('../../core/tests/support/apiServer');
const { loadConfigSource } = require('../../core/lib/declarative');
const expr = require('../../core/lib/expr');
const { createServiceNowApi, ORIGIN } = require('./recorded/servicenowApi');

const source = () => loadConfigSource(path.join(__dirname, '..', 'connector.json'));

test('settings: the instance from an address or a name; Basic sign-in', () => {
  const inst = (instance) => expr.render(definition.vars.instance, { config: { instance } });
  assert.equal(inst('acme'), 'acme');
  assert.equal(inst('https://ACME.service-now.com/now/nav'), 'acme');
  assert.equal(inst('acme.example.com'), null);
  assert.equal(definition.requester.auth.type, 'basic');
  assert.equal(definition.spec.properties.password.secret, true);
});

test('rows: text values become times, true and false', async () => {
  const s = (await source().streams({ instance: 'acme', username: 'u', password: 'p' })).find((x) => x.name === 'incidents');
  const row = s.toRow({ sys_id: 'a', active: 'false', opened_at: '2025-03-04 05:06:07', closed_at: '' }, {});
  assert.deepEqual([row.active, row.opened_at, row.closed_at], [false, '2025-03-04T05:06:07.000Z', null]);
  assert.equal(expr.render(s.def.request.query.sysparm_query, { start: '2025-03-04T05:06:07.890Z' }), 'sys_updated_on>=2025-03-04 05:06:07^ORDERBYsys_updated_on^ORDERBYsys_id');
});

test('Test source: signed in, refused password, bad settings', async () => {
  const api = createServiceNowApi();
  const server = await startApi(api.handler);
  redirect({ [ORIGIN]: server });
  try {
    const ok = await source().check({ instance: 'acme', username: api.user, password: api.password });
    assert.equal(ok.connectionStatus.message, 'Signed in to ServiceNow (acme.service-now.com) as inlet.reader.');
    assert.match((await source().check({ instance: 'acme', username: api.user, password: 'x' })).connectionStatus.message, /refused the user name or password/);
    assert.match((await source().check({ instance: '', username: 'u', password: 'p' })).connectionStatus.message, /The instance is your ServiceNow address/);
    assert.match((await source().check({ instance: 'acme', username: 'u' })).connectionStatus.message, /Fill in the user name and password/);
  } finally {
    await server.close();
    delete process.env.INLET_HTTP_REDIRECT;
  }
});
