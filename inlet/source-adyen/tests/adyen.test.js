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
const { createAdyenApi, MANAGEMENT, TRANSFERS } = require('./recorded/adyenApi');

const source = () => loadConfigSource(path.join(__dirname, '..', 'connector.json'));
const config = { environment: 'test', api_key: 'k', credential_level: 'company', include_users: false, balance_platform: '', start_date: '2025-01-01', lookback_days: 3 };
const BASE_STREAMS = ['companies', 'merchant_accounts', 'stores', 'terminals', 'terminal_actions', 'company_webhooks', 'merchant_webhooks', 'payment_methods'];
const NOW = '2026-12-23T10:00:00.000Z';

// The connector's vars for a config, worked out in order as the engine does.
const varsOf = (cfg, now = NOW) => {
  const scope = { config: cfg, vars: {}, now };
  for (const [name, template] of Object.entries(definition.vars)) scope.vars[name] = expr.render(template, scope);
  return scope.vars;
};

const withApi = async (fn) => {
  const api = createAdyenApi();
  const servers = { management: await startApi(api.management), transfers: await startApi(api.transfers) };
  redirect({ [MANAGEMENT]: servers.management, [TRANSFERS]: servers.transfers });
  try {
    await fn(api, servers);
  } finally {
    await servers.management.close();
    await servers.transfers.close();
    delete process.env.INLET_HTTP_REDIRECT;
  }
};

test('the connector config has no problems', () => {
  assert.deepEqual(validateDefinition(definition), []);
});

test('the environment picks the Management API and Transfers API hosts', () => {
  assert.deepEqual(definition.spec.properties.environment.enum, ['test', 'live']);
  assert.equal(definition.requester.base, '{{ vars.management }}');
  assert.deepEqual([varsOf({}).management, varsOf({}).transfers_api], ['https://management-test.adyen.com/v3', 'https://balanceplatform-api-test.adyen.com/btl/v4']);
  const live = varsOf({ environment: 'live' });
  assert.deepEqual([live.management, live.transfers_api], ['https://management-live.adyen.com/v3', 'https://balanceplatform-api-live.adyen.com/btl/v4']);
  assert.equal(varsOf({ environment: 'odd' }).env, 'test');
});

test('sign-in: the API key as X-API-Key, trimmed; the balance platform key, or else the same key, on the Transfers API', async () => {
  assert.deepEqual(definition.requester.headers, { 'X-API-Key': '{{ vars.api_key }}' });
  assert.equal(definition.requester.auth, undefined, 'a header, so that the Transfers API streams can send their own key');
  const v = varsOf({ api_key: ' k1 ', balance_platform_api_key: '\tk2\n' });
  assert.deepEqual([v.api_key, v.bp_key], ['k1', 'k2']);
  assert.equal(varsOf({ api_key: ' k1 ', balance_platform_api_key: ' ' }).bp_key, 'k1');
  const tx = (await source().streams({ ...config, balance_platform: 'BP' })).find((s) => s.name === 'transactions');
  assert.deepEqual(tx.def.request.headers, { 'X-API-Key': '{{ vars.bp_key }}' });
  assert.equal(definition.spec.properties.api_key.secret, true);
  assert.equal(definition.spec.properties.balance_platform_api_key.secret, true);
  assert.deepEqual(definition.spec.required, ['environment', 'api_key']);
});

test('error text: detail with the error code, else detail, title or message', () => {
  const [coded, plain] = definition.requester.error;
  assert.equal(expr.render(coded, { response: { status: 422, title: 'Invalid parameters', detail: 'pageSize must be at most 100', errorCode: '702' } }), 'pageSize must be at most 100 (error code 702)');
  assert.equal(expr.render(coded, { response: { title: 'Forbidden' } }), null);
  assert.equal(expr.render(plain, { response: { title: 'Forbidden' } }), 'Forbidden');
  assert.equal(expr.render(plain, { response: { status: 401, errorCode: '000', message: 'HTTP Status Response - Unauthorized', errorType: 'security' } }), 'HTTP Status Response - Unauthorized');
  assert.equal(expr.render(plain, { response: {} }), null);
});

test('streams: company streams for a company-level credential, users and credentials when chosen, balance platform streams when one is given', async () => {
  assert.deepEqual((await source().streams(config)).map((s) => s.name), BASE_STREAMS);
  const all = await source().streams({ ...config, include_users: true, balance_platform: ' BP ' });
  assert.deepEqual(all.map((s) => s.name), [...BASE_STREAMS, 'company_users', 'merchant_users', 'company_api_credentials', 'merchant_api_credentials', 'transactions', 'transfers']);
  assert.deepEqual(all.filter((s) => s.def.incremental).map((s) => s.name), ['transactions', 'transfers']);
  const merchant = await source().streams({ ...config, credential_level: 'merchant', include_users: true });
  assert.deepEqual(merchant.map((s) => s.name), ['merchant_accounts', 'stores', 'terminals', 'merchant_webhooks', 'payment_methods', 'merchant_users', 'merchant_api_credentials']);
});

test('paging: pageNumber from 1, pageSize 100, stops at pagesTotal or a short page', async () => {
  const by = Object.fromEntries((await source().streams({ ...config, include_users: true })).map((s) => [s.name, s.def]));
  for (const name of Object.keys(by)) {
    assert.equal(by[name].paginate.type, 'page_number', name);
    assert.equal(by[name].paginate.size, 100, name);
    assert.equal(by[name].paginate.startAt, 1, name);
    assert.deepEqual(by[name].request.query, { pageNumber: '{{ page.number }}', pageSize: 100 }, name);
  }
  const stop = by.stores.paginate.stop;
  assert.equal(expr.render(stop, { response: { pagesTotal: 3 }, page: { number: 3 } }), true);
  assert.equal(expr.render(stop, { response: { pagesTotal: 3 }, page: { number: 2 } }), false);
  assert.equal(expr.render(stop, { response: { data: [] }, page: { number: 1 } }), false, 'terminal actions have no pagesTotal: only a short page stops them');
  assert.equal(by.payment_methods.request.path, '/merchants/{{ slice.parent.id | urlencode }}/paymentMethodSettings');
  assert.deepEqual(by.payment_methods.slices, { type: 'parent', stream: 'merchant_accounts' });
  assert.deepEqual(by.company_webhooks.slices, { type: 'parent', stream: 'companies' });
});

test('transactions and transfers: the balance platform, 30-day windows, next links, the start date or 90 days back, a look-back', async () => {
  const streams = await source().streams({ ...config, balance_platform: 'BP' });
  for (const name of ['transactions', 'transfers']) {
    const s = streams.find((x) => x.name === name);
    assert.equal(s.def.request.url, `{{ vars.transfers_api }}/${name}`);
    assert.deepEqual(s.def.request.query, { balancePlatform: '{{ vars.balance_platform }}', createdSince: '{{ slice.start }}', createdUntil: '{{ slice.end }}', sortOrder: 'asc', limit: 100 });
    assert.deepEqual(s.def.paginate, { type: 'next_url', url: '{{ response._links.next.href }}' });
    assert.deepEqual(s.def.slices, { type: 'time_windows', step: '30d' });
    assert.equal(s.def.dedupe, true, 'windows share their ends, and both ends are inclusive');
    assert.equal(s.def.incremental.sorted, true);
    assert.equal(expr.render(s.def.incremental.lookback, { config }), '3d');
    assert.equal(expr.render(s.def.incremental.lookback, { config: {} }), '3d');
  }
  assert.equal(streams.find((x) => x.name === 'transactions').def.incremental.cursor, 'creation_date');
  assert.equal(streams.find((x) => x.name === 'transfers').def.incremental.cursor, 'created_at');
  assert.equal(varsOf({ start_date: '2025-05-05' }).bp_start, '2025-05-05');
  assert.equal(varsOf({}).bp_start, '2026-09-24');
  assert.equal(varsOf({ balance_platform: ' BP ' }).balance_platform, 'BP');
});

test('rows: nested fields, parent IDs, lists as JSON', async () => {
  const streams = await source().streams({ ...config, include_users: true, balance_platform: 'BP' });
  const by = Object.fromEntries(streams.map((s) => [s.name, s]));
  const st = by.stores.toRow({ id: 'ST1', merchantId: 'M1', address: { city: 'Amsterdam', country: 'NL', postalCode: '1011' }, businessLineIds: ['SE1'] }, {});
  assert.deepEqual([st.merchant_id, st.city, st.country, st.postal_code, st.business_line_ids], ['M1', 'Amsterdam', 'NL', '1011', ['SE1']]);
  const t = by.terminals.toRow({ id: 'V400m-1', assignment: { companyId: 'C1', merchantId: 'M1', status: 'deployed' }, lastActivityAt: '2025-01-01T10:00:00+01:00' }, {});
  assert.deepEqual([t.company_id, t.merchant_id, t.store_id, t.assignment_status, t.last_activity_at], ['C1', 'M1', null, 'deployed', '2025-01-01T09:00:00.000Z']);
  const pm = by.payment_methods.toRow({ id: 'PM1', type: 'visa', enabled: true, countries: ['NL'] }, { slice: { parent: { id: 'M1' } } });
  assert.deepEqual([pm.merchant_id, pm.type, pm.countries], ['M1', 'visa', ['NL']]);
  const u = by.company_users.toRow({ id: 'U1', name: { firstName: 'A', lastName: 'B' }, roles: ['r'] }, { slice: { parent: { id: 'C1' } } });
  assert.deepEqual([u.company_id, u.first_name, u.last_name, u.roles], ['C1', 'A', 'B', ['r']]);
  const c = by.merchant_api_credentials.toRow({ id: 'S2-1', allowedOrigins: [{ id: 'o', domain: 'https://a.example.com' }] }, { slice: { parent: { id: 'M1' } } });
  assert.deepEqual([c.merchant_id, c.allowed_origins], ['M1', ['https://a.example.com']]);
  assert.deepEqual(by.company_api_credentials.toRow({ id: 'S2-2' }, { slice: { parent: { id: 'C1' } } }).allowed_origins, []);
  const tx = by.transactions.toRow({ id: 'EV1', amount: { value: -1000, currency: 'EUR' }, balanceAccount: { id: 'BA1' }, transfer: { id: 'T1', reference: 'r' }, creationDate: '2023-08-10T14:51:20+02:00', status: 'booked' }, {});
  assert.deepEqual([tx.amount_value, tx.amount_currency, tx.balance_account_id, tx.transfer_id, tx.creation_date], [-1000, 'EUR', 'BA1', 'T1', '2023-08-10T12:51:20.000Z']);
  const tr = by.transfers.toRow({ id: 'T1', amount: { value: 5, currency: 'USD' }, categoryData: { type: 'bank' }, createdAt: '2025-01-01T00:00:00Z' }, {});
  assert.deepEqual([tr.amount_value, tr.category_data, tr.created_at], [5, { type: 'bank' }, '2025-01-01T00:00:00.000Z']);
});

test('Test source: signed in, refused key, a merchant-level credential, bad settings', async () => {
  await withApi(async (api, servers) => {
    const cfg = { ...config, api_key: api.apiKey };
    const ok = await source().check(cfg);
    assert.equal(ok.connectionStatus.status, 'SUCCEEDED', ok.connectionStatus.message);
    assert.equal(ok.connectionStatus.message, 'Signed in to Adyen (test) as ws@Company.SampleCompanyEU (Sample Retail Europe B.V.).');
    assert.equal(servers.management.requests[0].path, '/v3/me');
    assert.equal(servers.management.requests[0].headers['x-api-key'], api.apiKey);
    const refused = await source().check({ ...cfg, api_key: 'nope' });
    assert.equal(refused.connectionStatus.status, 'FAILED');
    assert.match(refused.connectionStatus.message, /^Adyen \(test\) refused the API key \(Not allowed \(error code 00_401\)\)\. Check that it is the key of an API credential in the test Customer Area; test and live keys are different\.$/);
    const merchantKey = await source().check({ ...cfg, api_key: api.merchantKey });
    assert.equal(merchantKey.connectionStatus.status, 'FAILED');
    assert.match(merchantKey.connectionStatus.message, /ws_100@Company\.SampleCompanyEU is a merchant-level API credential: set Credential level to merchant/);
    const merchantOk = await source().check({ ...cfg, api_key: api.merchantKey, credential_level: 'merchant' });
    assert.equal(merchantOk.connectionStatus.status, 'SUCCEEDED', merchantOk.connectionStatus.message);
    const noKey = await source().check({ ...cfg, api_key: ' ' });
    assert.match(noKey.connectionStatus.message, /Paste the API key of an Adyen Management API credential/);
  });
});

test('the recorded API answers like Adyen: the key, page sizes, 204 for no webhooks, windows and cursors', () => {
  const api = createAdyenApi();
  const req = (p, q = {}, key = api.apiKey) => ({ method: 'GET', path: p, query: new URLSearchParams(q), headers: { 'x-api-key': key } });
  assert.equal(api.management(req('/v3/merchants', {}, 'nope')).status, 401);
  const first = api.management(req('/v3/merchants', { pageNumber: '1', pageSize: '100' }));
  assert.deepEqual([first.json.data.length, first.json.itemsTotal, first.json.pagesTotal], [100, 120, 2]);
  assert.match(first.json._links.next.href, /pageNumber=2&pageSize=100$/);
  assert.equal(api.management(req('/v3/merchants', { pageNumber: '2', pageSize: '100' })).json._links.next, undefined);
  assert.equal(api.management(req('/v3/merchants', {})).json.data.length, 10, '10 a page by default');
  assert.equal(api.management(req('/v3/stores', { pageSize: '500' })).status, 422);
  assert.equal(api.management(req('/v3/merchants/SampleMerchant002/webhooks')).status, 204);
  assert.equal(api.management(req('/v3/companies', {}, api.merchantKey)).status, 403);
  assert.equal(api.management(req('/v3/me')).status, 429, 'the seventh request is rate limited');
  const tx = (q) => api.transfers({ method: 'GET', path: '/btl/v4/transactions', query: new URLSearchParams(q), headers: { 'x-api-key': api.bpKey } });
  assert.equal(tx({ balancePlatform: api.balancePlatform }).status, 422, 'createdSince and createdUntil are needed');
  const page = tx({ balancePlatform: api.balancePlatform, createdSince: '2020-01-01T00:00:00Z', createdUntil: new Date().toISOString(), limit: '100' });
  assert.equal(page.json.data.length, 100);
  assert.match(page.json._links.next.href, /^https:\/\/balanceplatform-api-test\.adyen\.com\/btl\/v4\/transactions\?.*cursor=/);
  const transfers = api.transfers({ method: 'GET', path: '/btl/v4/transfers', query: new URLSearchParams({ balancePlatform: api.balancePlatform, createdSince: '2020-01-01T00:00:00Z', createdUntil: '2021-01-01T00:00:00Z' }), headers: { 'x-api-key': api.bpKey } });
  assert.equal(transfers.status, 422, 'transfers at most 6 months at a time');
});

test('the connector registers with the core and lists its streams', async () => {
  const coreApi = fakeApi();
  const inlet = core.activate(coreApi);
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', inlet);
  connector.activate(api);
  assert.ok(inlet.listConnectors().some((c) => c.type === 'source-adyen'));
  const catalog = await coreApi.invoke('inlet:discover', 'source-adyen', { ...config, balance_platform: 'BP' });
  assert.deepEqual(catalog.streams.map((s) => s.name), [...BASE_STREAMS, 'transactions', 'transfers']);
  assert.deepEqual(catalog.streams.filter((s) => s.sourceDefinedCursor).map((s) => s.name), ['transactions', 'transfers']);
  api.dispose();
  coreApi.dispose();
});

test('without core 0.2.0 the connector says what to install', () => {
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', { apiVersion: 1, registerSource() {} });
  assert.throws(() => connector.activate(api), /0\.2\.0 or later/);
});
