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
const { createPaddleApi, LIVE, SANDBOX } = require('./recorded/paddleApi');

const source = () => loadConfigSource(path.join(__dirname, '..', 'connector.json'));
const config = { environment: 'live', api_key: 'pdl_live_apikey_x', start_date: '2025-01-01', include_customer_details: false };
const STREAMS = ['products', 'prices', 'discounts', 'discount_groups', 'customers', 'subscriptions', 'transactions', 'adjustments', 'events', 'notification_settings'];
const ALL = ['products', 'prices', 'discounts', 'discount_groups', 'customers', 'addresses', 'businesses', 'subscriptions', 'transactions', 'adjustments', 'events', 'notification_settings'];
const NOW = '2026-12-23T10:00:00.000Z';

// The connector's vars for a config, worked out in order as the engine does.
const varsOf = (cfg, now = NOW) => {
  const scope = { config: cfg, vars: {}, now };
  for (const [name, template] of Object.entries(definition.vars)) scope.vars[name] = expr.render(template, scope);
  return scope.vars;
};

const withApi = async (origin, fn) => {
  const api = createPaddleApi({ origin });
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

test('the environment picks the API host: live or sandbox', () => {
  assert.deepEqual(definition.spec.properties.environment.enum, ['live', 'sandbox']);
  assert.equal(definition.requester.base, 'https://{{ vars.host }}');
  assert.equal(varsOf({ environment: 'live' }).host, 'api.paddle.com');
  assert.equal(varsOf({ environment: 'sandbox' }).host, 'sandbox-api.paddle.com');
  assert.equal(varsOf({}).host, 'api.paddle.com', 'live when not set');
  assert.equal(`https://${varsOf({ environment: 'sandbox' }).host}`, SANDBOX);
  assert.equal(`https://${varsOf({}).host}`, LIVE);
});

test('sign-in: the API key as a Bearer token, trimmed, a secret; Paddle-Version 1', () => {
  assert.deepEqual(definition.requester.auth, { type: 'bearer', token: '{{ vars.api_key }}' });
  assert.deepEqual(definition.requester.headers, { 'Paddle-Version': '1' });
  assert.equal(varsOf({ api_key: ' pdl_live_apikey_k \n' }).api_key, 'pdl_live_apikey_k');
  assert.equal(definition.spec.properties.api_key.secret, true);
  assert.deepEqual(definition.spec.required, ['environment', 'api_key']);
});

test('settings problems: no key, or a key of the other environment', () => {
  const failing = (cfg) => {
    const vars = varsOf(cfg);
    return definition.assert.filter((a) => expr.truthy(expr.render(a.when, { config: cfg, vars }))).map((a) => a.message);
  };
  assert.match(failing({ environment: 'live', api_key: ' ' })[0], /Paste a Paddle API key/);
  assert.match(failing({ environment: 'live', api_key: 'pdl_sdbx_apikey_abc' })[0], /sandbox API key/);
  assert.match(failing({ environment: 'sandbox', api_key: 'pdl_live_apikey_abc' })[0], /live API key/);
  assert.deepEqual(failing({ environment: 'sandbox', api_key: 'pdl_sdbx_apikey_abc' }), []);
  assert.deepEqual(failing({ environment: 'live', api_key: 'a'.repeat(50) }), [], 'a legacy key without a prefix is taken in either');
});

test('error text: the detail, with the fields of a validation error', () => {
  const [withFields, detail, code] = definition.requester.error;
  const body = { error: { type: 'request_error', code: 'bad_request', detail: 'Invalid request.', errors: [{ field: 'per_page', message: 'must be a number' }, { field: 'order_by', message: 'is not allowed' }] } };
  assert.equal(expr.render(withFields, { response: body }), 'Invalid request. (must be a number; is not allowed)');
  assert.equal(expr.render(withFields, { response: { error: { detail: 'Invalid or revoked API key.' } } }), null);
  assert.equal(expr.render(detail, { response: { error: { detail: 'Invalid or revoked API key.' } } }), 'Invalid or revoked API key.');
  assert.equal(expr.render(code, { response: { error: { code: 'forbidden' } } }), 'forbidden');
  assert.equal(expr.render(detail, { response: {} }), null);
});

test('streams: addresses and businesses only when chosen; transactions and events incremental', async () => {
  assert.deepEqual((await source().streams(config)).map((s) => s.name), STREAMS);
  const streams = await source().streams({ ...config, include_customer_details: true });
  assert.deepEqual(streams.map((s) => s.name), ALL);
  assert.deepEqual(streams.filter((s) => s.def.incremental).map((s) => s.name), ['transactions', 'events']);
  const by = Object.fromEntries(streams.map((s) => [s.name, s.def]));
  assert.equal(by.transactions.incremental.cursor, 'updated_at');
  assert.equal(by.transactions.incremental.sorted, true, 'asked for oldest change first');
  assert.equal(by.events.incremental.cursor, 'occurred_at');
  assert.equal(by.events.primaryKey, 'event_id');
  for (const name of ['addresses', 'businesses']) {
    assert.deepEqual(by[name].slices, { type: 'parent', stream: 'customers' });
    assert.equal(expr.render(by[name].request.path, { slice: { parent: { id: 'ctm_1' } } }), `/customers/ctm_1/${name}`);
    assert.equal(by[name].request.query.status, 'active,archived');
  }
});

test('transactions: changed since the start date, oldest change first, 30 a page', async () => {
  const t = (await source().streams(config)).find((s) => s.name === 'transactions').def;
  assert.deepEqual(t.request.query, { per_page: 30, order_by: 'updated_at[ASC]', 'updated_at[GTE]': '{{ start | iso }}' });
  assert.equal(expr.render(t.request.query['updated_at[GTE]'], { start: '2025-01-01' }), '2025-01-01T00:00:00.000Z');
  assert.equal(expr.render(t.request.query['updated_at[GTE]'], { start: null }), null, 'no start date: every transaction');
  assert.equal(expr.render(t.incremental.start, { config }), '2025-01-01');
});

test('events: from the start date or the saved cursor, never more than 89 days back', async () => {
  const e = (await source().streams(config)).find((s) => s.name === 'events').def;
  const vars = varsOf(config);
  assert.equal(vars.events_floor, '2026-09-25T10:00:00.000Z');
  assert.equal(expr.render(e.request.query.from, { start: '2025-01-01', vars }), '2026-09-25T10:00:00.000Z');
  assert.equal(expr.render(e.request.query.from, { start: '2026-12-01T08:00:00.123Z', vars }), '2026-12-01T08:00:00.123Z');
  assert.equal(expr.render(e.incremental.start, { config: {}, vars }), vars.events_floor, 'no start date: the last 89 days');
  assert.equal(e.request.query.order_by, 'id[ASC]');
});

test('paging: the next link until has_more is false; the most per page for each list', async () => {
  const streams = await source().streams({ ...config, include_customer_details: true });
  const by = Object.fromEntries(streams.map((s) => [s.name, s.def]));
  for (const s of streams) {
    assert.deepEqual(s.def.paginate, { type: 'next_url', url: '{{ response.meta.pagination.next }}', stop: '{{ not response.meta.pagination.has_more }}' }, s.name);
  }
  assert.equal(expr.render(by.products.paginate.stop, { response: { meta: { pagination: { has_more: false, next: 'https://api.paddle.com/products?after=pro_1' } } } }), true, 'Paddle sends next even on the last page');
  assert.equal(by.products.request.query.per_page, 200);
  assert.equal(by.transactions.request.query.per_page, 30);
  assert.equal(by.adjustments.request.query.per_page, 50);
  for (const name of ['products', 'prices', 'discounts', 'customers']) assert.equal(by[name].request.query.status, 'active,archived', `${name}: archived ones too`);
  assert.equal(by.subscriptions.request.query.status, 'active,canceled,past_due,paused,trialing');
});

test('rows: amounts as whole numbers, nested fields, lists of IDs', async () => {
  const streams = await source().streams({ ...config, include_customer_details: true });
  const by = Object.fromEntries(streams.map((s) => [s.name, s]));
  const p = by.prices.toRow({ id: 'pri_1', product_id: 'pro_1', billing_cycle: null, unit_price: { amount: '1999', currency_code: 'EUR' }, quantity: { minimum: 1, maximum: 10 }, created_at: '2025-01-01T00:00:00Z' }, {});
  assert.deepEqual([p.billing_cycle_interval, p.unit_price_amount, p.unit_price_currency_code, p.quantity_maximum, p.created_at], [null, 1999, 'EUR', 10, '2025-01-01T00:00:00.000Z']);
  const t = by.transactions.toRow({ id: 'txn_1', status: 'draft', details: { totals: { subtotal: '1000', tax: '200', total: '1200', grand_total: '1200', discount: '0', fee: null, earnings: null }, payout_totals: null }, checkout: { url: 'https://example.com/pay' }, billing_period: { starts_at: '2025-01-01T00:00:00Z', ends_at: '2025-02-01T00:00:00Z' } }, {});
  assert.deepEqual([t.subtotal, t.tax, t.total, t.fee, t.earnings, t.payout_totals, t.checkout_url, t.billing_period_ends_at], [1000, 200, 1200, null, null, null, 'https://example.com/pay', '2025-02-01T00:00:00.000Z']);
  const s = by.subscriptions.toRow({ id: 'sub_1', items: [{ price: { id: 'pri_1' } }, { price: { id: 'pri_2' } }], scheduled_change: { action: 'cancel', effective_at: '2025-03-01T00:00:00Z' }, discount: { id: 'dsc_1' } }, {});
  assert.deepEqual([s.price_ids, s.scheduled_change_action, s.discount_id], [['pri_1', 'pri_2'], 'cancel', 'dsc_1']);
  assert.deepEqual(by.subscriptions.toRow({ id: 'sub_2' }, {}).price_ids, []);
  const e = by.events.toRow({ event_id: 'evt_1', event_type: 'customer.created', occurred_at: '2025-01-01T00:00:00.5Z', data: { id: 'ctm_1' } }, {});
  assert.deepEqual([e.event_id, e.entity_id, e.data], ['evt_1', 'ctm_1', { id: 'ctm_1' }]);
  const n = by.notification_settings.toRow({ id: 'ntfset_1', subscribed_events: [{ name: 'a.b' }], endpoint_secret_key: 'pdl_ntfset_secret' }, {});
  assert.deepEqual(n.subscribed_events, ['a.b']);
  assert.equal(Object.values(n).includes('pdl_ntfset_secret'), false, 'the endpoint secret key is never read into a table');
  const a = by.adjustments.toRow({ id: 'adj_1', totals: { total: '500', tax: '100' } }, {});
  assert.deepEqual([a.total, a.tax], [500, 100]);
});

test('Test source: signed in (live and sandbox), refused key and bad settings', async () => {
  await withApi(SANDBOX, async (api, server) => {
    const cfg = { environment: 'sandbox', api_key: api.apiKey };
    const ok = await source().check(cfg);
    assert.equal(ok.connectionStatus.status, 'SUCCEEDED', ok.connectionStatus.message);
    assert.equal(ok.connectionStatus.message, 'Paddle (sandbox) accepted the API key.');
    assert.equal(server.requests[0].path, '/event-types');
    assert.equal(server.requests[0].headers.authorization, `Bearer ${api.apiKey}`);
    assert.equal(server.requests[0].headers['paddle-version'], '1');
    const refused = await source().check({ ...cfg, api_key: 'pdl_sdbx_apikey_nope' });
    assert.equal(refused.connectionStatus.status, 'FAILED');
    assert.equal(refused.connectionStatus.message, 'Paddle (sandbox) refused the API key (Invalid or revoked API key). Check that it is a Paddle Billing key of the sandbox environment and has not been revoked or expired.');
    const wrongEnv = await source().check({ environment: 'live', api_key: api.apiKey });
    assert.match(wrongEnv.connectionStatus.message, /This is a sandbox API key/);
    const none = await source().check({ ...cfg, api_key: '' });
    assert.match(none.connectionStatus.message, /Paste a Paddle API key/);
  });
  await withApi(LIVE, async (api, server) => {
    const ok = await source().check({ environment: 'live', api_key: 'pdl_live_apikey_unknown' });
    assert.equal(ok.connectionStatus.status, 'FAILED', 'the recorded API knows one key');
    assert.equal(server.requests[0].path, '/event-types', 'live goes to api.paddle.com');
  });
});

test('the recorded API answers like Paddle: Bearer key, per_page limits, after, next on the last page, 90 days of events', () => {
  const api = createPaddleApi();
  const req = (p, q = {}, headers = { authorization: `Bearer ${api.apiKey}`, 'paddle-version': '1' }) => ({ method: 'GET', path: p, query: new URLSearchParams(q), headers });
  assert.equal(api.handler(req('/products', {}, {})).json.error.code, 'authentication_missing');
  assert.equal(api.handler(req('/products', {}, { authorization: 'Bearer nope' })).status, 403);
  const first = api.handler(req('/products', { per_page: '500', order_by: 'id[ASC]' }));
  assert.equal(first.json.data.length, 200, 'per_page is cut to 200');
  assert.equal(first.json.meta.pagination.per_page, 200);
  assert.equal(first.json.data.filter((p) => p.status === 'archived').length, 0, 'active only by default');
  const second = api.handler(req('/products', Object.fromEntries(new URL(first.json.meta.pagination.next).searchParams)));
  assert.equal(second.json.meta.pagination.has_more, false);
  assert.ok(second.json.meta.pagination.next, 'next even on the last page');
  assert.equal(api.handler(req('/transactions', { per_page: '100' })).json.data.length, 30, 'at most 30 transactions');
  assert.equal(api.handler(req('/customers', { order_by: 'updated_at[ASC]' })).status, 400, 'customers order by id only');
  const ev = api.handler(req('/events', { per_page: '200', from: '2020-01-01T00:00:00Z' }));
  assert.ok(ev.json.meta.pagination.estimated_total < 1140, 'events older than 90 days are gone');
  api.handler(req('/event-types'));
  assert.equal(api.handler(req('/event-types')).status, 429, 'the seventh request is rate limited');
});

test('the connector registers with the core and lists its streams', async () => {
  const coreApi = fakeApi();
  const inlet = core.activate(coreApi);
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', inlet);
  connector.activate(api);
  assert.ok(inlet.listConnectors().some((c) => c.type === 'source-paddle'));
  const catalog = await coreApi.invoke('inlet:discover', 'source-paddle', { ...config, include_customer_details: true });
  assert.deepEqual(catalog.streams.map((s) => s.name), ALL);
  assert.deepEqual(catalog.streams.filter((s) => s.sourceDefinedCursor).map((s) => s.name), ['transactions', 'events']);
  api.dispose();
  coreApi.dispose();
});

test('without core 0.2.0 the connector says what to install', () => {
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', { apiVersion: 1, registerSource() {} });
  assert.throws(() => connector.activate(api), /0\.2\.0 or later/);
});
