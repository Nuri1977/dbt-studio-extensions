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
const definition = require('../connector.json');
const { createRampApi, ORIGIN } = require('./recorded/rampApi');

const source = () => loadConfigSource(path.join(__dirname, '..', 'connector.json'));
const config = { environment: 'production', client_id: 'c', client_secret: 's', start_date: '2025-01-01' };
const STREAMS = ['business', 'users', 'departments', 'locations', 'cards', 'funds', 'spend_programs', 'transactions', 'reimbursements', 'bills', 'vendors', 'receipts', 'statements', 'transfers'];
const SANDBOX = 'https://demo-api.ramp.com';

// The connector's vars for a config, worked out in order as the engine does.
const varsOf = (cfg) => {
  const scope = { config: cfg, vars: {} };
  for (const [name, template] of Object.entries(definition.vars)) scope.vars[name] = expr.render(template, scope);
  return scope.vars;
};

const withApi = async (fn, origin = ORIGIN) => {
  const api = createRampApi();
  const server = await startApi(api.handler);
  redirect({ [origin]: server });
  try {
    await fn(api, server);
  } finally {
    await server.close();
    delete process.env.INLET_HTTP_REDIRECT;
  }
};

test('the connector config has no problems', () => {
  assert.deepEqual(validateDefinition(definition), []);
});

test('the environment picks the API host: production or the sandbox', () => {
  assert.deepEqual(definition.spec.properties.environment.enum, ['production', 'sandbox']);
  assert.equal(definition.requester.base, '{{ vars.origin }}/developer/v1');
  assert.equal(varsOf({}).origin, 'https://api.ramp.com');
  assert.equal(varsOf({ environment: 'production' }).origin, 'https://api.ramp.com');
  assert.equal(varsOf({ environment: 'sandbox' }).origin, SANDBOX);
  assert.equal(varsOf({ environment: 'sandbox' }).environment, 'sandbox');
});

test('sign-in: client credentials at /developer/v1/token, the ID and secret as HTTP Basic, trimmed; the secret is secret', () => {
  const auth = definition.requester.auth;
  assert.deepEqual([auth.type, auth.tokenUrl, auth.sendAs], ['client_credentials', '{{ vars.origin }}/developer/v1/token', 'basic']);
  assert.deepEqual([auth.clientId, auth.clientSecret, auth.scope], ['{{ vars.client_id }}', '{{ vars.client_secret }}', '{{ vars.scope }}']);
  const v = varsOf({ client_id: ' id1 ', client_secret: '\tsecret1\n' });
  assert.deepEqual([v.client_id, v.client_secret], ['id1', 'secret1']);
  assert.equal(definition.spec.properties.client_secret.secret, true);
  assert.notEqual(definition.spec.properties.client_id.secret, true);
  assert.deepEqual(definition.spec.required, ['client_id', 'client_secret']);
});

test('scopes: every read scope by default, spaces or commas, sent space-separated', () => {
  const all = varsOf({}).scopes;
  assert.equal(all.length, 14);
  assert.ok(all.every((s) => /^[a-z_]+:read$/.test(s)), 'read scopes only');
  assert.equal(varsOf({}).scope, all.join(' '));
  assert.equal(varsOf({ scopes: definition.spec.properties.scopes.default }).scope, all.join(' '));
  const some = varsOf({ scopes: 'users:read, transactions:read,bills:read  vendors:read' });
  assert.deepEqual(some.scopes, ['users:read', 'transactions:read', 'bills:read', 'vendors:read']);
  assert.equal(some.scope, 'users:read transactions:read bills:read vendors:read');
});

test('Test source reads the business, or the first scope\'s list when business:read is not asked for', () => {
  assert.equal(varsOf({}).check_path, '/business');
  assert.equal(varsOf({ scopes: 'transactions:read users:read' }).check_path, '/transactions');
  assert.equal(varsOf({ scopes: 'spend_programs:read' }).check_path, '/spend-programs');
  assert.equal(varsOf({ scopes: 'cards:read business:read' }).check_path, '/business');
});

test('error text: Ramp\'s error_v2, the token endpoint\'s OAuth error, the legacy error', () => {
  const render = (response) => {
    for (const t of definition.requester.error) {
      const out = expr.render(t, { response });
      if (out !== null && out !== undefined && out !== '') return out;
    }
    return null;
  };
  assert.equal(render({ error_v2: { error_code: 'DEVELOPER_403', message: 'Missing scope cards:read', additional_info: {} }, error: { message: 'Missing scope cards:read' } }), 'Missing scope cards:read');
  assert.equal(render({ error: 'invalid_client', error_description: 'Client authentication failed' }), 'Client authentication failed');
  assert.equal(render({ error: 'invalid_scope' }), 'invalid_scope');
  assert.equal(render({ error: { message: 'Bad request' } }), 'Bad request');
  assert.equal(render({ message: 'Internal error' }), 'Internal error');
  assert.equal(render({}), null);
});

test('streams: one per scope asked for; transactions and reimbursements incremental on updated_at', async () => {
  assert.deepEqual((await source().streams(config)).map((s) => s.name), STREAMS);
  assert.deepEqual((await source().streams({ ...config, scopes: 'bills:read,users:read' })).map((s) => s.name), ['users', 'bills']);
  const streams = await source().streams(config);
  assert.deepEqual(streams.filter((s) => s.def.incremental).map((s) => s.name), ['transactions', 'reimbursements']);
  for (const name of ['transactions', 'reimbursements']) {
    const s = streams.find((x) => x.name === name);
    assert.equal(s.def.incremental.cursor, 'updated_at');
    assert.equal(expr.render(s.def.incremental.start, { config }), '2025-01-01');
    assert.equal(expr.render(s.def.request.query.updated_after, { start: '2025-01-01' }), '2025-01-01T00:00:00.000Z');
    assert.equal(expr.render(s.def.request.query.updated_after, { start: '2026-12-01T08:00:00.123Z' }), '2026-12-01T08:00:00.123Z');
  }
  assert.ok(streams.every((s) => s.def.primaryKey === 'id'));
});

test('paging: 100 a page (Ramp\'s most), the whole next address from page.next; the business is one object', async () => {
  const by = Object.fromEntries((await source().streams(config)).map((s) => [s.name, s.def]));
  for (const name of STREAMS.filter((n) => n !== 'business')) {
    assert.deepEqual(by[name].paginate, { type: 'next_url', url: '{{ response.page.next }}' }, name);
    assert.equal(by[name].request.query.page_size, 100, name);
    assert.equal(by[name].records, 'data', name);
  }
  assert.equal(by.business.records, '');
  assert.equal(by.business.request.query.page_size, null, 'no page_size on the business');
  assert.equal(by.spend_programs.request.path, '/spend-programs');
});

test('rows: nested card holder, bill amounts in minor units, fund_id from the older field names, IDs out of lists', async () => {
  const by = Object.fromEntries((await source().streams(config)).map((s) => [s.name, s]));
  const t = by.transactions.toRow({ id: 't1', amount: 12.5, currency_code: 'USD', state: 'CLEARED', user_transaction_time: '2025-02-01T10:00:00+00:00', updated_at: '2025-02-02T00:00:00+00:00', card_holder: { user_id: 'u1', first_name: 'A', last_name: 'B', department_id: 'd1', department_name: 'Sales', location_id: 'l1', location_name: 'Austin' }, limit_id: 'f9', receipts: ['r1'], sk_category_id: 5 }, {});
  assert.deepEqual([t.id, t.amount, t.user_id, t.card_holder_first_name, t.department_name, t.location_name, t.fund_id, t.receipts, t.sk_category_id], ['t1', 12.5, 'u1', 'A', 'Sales', 'Austin', 'f9', ['r1'], 5]);
  assert.equal(t.user_transaction_time, '2025-02-01T10:00:00.000Z');
  assert.equal(by.transactions.toRow({ id: 't2', fund_id: 'f1', limit_id: 'f0' }, {}).fund_id, 'f1', 'fund_id first');
  const b = by.bills.toRow({ id: 'b1', amount: { amount: 123456, currency_code: 'EUR', minor_unit_conversion_rate: 100 }, vendor: { id: 'v1', name: 'Acme' }, bill_owner: { id: 'u2' }, status: 'OPEN' }, {});
  assert.deepEqual([b.amount, b.currency_code, b.amount_minor_unit_conversion_rate, b.vendor_id, b.vendor_name, b.bill_owner_id], [123456, 'EUR', 100, 'v1', 'Acme', 'u2']);
  assert.equal(by.cards.toRow({ id: 'c1', spend_limit_id: 'f2' }, {}).fund_id, 'f2');
  const f = by.funds.toRow({ id: 'f1', users: [{ id: 'u1' }, { id: 'u2' }], cards: [{ id: 'c1' }] }, {});
  assert.deepEqual([f.user_ids, f.card_ids], [['u1', 'u2'], ['c1']]);
  assert.deepEqual(by.funds.toRow({ id: 'f2' }, {}).user_ids, []);
  assert.equal(by.reimbursements.toRow({ id: 'r1', spend_limit_id: 'f3', distance: 4.2 }, {}).fund_id, 'f3');
  const tr = by.transfers.toRow({ id: 'x1', amount: { amount: 5000, currency_code: 'USD' } }, {});
  assert.deepEqual([tr.amount, tr.currency_code], [5000, 'USD']);
  const tr2 = by.transfers.toRow({ id: 'x2', amount: 700, currency_code: 'CAD' }, {});
  assert.deepEqual([tr2.amount, tr2.currency_code], [700, 'CAD']);
  const biz = by.business.toRow({ id: 'b', business_name_legal: 'X', billing_address: { city: 'NYC' }, created_time: '2021-03-15T14:00:00+00:00' }, {});
  assert.deepEqual([biz.business_name_legal, biz.billing_address.city, biz.created_time], ['X', 'NYC', '2021-03-15T14:00:00.000Z']);
});

test('Test source: signed in, refused credentials, a scope the app lacks, bad settings', async () => {
  await withApi(async (api, server) => {
    const cfg = { environment: 'production', client_id: api.clientId, client_secret: api.clientSecret };
    const ok = await source().check(cfg);
    assert.equal(ok.connectionStatus.status, 'SUCCEEDED', ok.connectionStatus.message);
    assert.equal(ok.connectionStatus.message, 'Signed in to Ramp (production) for EXAMPLE ROBOTICS, with 14 scopes.');
    const tokenReq = server.requests.find((r) => r.path === '/developer/v1/token');
    assert.equal(tokenReq.method, 'POST');
    assert.equal(tokenReq.headers.authorization, `Basic ${Buffer.from(`${api.clientId}:${api.clientSecret}`).toString('base64')}`);
    assert.equal(tokenReq.body.grant_type, 'client_credentials');
    assert.equal(tokenReq.body.scope, api.granted.join(' '));
    const read = server.requests.find((r) => r.path === '/developer/v1/business');
    assert.match(read.headers.authorization, /^Bearer recorded-ramp-access-\d+$/);

    const some = await source().check({ ...cfg, scopes: 'transactions:read' });
    assert.equal(some.connectionStatus.message, 'Signed in to Ramp (production), with 1 scopes.');
    assert.equal(server.requests.at(-1).path, '/developer/v1/transactions');
    assert.equal(server.requests.at(-1).query.get('page_size'), '2');

    const refused = await source().check({ ...cfg, client_secret: 'nope' });
    assert.equal(refused.connectionStatus.status, 'FAILED');
    assert.match(refused.connectionStatus.message, /Ramp \(production\) refused the client ID and secret or the scopes \(Client authentication failed\)\. The app's credentials must be from the production environment/);
    const scope = await source().check({ ...cfg, scopes: 'users:read accounting:read' });
    assert.equal(scope.connectionStatus.status, 'FAILED');
    assert.match(scope.connectionStatus.message, /The app does not have the scope accounting:read/);

    assert.match((await source().check({ ...cfg, client_id: ' ' })).connectionStatus.message, /Paste the client ID of a Ramp Developer API app/);
    assert.match((await source().check({ ...cfg, client_secret: '' })).connectionStatus.message, /Paste the client secret/);
    assert.match((await source().check({ ...cfg, scopes: ' , ' })).connectionStatus.message, /List at least one read scope/);
  });
});

test('Test source on the sandbox talks to demo-api.ramp.com', async () => {
  await withApi(async (api, server) => {
    const ok = await source().check({ environment: 'sandbox', client_id: api.clientId, client_secret: api.clientSecret, scopes: 'business:read' });
    assert.equal(ok.connectionStatus.status, 'SUCCEEDED', ok.connectionStatus.message);
    assert.equal(ok.connectionStatus.message, 'Signed in to Ramp (sandbox) for EXAMPLE ROBOTICS, with 1 scopes.');
    assert.ok(server.requests.some((r) => r.path === '/developer/v1/token'));
  }, SANDBOX);
});

test('the recorded API answers like Ramp: Basic sign-in, scopes per endpoint, page sizes, next addresses, updated_after', () => {
  const api = createRampApi();
  const basic = `Basic ${Buffer.from(`${api.clientId}:${api.clientSecret}`).toString('base64')}`;
  const tokenOf = (scope) => api.handler({ method: 'POST', path: '/developer/v1/token', query: new URLSearchParams(), headers: { authorization: basic }, body: { grant_type: 'client_credentials', scope } }).json.access_token;
  const all = tokenOf(api.granted.join(' '));
  const req = (p, q = {}, token = all) => ({ method: 'GET', path: p, query: new URLSearchParams(q), headers: { authorization: `Bearer ${token}` } });
  assert.equal(api.handler({ method: 'POST', path: '/developer/v1/token', query: new URLSearchParams(), headers: { authorization: 'Basic eDp5' }, body: { grant_type: 'client_credentials', scope: 'users:read' } }).status, 401);
  assert.equal(api.handler({ method: 'POST', path: '/developer/v1/token', query: new URLSearchParams(), headers: { authorization: basic }, body: { grant_type: 'client_credentials' } }).status, 400, 'a scope is required');
  assert.equal(api.handler(req('/developer/v1/users', {}, 'nope')).status, 401);
  assert.equal(api.handler(req('/developer/v1/cards', {}, tokenOf('users:read'))).status, 403, 'a token without the scope');
  const first = api.handler(req('/developer/v1/users', { page_size: '100' }));
  assert.equal(first.json.data.length, 100);
  assert.ok(first.json.page.next.startsWith(`${ORIGIN}/developer/v1/users?`));
  assert.equal(api.handler(req('/developer/v1/departments')).json.data.length, 12);
  const statuses = [];
  for (let i = 0; i < 6; i += 1) statuses.push(api.handler(req('/developer/v1/locations')).status ?? 200);
  assert.ok(statuses.includes(429), 'one request is rate limited');
  assert.equal(api.handler(req('/developer/v1/users', { page_size: '500' })).status, 422, 'page_size at most 100');
  const after = api.handler(req('/developer/v1/transactions', { page_size: '100', updated_after: '2025-01-01T00:00:00.000Z' }));
  assert.ok(after.json.data.every((t) => Date.parse(t.updated_at) > Date.parse('2025-01-01T00:00:00Z')));
  assert.equal(api.handler(req('/developer/v1/transactions', { updated_after: 'soon' })).status, 422);
});

test('the connector registers with the core and lists its streams', async () => {
  const coreApi = fakeApi();
  const inlet = core.activate(coreApi);
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', inlet);
  connector.activate(api);
  assert.ok(inlet.listConnectors().some((c) => c.type === 'source-ramp'));
  const catalog = await coreApi.invoke('inlet:discover', 'source-ramp', config);
  assert.deepEqual(catalog.streams.map((s) => s.name), STREAMS);
  assert.deepEqual(catalog.streams.filter((s) => s.sourceDefinedCursor).map((s) => s.name), ['transactions', 'reimbursements']);
  api.dispose();
  coreApi.dispose();
});

test('without core 0.2.0 the connector says what to install', () => {
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', { apiVersion: 1, registerSource() {} });
  assert.throws(() => connector.activate(api), /0\.2\.0 or later/);
});
