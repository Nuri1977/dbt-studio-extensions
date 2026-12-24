'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { fakeApi } = require('../../core/tests/support/studio');
const { startApi, redirect } = require('../../core/tests/support/apiServer');
const core = require('../../core/main');
const { validateDefinition, loadConfigSource, selectRecords } = require('../../core/lib/declarative');
const expr = require('../../core/lib/expr');
const connector = require('../main');
const definition = require('../connector.json');
const { createApolloApi, ORIGIN } = require('./recorded/apolloApi');

const source = () => loadConfigSource(path.join(__dirname, '..', 'connector.json'));
const config = { api_key: 'sample-key-for-tests', start_date: '2025-01-01', lookback_hours: 24, include_calls: true };
const STREAMS = ['contacts', 'accounts', 'deals', 'sequences', 'tasks', 'calls', 'users', 'email_accounts', 'lists', 'contact_stages', 'account_stages', 'deal_stages'];

const withApi = async (fn) => {
  const api = createApolloApi();
  const server = await startApi(api.handler);
  redirect({ [ORIGIN]: server });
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

test('sign-in: the API key in the x-api-key header, trimmed; the key is a secret', () => {
  assert.deepEqual(definition.requester.auth, { type: 'header', name: 'x-api-key', value: '{{ vars.api_key }}' });
  assert.equal(expr.render(definition.vars.api_key, { config: { api_key: ' abc ' } }), 'abc');
  assert.equal(definition.spec.properties.api_key.secret, true);
  assert.equal(definition.requester.base, 'https://api.apollo.io/api/v1');
  assert.equal(definition.documentationUrl, 'https://github.com/Nuri1977/rosetta-studio-extensions/tree/main/inlet/source-apollo');
});

test('error text: error_details with its code, else the old root-level error', () => {
  const [details, error] = definition.requester.error;
  assert.equal(expr.render(details, { response: { error_details: { code: 'AUTH.AUTHORIZATION.ENDPOINT_ACCESS_DENIED', message: 'Access denied.' } } }), 'Access denied. (AUTH.AUTHORIZATION.ENDPOINT_ACCESS_DENIED)');
  assert.equal(expr.render(details, { response: { error: 'Page * per page number is over threshold' } }), null);
  assert.equal(expr.render(error, { response: { error: 'Page * per page number is over threshold' } }), 'Page * per page number is over threshold');
});

test('contacts: searched with a JSON body, newest change first; the read stops at the start and keeps nothing older', async () => {
  const streams = await source().streams(config);
  assert.deepEqual(streams.map((s) => s.name), STREAMS);
  const contacts = streams.find((x) => x.name === 'contacts');
  assert.equal(contacts.def.request.method, 'POST');
  assert.equal(contacts.def.request.path, '/contacts/search');
  assert.deepEqual(expr.renderDeep(contacts.def.request.json, { page: { number: 3 } }), { page: 3, per_page: 100, sort_by_field: 'contact_updated_at', sort_ascending: false });
  assert.equal(contacts.def.incremental.cursor, 'updated_at');
  assert.equal(contacts.def.incremental.filter, true);
  assert.equal(expr.render(contacts.def.incremental.lookback, { config }), '24h');
  const stop = (list, start, page = 1, pages = 5) => expr.render(contacts.def.paginate.stop, { start, response: { contacts: list, pagination: { page, total_pages: pages } } });
  assert.equal(stop([{ updated_at: '2025-02-01T00:00:00.000Z' }, { updated_at: '2024-12-31T23:00:00.000Z' }], '2025-01-01'), true);
  assert.equal(stop([{ updated_at: '2025-02-01T00:00:00.000Z' }], '2025-01-01'), false);
  assert.equal(stop([{ updated_at: '2025-02-01T00:00:00.000Z' }], '2025-01-01', 5, 5), true);
  assert.equal(stop([{ updated_at: '2025-02-01T00:00:00.000Z' }], '2025-01-01', '5', 5), true, 'a page number sent as text');
  assert.ok(!stop([{ updated_at: '2020-01-01T00:00:00.000Z' }], null));
  const keep = (record, start) => selectRecords({ contacts: [record] }, contacts.def.records, { start }, {}, {}).length;
  assert.equal(keep({ updated_at: '2024-12-31T23:59:59.000Z' }, '2025-01-01'), 0);
  assert.equal(keep({ updated_at: '2025-01-01T00:00:00.000Z' }, '2025-01-01'), 1);
  assert.equal(keep({ updated_at: '2001-01-01T00:00:00.000Z' }, null), 1);
});

test('calls: only with a master key, asked for from the day of the start; filtered on start_time', async () => {
  const off = await source().streams({ ...config, include_calls: false });
  assert.equal(off.some((s) => s.name === 'calls'), false);
  assert.equal((await source().streams({ api_key: 'k' })).some((s) => s.name === 'calls'), false, 'off by default');
  const calls = (await source().streams(config)).find((x) => x.name === 'calls');
  assert.equal(expr.render(calls.def.request.query['date_range[min]'], { start: '2025-02-19T18:00:00.000Z' }), '2025-02-19');
  assert.equal(expr.render(calls.def.request.query['date_range[min]'], { start: null }), null);
  assert.equal(calls.def.incremental.cursor, 'start_time');
  assert.equal(calls.def.incremental.filter, true);
});

test('the rest are read whole: paged where Apollo pages, in one answer where it does not', async () => {
  const streams = await source().streams(config);
  for (const name of ['accounts', 'deals', 'sequences', 'tasks', 'users', 'email_accounts', 'lists', 'contact_stages', 'account_stages', 'deal_stages']) assert.equal(streams.find((x) => x.name === name).def.incremental, undefined, name);
  const deals = streams.find((x) => x.name === 'deals');
  assert.equal(deals.def.request.method, undefined);
  assert.deepEqual(expr.renderDeep(deals.def.request.query, { page: { number: 2 } }), { page: 2, per_page: 100, sort_by_field: 'opportunity_created_at', sort_ascending: true });
  assert.equal(expr.render(deals.def.paginate.stop, { response: { pagination: { page: 2, total_pages: 2 } } }), true);
  assert.equal(expr.render(deals.def.paginate.stop, { response: { pagination: { page: '1', total_pages: 2 } } }), false);
  for (const name of ['sequences', 'tasks']) {
    const s = streams.find((x) => x.name === name);
    assert.equal(s.def.request.method, 'POST', name);
    assert.equal(expr.render(s.def.request.query.page, { page: { number: 4 } }), 4);
    assert.equal(s.def.request.json, undefined, `${name} takes its page in the query`);
  }
  assert.equal(streams.find((x) => x.name === 'accounts').def.request.json.sort_by_field, 'account_created_at');
  for (const name of ['email_accounts', 'lists', 'contact_stages', 'account_stages', 'deal_stages']) assert.equal(streams.find((x) => x.name === name).def.paginate, undefined, `${name} comes whole`);
  assert.equal(streams.find((x) => x.name === 'lists').def.records, '', 'lists are a bare array');
});

test('rows: currency code, sequence visibility, deliverability score, custom fields kept as JSON', async () => {
  const streams = await source().streams(config);
  const d = streams.find((x) => x.name === 'deals').toRow({ id: 'd1', amount: 5000, currency: { iso_code: 'EUR' }, is_won: false, extra: 1 }, {});
  assert.deepEqual([d.amount, d.currency, d.is_won, 'extra' in d], [5000, 'EUR', false, false]);
  assert.equal(streams.find((x) => x.name === 'deals').toRow({ id: 'd2', exchange_rate_code: 'USD' }, {}).currency, 'USD');
  const s = streams.find((x) => x.name === 'sequences').toRow({ id: 's1', sharing_permission: { visibility: 'everyone' } }, {});
  assert.equal(s.visibility, 'everyone');
  const e = streams.find((x) => x.name === 'email_accounts').toRow({ id: 'e1', deliverability_score: { deliverability_score: 81 } }, {});
  assert.equal(e.deliverability_score, 81);
  const c = streams.find((x) => x.name === 'contacts').toRow({ id: 'c1', typed_custom_fields: { f1: 'x' }, updated_at: '2024-09-12T23:00:41.194Z' }, {});
  assert.deepEqual([c.typed_custom_fields, c.updated_at], [{ f1: 'x' }, '2024-09-12T23:00:41.194Z']);
});

test('Test source: signed in, a refused key, an empty key', async () => {
  await withApi(async (api, server) => {
    const ok = await source().check({ api_key: api.apiKey });
    assert.equal(ok.connectionStatus.status, 'SUCCEEDED', ok.connectionStatus.message);
    assert.equal(ok.connectionStatus.message, 'Signed in to Apollo as User0 Seller0 (user0@rosetta.example.com), team 6095a710bd01d100a506d4ac.');
    assert.equal(server.requests[0].path, '/api/v1/users/api_profile');
    assert.equal(server.requests[0].headers['x-api-key'], api.apiKey);
    const refused = await source().check({ api_key: 'nope' });
    assert.equal(refused.connectionStatus.status, 'FAILED');
    assert.match(refused.connectionStatus.message, /Apollo refused the API key \(Invalid access credentials\. \(AUTH\.AUTHENTICATION\.API_KEY_INVALID\)\)/);
    const empty = await source().check({ api_key: ' ' });
    assert.match(empty.connectionStatus.message, /Paste an Apollo API key/);
  });
});

test('Test source: a key without the endpoint, and the rate limit, are named', () => {
  const forbidden = definition.check.errors.find((e) => e.status === 403);
  assert.match(expr.render(forbidden.message, { error: 'Access denied. (AUTH.AUTHORIZATION.ENDPOINT_ACCESS_DENIED)' }), /may not call this \(Access denied\. \(AUTH\.AUTHORIZATION\.ENDPOINT_ACCESS_DENIED\)\)\. In Settings → Integrations → API Keys, give the key the endpoints/);
  const limited = definition.check.errors.find((e) => e.status === 429);
  assert.match(expr.render(limited.message, { error: null }), /rate limit for your plan was reached \(too many requests\)/);
});

test('the recorded API answers like Apollo: no key refused, at most 100 to a page, no more than 50,000 records', () => {
  const api = createApolloApi();
  const req = (method, p, { query = {}, body } = {}) => ({ method, path: `/api/v1${p}`, query: new URLSearchParams(query), headers: { 'x-api-key': api.apiKey }, body });
  assert.equal(api.handler({ ...req('GET', '/users/api_profile'), headers: {} }).status, 401);
  assert.equal(api.handler(req('POST', '/contacts/search', { body: { per_page: 101 } })).status, 422);
  assert.equal(api.handler(req('POST', '/contacts/search', { body: { page: 501, per_page: 100 } })).status, 422);
  assert.equal(api.handler(req('POST', '/contacts/search', { body: { sort_by_field: 'name' } })).status, 422);
  const first = api.handler(req('POST', '/contacts/search', { body: { page: 1, per_page: 100, sort_by_field: 'contact_updated_at', sort_ascending: false } })).json;
  assert.equal(first.pagination.total_pages, 3);
  assert.ok(first.contacts[0].updated_at > first.contacts[1].updated_at, 'newest change first');
  assert.equal(api.handler(req('GET', '/phone_calls/search', { query: { 'date_range[min]': 'yesterday' } })).status, 422);
  assert.equal(api.handler(req('GET', '/users/search')).json.pagination.page, '1', 'users page as text');
  assert.equal(api.handler(req('GET', '/labels')).status, 429, 'the seventh call is rate limited');
  assert.ok(Array.isArray(api.handler(req('GET', '/labels')).json), 'lists are a bare array');
});

test('the connector registers with the core and lists its streams', async () => {
  const coreApi = fakeApi();
  const inlet = core.activate(coreApi);
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', inlet);
  connector.activate(api);
  assert.ok(inlet.listConnectors().some((c) => c.type === 'source-apollo'));
  const catalog = await coreApi.invoke('inlet:discover', 'source-apollo', config);
  assert.deepEqual(catalog.streams.map((s) => s.name), STREAMS);
  assert.deepEqual(catalog.streams.filter((s) => s.sourceDefinedCursor).map((s) => s.name), ['contacts', 'calls']);
  api.dispose();
  coreApi.dispose();
});

test('without core 0.2.0 the connector says what to install', () => {
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', { apiVersion: 1, registerSource() {} });
  assert.throws(() => connector.activate(api), /0\.2\.0 or later/);
});
