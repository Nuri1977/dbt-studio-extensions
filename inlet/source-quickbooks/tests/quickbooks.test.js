'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { fakeApi } = require('../../core/tests/support/studio');
const { startApi, redirect } = require('../../core/tests/support/apiServer');
const core = require('../../core/main');
const http = require('../../core/lib/http');
const { validateDefinition, loadConfigSource } = require('../../core/lib/declarative');
const expr = require('../../core/lib/expr');
const connector = require('../main');
const hooks = require('../hooks');
const definition = require('../connector.json');

const config = { client_id: 'id', client_secret: 'secret', refresh_token: 'RT-a', realm_id: '123', environment: 'production' };

test('the connector config has no problems', () => {
  assert.deepEqual(validateDefinition(definition, { hooks }), []);
});

test('the environment picks the API host; the company ID is trimmed', () => {
  assert.equal(expr.render(definition.vars.host, { config: { environment: 'sandbox' } }), 'sandbox-quickbooks.api.intuit.com');
  assert.equal(expr.render(definition.vars.host, { config: {} }), 'quickbooks.api.intuit.com');
  assert.equal(expr.render(definition.vars.realm, { config: { realm_id: ' 9341 ' } }), '9341');
});

test('the query asks for changed records in order, a page of 1,000 at a time', () => {
  const q = definition.streams.find((s) => s.name === 'customers').request.query.query;
  assert.equal(expr.render(q, { start: '2025-03-01T10:00:00.000Z', page: { offset: 1000 } }), "select * from Customer where Active in (true, false) and MetaData.LastUpdatedTime >= '2025-03-01T10:00:00Z' order by MetaData.LastUpdatedTime startposition 1001 maxresults 1000");
  const inv = definition.streams.find((s) => s.name === 'invoices').request.query.query;
  assert.match(expr.render(inv, { start: null, page: { offset: 0 } }), /^select \* from Invoice where MetaData\.LastUpdatedTime >= '2000-01-01T00:00:00Z' .* startposition 1 maxresults 1000$/);
});

test('rows: Intuit times with an offset become UTC, references are flattened', async () => {
  const source = loadConfigSource(path.join(__dirname, '..', 'connector.json'));
  const invoices = (await source.streams(config)).find((s) => s.name === 'invoices');
  const row = invoices.toRow({ Id: '7', TxnDate: '2025-01-12', TotalAmt: 430, CustomerRef: { value: '34', name: 'Customer 34' }, Line: [{ Amount: 430 }], MetaData: { CreateTime: '2025-01-12T08:00:00-08:00', LastUpdatedTime: '2025-01-12T10:00:00-08:00' } }, {});
  assert.deepEqual([row.id, row.txn_date, row.customer_id, row.customer_name, row.created_at, row.updated_at], ['7', '2025-01-12', '34', 'Customer 34', '2025-01-12T16:00:00.000Z', '2025-01-12T18:00:00.000Z']);
});

test('the sign-in keeps the newest refresh token and uses it next time', async () => {
  const valid = new Set(['RT-a']);
  let k = 0;
  const server = await startApi((req) => {
    if (req.headers.authorization !== `Basic ${Buffer.from('id:secret').toString('base64')}`) return { status: 401, json: { error: 'invalid_client' } };
    if (!valid.has(req.body.refresh_token)) return { status: 400, json: { error: 'invalid_grant', error_description: 'Incorrect or invalid refresh token' } };
    valid.delete(req.body.refresh_token);
    k += 1;
    valid.add(`RT-${k}`);
    return { json: { access_token: `AT-${k}`, refresh_token: `RT-${k}`, expires_in: 3600 } };
  });
  redirect({ 'https://oauth.platform.intuit.com': server });
  const kept = new Map();
  hooks.useKeystore({ getCredential: async (n) => kept.get(n) || null, setCredential: async (n, v) => kept.set(n, v) });
  try {
    const a = await hooks.quickbooksAuth({ config }, { http });
    assert.equal(a.headers.authorization, 'Bearer AT-1');
    assert.deepEqual([...kept.values()], ['RT-1'], 'the new refresh token went to the keystore');
    assert.equal((await hooks.quickbooksAuth({ config }, { http })).headers.authorization, 'Bearer AT-1', 'the access token is kept until it runs out');
    hooks.forgetAccessTokens();
    assert.equal((await hooks.quickbooksAuth({ config }, { http })).headers.authorization, 'Bearer AT-2', 'signed in with the kept token, not the pasted one');
    assert.deepEqual([...kept.values()], ['RT-2']);
    hooks.forgetAccessTokens();
    await assert.rejects(hooks.quickbooksAuth({ config: { ...config, refresh_token: 'RT-old' } }, { http }), (e) => e.failureType === 'config_error' && /paste the new refresh token/.test(e.message));
  } finally {
    hooks.useKeystore(null);
    hooks.forgetAccessTokens();
    delete process.env.INLET_HTTP_REDIRECT;
    await server.close();
  }
});

test('spec: the secret and the refresh token are hidden', () => {
  assert.equal(definition.spec.properties.client_secret.secret, true);
  assert.equal(definition.spec.properties.refresh_token.secret, true);
  assert.equal(definition.spec.properties.minor_version.default, 75);
});

test('the connector registers with the core and lists its streams', async () => {
  const coreApi = fakeApi();
  const inlet = core.activate(coreApi);
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', inlet);
  connector.activate(api);
  const catalog = await coreApi.invoke('inlet:discover', 'source-quickbooks', config);
  assert.equal(catalog.streams.length, 8);
  assert.ok(catalog.streams.every((s) => s.sourceDefinedCursor && s.defaultCursorField[0] === 'updated_at'));
  api.dispose();
  coreApi.dispose();
});

test('without core 0.2.0 the connector says what to install', () => {
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', { apiVersion: 1, registerSource() {} });
  assert.throws(() => connector.activate(api), /0\.2\.0 or later/);
});
