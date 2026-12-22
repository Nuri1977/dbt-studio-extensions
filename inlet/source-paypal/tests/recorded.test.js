'use strict';
// End to end against recorded PayPal responses (tests/recorded/paypalApi.js):
// check, discover, a first sync of every stream into a DuckDB warehouse (with
// one rate limit answer on the way), then new and changed data and an
// incremental sync. Needs INLET_DUCKDB_NODE_API (see
// ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createPaypalApi } = require('./recorded/paypalApi');
const connector = require('../main');

const api = createPaypalApi();
const config = { client_id: api.clientId, client_secret: api.clientSecret, environment: 'live', start_date: '2025-01-01', window_days: 30, lookback_hours: 6 };

runRecordedApiSuite({
  name: 'PayPal',
  type: 'source-paypal',
  connector,
  api: { origins: { 'https://api-m.paypal.com': api.handler }, advance: api.advance },
  config,
  badConfig: { ...config, client_secret: 'wrong' },
  badMessage: /PayPal refused the client ID and secret \(they must be from the live environment\): Client Authentication failed/,
  streams: ['transactions', 'balances', 'disputes', 'invoices', 'products', 'plans', 'subscriptions'],
  // Transactions: 1,080 + the 1,320 of the sale (the March window three pages
  // of 500); the 30 that do not affect the balance are not asked for.
  first: { transactions: 2400, balances: 3, disputes: 130, invoices: 230, products: 45, plans: 12, subscriptions: 64 },
  // Transactions: the six new ones that PayPal shows, and the two in the six
  // hours before the saved cursor, read again; disputes: one changed, one new.
  second: { transactions: 8, balances: 3, disputes: 2, invoices: 232, products: 45, plans: 12, subscriptions: 65 },
  after: async ({ n, warehouse, requests }) => {
    assert.equal(await n('SELECT count(*) AS n FROM raw.transactions'), 2406);
    assert.equal(await n("SELECT count(*) AS n FROM raw.transactions WHERE event_code = 'T1107' AND amount < 0"), 98);
    assert.equal(await n("SELECT count(*) AS n FROM raw.transactions WHERE event_code = 'T1105'"), 0, 'balance_affecting_records_only=Y');
    const [t] = await warehouse("SELECT event_code, currency, amount::DOUBLE AS amount, status, payer_email, payer_name, typeof(transaction_initiation_date) AS ty, transaction_initiation_date = TIMESTAMPTZ '2025-01-01 04:00:00+00' AS at, json_extract_string(cart_info, '$.item_details[0].item_code') AS sku FROM raw.transactions WHERE transaction_id = 'RX000000000000001'");
    assert.deepEqual(t, { event_code: 'T0006', currency: 'USD', amount: 14.5, status: 'S', payer_email: 'buyer1@example.com', payer_name: 'Buyer 1', ty: 'TIMESTAMP WITH TIME ZONE', at: true, sku: 'SKU-1' });
    const [d] = await warehouse("SELECT status, dispute_state FROM raw.disputes WHERE dispute_id = 'PP-R-REC-10005'");
    assert.deepEqual(d, { status: 'RESOLVED', dispute_state: 'RESOLVED' });
    const [b] = await warehouse("SELECT account_id, total_balance::DOUBLE AS total, \"primary\" AS p FROM raw.balances WHERE currency = 'USD'");
    assert.deepEqual(b, { account_id: 'RECORDEDACCT1', total: 15230.55, p: true });
    assert.equal(await n("SELECT count(*) AS n FROM raw.plans WHERE billing_cycles IS NOT NULL"), 12, 'whole plans with Prefer: return=representation');
    const searches = requests.filter((r) => r.path === '/v1/reporting/transactions');
    for (const r of searches) assert.ok(Date.parse(r.query.get('end_date')) - Date.parse(r.query.get('start_date')) <= 31 * 86400000, 'at most 31 days per search');
    assert.ok(searches.some((r) => r.query.get('page') === '3'), 'the March window was read in three pages');
    assert.ok(requests.filter((r) => r.path === '/v1/customer/disputes' && r.query.get('page') === '2').length >= 1, 'disputes were paged');
  },
});
