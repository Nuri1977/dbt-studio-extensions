'use strict';
// End to end against recorded Recurly responses (tests/recorded/recurlyApi.js):
// check, discover, a first sync of every stream into a DuckDB warehouse (with
// one rate limit answer on the way), then new and changed data and an
// incremental sync. Needs INLET_DUCKDB_NODE_API (see
// ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createRecurlyApi } = require('./recorded/recurlyApi');
const connector = require('../main');

const api = createRecurlyApi();
const config = { api_key: api.apiKey, region: 'us', start_date: '2025-01-01', include_line_items: true };

runRecordedApiSuite({
  name: 'Recurly',
  type: 'source-recurly',
  connector,
  api: { origins: { 'https://v3.recurly.com': api.handler }, advance: api.advance },
  config,
  badConfig: { ...config, api_key: 'wrong' },
  badMessage: /Recurly refused the API key \(us data center\): The API key provided is invalid/,
  streams: ['accounts', 'subscriptions', 'invoices', 'line_items', 'transactions', 'plans', 'add_ons', 'coupons', 'credit_payments'],
  // Accounts: the 360 changed since the start date (9 of them closed); the
  // 30 last changed in 2024 are not asked for.
  first: { accounts: 360, subscriptions: 320, invoices: 600, line_items: 720, transactions: 650, plans: 8, add_ons: 6, coupons: 10, credit_payments: 40 },
  // The new and changed records, and in each stream the record at the saved
  // cursor, read again (begin_time is inclusive).
  second: { accounts: 5, subscriptions: 2, invoices: 5, line_items: 4, transactions: 3, plans: 2, add_ons: 1, coupons: 2, credit_payments: 2 },
  after: async ({ n, warehouse, requests }) => {
    assert.equal(await n('SELECT count(*) AS n FROM raw.accounts'), 362);
    assert.equal(await n("SELECT count(*) AS n FROM raw.accounts WHERE state = 'inactive' AND deleted_at IS NOT NULL"), 10, 'closed accounts');
    const [a] = await warehouse("SELECT code, email, typeof(updated_at) AS ty, created_at = TIMESTAMPTZ '2024-12-31 10:05:00+00' AS at, json_extract_string(address, '$.city') AS city, json_extract_string(billing_info, '$.payment_method.last_four') AS last4 FROM raw.accounts WHERE id = 'acct000000001'");
    assert.deepEqual(a, { code: 'customer-1', email: 'customer1@example.com', ty: 'TIMESTAMP WITH TIME ZONE', at: true, city: 'Skopje', last4: '1111' });
    assert.equal((await warehouse("SELECT email FROM raw.accounts WHERE code = 'customer-10'"))[0].email, 'changed10@example.com');
    const [s] = await warehouse("SELECT state, account_code, plan_code, unit_amount::DOUBLE AS unit, quantity::INTEGER AS q FROM raw.subscriptions WHERE id = 'sub0000000002'");
    assert.deepEqual(s, { state: 'canceled', account_code: 'customer-2', plan_code: 'plan-2', unit: 39.99, q: 3 });
    const [i] = await warehouse("SELECT state, balance::DOUBLE AS balance, total::DOUBLE AS total, account_code, json_extract_string(subscription_ids, '$[0]') AS sub FROM raw.invoices WHERE number = '1011'");
    assert.deepEqual(i, { state: 'paid', balance: 0, total: 70.79, account_code: 'customer-11', sub: 'sub0000000011' });
    assert.equal(await n("SELECT count(*) AS n FROM raw.line_items WHERE add_on_code = 'seats'"), 120);
    assert.equal((await warehouse("SELECT card_type, invoice_number, payment_gateway_type FROM raw.transactions WHERE id = 'txn0000000001'"))[0].invoice_number, '1001');
    assert.equal((await warehouse("SELECT name FROM raw.plans WHERE code = 'plan-2'"))[0].name, 'Plan 2 (2026)');
    assert.equal((await warehouse("SELECT discount_type FROM raw.coupons WHERE code = 'welcome10'"))[0].discount_type, 'percent');
    const lists = requests.filter((r) => r.path !== '/sites');
    assert.ok(lists.every((r) => r.headers.accept === 'application/vnd.recurly.v2021-02-25+json'), 'the API version in the Accept header on every request');
    assert.ok(lists.every((r) => r.query.get('sort') === 'updated_at' && r.query.get('order') === 'asc' && r.query.get('limit') === '200'), 'sorted by updated_at, oldest first, 200 to a page');
    assert.equal(lists.find((r) => r.path === '/accounts').query.get('begin_time'), '2025-01-01T00:00:00.000Z');
    assert.ok(lists.some((r) => r.path === '/line_items' && r.query.has('cursor')), 'line items were paged with next');
    assert.ok(requests.some((r) => r.path === '/sites'), 'Test source reads the site');
  },
});
