'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { fakeApi } = require('../../core/tests/support/studio');
const { startApi, redirect } = require('../../core/tests/support/apiServer');
const core = require('../../core/main');
const { validateDefinition, loadConfigSource } = require('../../core/lib/declarative');
const expr = require('../../core/lib/expr');
const connector = require('../main');
const hooks = require('../hooks');
const definition = require('../connector.json');
const { createZohoDeskApi, ORIGIN, AUTH_ORIGIN } = require('./recorded/zohoDeskApi');

const source = () => loadConfigSource(path.join(__dirname, '..', 'connector.json'), { hooks });
const STREAMS = ['tickets', 'contacts', 'accounts', 'agents', 'departments', 'products', 'tasks'];
const vars = (config) => {
  const out = {};
  for (const [k, v] of Object.entries(definition.vars)) out[k] = expr.render(v, { config, vars: out });
  return out;
};

const withApi = async (fn) => {
  const api = createZohoDeskApi();
  const desk = await startApi(api.api);
  const accounts = await startApi(api.token);
  redirect({ [ORIGIN]: desk, [AUTH_ORIGIN]: accounts });
  hooks.forgetAccessTokens();
  try {
    await fn(api, desk, accounts);
  } finally {
    await desk.close();
    await accounts.close();
    delete process.env.INLET_HTTP_REDIRECT;
  }
};
const configOf = (api, more = {}) => ({ data_center: 'us', org_id: api.orgId, client_id: api.clientId, client_secret: api.clientSecret, refresh_token: api.refreshToken, ...more });

test('the connector config has no problems', () => {
  assert.deepEqual(validateDefinition(definition, { hooks }), []);
});

test('data centers: the Desk and accounts servers of each region', () => {
  assert.deepEqual(vars({ data_center: 'us', org_id: '1' }), { suffix: 'com', accounts: 'https://accounts.zoho.com', desk: 'https://desk.zoho.com', org_id: '1' });
  assert.equal(vars({ data_center: 'eu' }).desk, 'https://desk.zoho.eu');
  assert.equal(vars({ data_center: 'au' }).accounts, 'https://accounts.zoho.com.au');
  assert.equal(vars({ data_center: 'ca' }).desk, 'https://desk.zohocloud.ca');
  assert.equal(vars({ data_center: 'ca' }).accounts, 'https://accounts.zohocloud.ca');
  assert.equal(vars({ data_center: 'cn' }).desk, 'https://desk.zoho.com.cn');
  assert.equal(vars({ org_id: ' 6000 ' }).org_id, '6000');
  assert.equal(definition.requester.headers.orgId, '{{ vars.org_id }}');
  assert.equal(definition.spec.properties.client_secret.secret, true);
  assert.equal(definition.spec.properties.refresh_token.secret, true);
});

test('error text: the error code and message', () => {
  const [code] = definition.requester.error;
  assert.equal(expr.render(code, { response: { errorCode: 'INVALID_OAUTH', message: 'The OAuth Token you provided is invalid.' } }), 'INVALID_OAUTH: The OAuth Token you provided is invalid.');
  assert.equal(expr.render(code, { response: {} }), null);
});

test('tickets: searched by windows of changes, oldest first; the start defaults to 2010', async () => {
  const streams = await source().streams({ data_center: 'us', org_id: '1' });
  assert.deepEqual(streams.map((s) => s.name), STREAMS);
  const t = streams.find((s) => s.name === 'tickets').def;
  assert.equal(t.request.path, '/tickets/search');
  assert.equal(expr.render(t.request.query.modifiedTimeRange, { slice: { start: '2025-01-01T00:00:00Z', end: '2025-01-31T00:00:00.000Z' } }), '2025-01-01T00:00:00.000Z,2025-01-31T00:00:00.000Z');
  assert.equal(t.request.query.sortBy, 'modifiedTime');
  assert.equal(expr.render(t.slices.step, { config: {} }), '30d');
  assert.equal(expr.render(t.slices.step, { config: { window_days: 7 } }), '7d');
  assert.equal(t.incremental.cursor, 'modified_time');
  assert.equal(expr.render(t.incremental.start, { config: { start_date: '' } }), '2010-01-01');
  assert.equal(expr.render(t.incremental.start, { config: { start_date: '2024-05-01' } }), '2024-05-01');
  for (const name of STREAMS.slice(1)) {
    const s = streams.find((x) => x.name === name).def;
    assert.ok(!s.incremental, `${name} is read whole`);
    assert.equal(expr.render(s.request.query.from, { page: { offset: 200 } }), 200);
    assert.equal(s.request.query.limit, 100);
  }
});

test('sign-in: a Zoho-oauthtoken access token, kept and reused; a refused token answered with 200 is an error', async () => {
  await withApi(async (api, desk, accounts) => {
    const scope = { config: configOf(api), vars: vars(configOf(api)) };
    const http = require('../../core/lib/http');
    const a = await hooks.zohoDeskAuth(scope, { http });
    assert.equal(a.headers.authorization, 'Zoho-oauthtoken sample-access-token-for-tests-1');
    const b = await hooks.zohoDeskAuth(scope, { http });
    assert.equal(b.headers.authorization, a.headers.authorization);
    assert.equal(accounts.requests.length, 1, 'the access token was reused');
    const bad = { config: configOf(api, { refresh_token: 'nope' }), vars: scope.vars };
    await assert.rejects(hooks.zohoDeskAuth(bad, { http }), /Zoho refused the sign-in: invalid_code/);
  });
});

test('Test source: signed in, a wrong organization ID, a malformed one', async () => {
  await withApi(async (api, desk) => {
    const ok = await source().check(configOf(api));
    assert.equal(ok.connectionStatus.status, 'SUCCEEDED', ok.connectionStatus.message);
    assert.equal(ok.connectionStatus.message, 'Signed in to Zoho Desk as Agent0 Support0 (agent0@example.com).');
    assert.equal(desk.requests[0].path, '/api/v1/myinfo');
    assert.equal(desk.requests[0].headers.orgid, api.orgId);
    const wrong = await source().check(configOf(api, { org_id: '123' }));
    assert.equal(wrong.connectionStatus.status, 'FAILED');
    assert.match(wrong.connectionStatus.message, /Zoho Desk did not take the request: UNPROCESSABLE_ENTITY.*Check the organization ID/);
    const malformed = await source().check(configOf(api, { org_id: 'my org' }));
    assert.match(malformed.connectionStatus.message, /The organization ID is a number/);
  });
});

test('the connector registers with the core and lists its streams', async () => {
  const coreApi = fakeApi();
  const inlet = core.activate(coreApi);
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', inlet);
  connector.activate(api);
  assert.ok(inlet.listConnectors().some((c) => c.type === 'source-zoho-desk'));
  const catalog = await coreApi.invoke('inlet:discover', 'source-zoho-desk', { data_center: 'us', org_id: '1', client_id: 'a', client_secret: 'b', refresh_token: 'c' });
  assert.deepEqual(catalog.streams.map((s) => s.name), STREAMS);
  assert.deepEqual(catalog.streams.filter((s) => s.sourceDefinedCursor).map((s) => s.name), ['tickets']);
  api.dispose();
  coreApi.dispose();
});

test('without core 0.2.0 the connector says what to install', () => {
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', { apiVersion: 1, registerSource() {} });
  assert.throws(() => connector.activate(api), /0\.2\.0 or later/);
});
