'use strict';
// End to end against recorded Paddle responses (tests/recorded/paddleApi.js,
// sample data written by hand in the shape of Paddle's API reference, not
// captured from a real account): check, discover, a first sync of every
// stream into a DuckDB warehouse (with one rate limit answer on the way),
// then new and changed data and an incremental sync. Needs
// INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createPaddleApi } = require('./recorded/paddleApi');
const connector = require('../main');

const api = createPaddleApi();
// The sandbox, a key pasted with spaces around it, addresses and businesses on.
const config = { environment: 'sandbox', api_key: ` ${api.apiKey} `, start_date: '2025-01-01', include_customer_details: true };
const STREAMS = ['products', 'prices', 'discounts', 'discount_groups', 'customers', 'addresses', 'businesses', 'subscriptions', 'transactions', 'adjustments', 'events', 'notification_settings'];

runRecordedApiSuite({
  name: 'Paddle',
  type: 'source-paddle',
  connector,
  api: { origins: { [api.origin]: api.handler }, advance: api.advance },
  config,
  badConfig: { ...config, api_key: 'pdl_sdbx_apikey_wrong' },
  badMessage: /Paddle \(sandbox\) refused the API key \(Invalid or revoked API key\)\. Check that it is a Paddle Billing key of the sandbox environment/,
  streams: STREAMS,
  // Every product, price, discount, discount group and customer, archived
  // ones too; each customer's addresses (450, and a second one for every
  // fourth) and businesses (every fifth); every subscription; transactions
  // changed since the start date (40 of 700 are older); every adjustment;
  // events of the last 89 days (one every 2 hours; Paddle keeps 90 days and
  // the start date is older); the three notification destinations.
  first: { products: 260, prices: 520, discounts: 230, discount_groups: 12, customers: 450, addresses: 563, businesses: 90, subscriptions: 380, transactions: 660, adjustments: 120, events: 1068, notification_settings: 3 },
  // Full refresh streams again in full (a new product, customer with one
  // address, adjustment); transactions: the one at the saved cursor, read
  // again, three new and two changed; events: the one at the cursor and four
  // new ones.
  second: { products: 261, prices: 520, discounts: 230, discount_groups: 12, customers: 451, addresses: 564, businesses: 90, subscriptions: 380, transactions: 6, adjustments: 121, events: 5, notification_settings: 3 },
  after: async ({ n, warehouse, requests }) => {
    assert.ok(requests.every((r) => r.headers.authorization === `Bearer ${api.apiKey}` || r.headers.authorization === 'Bearer pdl_sdbx_apikey_wrong'), 'the key on every request, trimmed');
    assert.ok(requests.every((r) => r.headers['paddle-version'] === '1'), 'Paddle-Version: 1 on every request');

    const [p] = await warehouse("SELECT name, type, tax_category, status, custom_data->'features'->>'seats' AS seats, typeof(updated_at) AS ty FROM raw.products WHERE id = 'pro_01h00000000000000000000005'");
    assert.deepEqual(p, { name: 'Team plan 5', type: 'standard', tax_category: 'standard', status: 'active', seats: '10', ty: 'TIMESTAMP WITH TIME ZONE' });
    assert.equal(await n("SELECT count(*) AS n FROM raw.products WHERE status = 'archived'"), 21, 'archived products are read too');
    const [pr] = await warehouse("SELECT product_id, billing_cycle_interval, billing_cycle_frequency::INTEGER AS f, trial_period_frequency::INTEGER AS trial, unit_price_amount::INTEGER AS amount, unit_price_currency_code AS cur, quantity_maximum::INTEGER AS qmax FROM raw.prices WHERE id = 'pri_01h00000000000000000000010'");
    assert.deepEqual(pr, { product_id: 'pro_01h00000000000000000000010', billing_cycle_interval: 'month', f: 1, trial: 14, amount: 2000, cur: 'EUR', qmax: 999 });
    assert.equal(await n('SELECT count(*) AS n FROM raw.prices WHERE billing_cycle_interval IS NULL'), 130, 'one-time prices have no billing cycle');
    const [d] = await warehouse("SELECT code, type, amount, currency_code, discount_group_id, restrict_to->>0 AS first FROM raw.discounts WHERE id = 'dsc_01h00000000000000000000008'");
    assert.deepEqual(d, { code: 'SAVE008', type: 'flat_per_seat', amount: '508', currency_code: 'USD', discount_group_id: null, first: 'pro_01h00000000000000000000008' });
    assert.equal(await n("SELECT count(*) AS n FROM raw.customers WHERE status = 'archived'"), 30);
    assert.equal(await n("SELECT count(*) AS n FROM raw.addresses WHERE status = 'archived'"), 57);
    const [b] = await warehouse("SELECT customer_id, name, tax_identifier, contacts->0->>'email' AS email FROM raw.businesses WHERE id = 'biz_01h00000000000000000000010'");
    assert.deepEqual(b, { customer_id: 'ctm_01h00000000000000000000010', name: 'Company 10 Ltd', tax_identifier: 'MK000000010', email: 'billing10@example.com' });
    const [s] = await warehouse("SELECT status, canceled_at IS NOT NULL AS canceled, next_billed_at IS NULL AS no_next, price_ids->>0 AS price FROM raw.subscriptions WHERE id = 'sub_01h00000000000000000000001'");
    assert.deepEqual(s, { status: 'canceled', canceled: true, no_next: true, price: 'pri_01h00000000000000000000004' }, 'the canceled subscription, read again in full');
    const [t] = await warehouse("SELECT status, subtotal::INTEGER AS subtotal, tax::INTEGER AS tax, total::INTEGER AS total, fee::INTEGER AS fee, earnings::INTEGER AS earnings, payout_totals->>'currency_code' AS payout, payments->0->>'status' AS paid, origin, invoice_number FROM raw.transactions WHERE id = 'txn_01h00000000000000000000081'");
    assert.deepEqual(t, { status: 'completed', subtotal: 4100, tax: 820, total: 4920, fee: 296, earnings: 3804, payout: 'EUR', paid: 'captured', origin: 'web', invoice_number: '2025-00081' });
    assert.equal(await n("SELECT count(*) AS n FROM raw.transactions WHERE status = 'draft' AND fee IS NULL"), 94, 'no fee before a transaction is billed');
    assert.equal(await n('SELECT count(*) AS n FROM raw.transactions'), 663);
    assert.equal(await n("SELECT count(*) AS n FROM raw.transactions WHERE id IN ('txn_01h00000000000000000000100', 'txn_01h00000000000000000000200') AND status = 'canceled'"), 2, 'changed transactions replaced');
    const [a] = await warehouse("SELECT action, status, total::INTEGER AS total, payout_totals->'chargeback_fee'->>'amount' AS cb FROM raw.adjustments WHERE id = 'adj_01h00000000000000000000002'");
    assert.deepEqual(a, { action: 'chargeback', status: 'approved', total: 1440, cb: '1500' });
    assert.equal(await n('SELECT count(*) AS n FROM raw.events'), 1072);
    const [e] = await warehouse("SELECT event_type, entity_id, data->>'status' AS st FROM raw.events WHERE event_id = 'evt_01h00000000000000000001141'");
    assert.deepEqual(e, { event_type: 'transaction.completed', entity_id: 'txn_01h00000000000000000000441', st: 'completed' });
    const [ns] = await warehouse("SELECT type, destination, active, subscribed_events->>0 AS ev FROM raw.notification_settings WHERE id = 'ntfset_01h00000000000000000000001'");
    assert.deepEqual(ns, { type: 'email', destination: 'finance@example.com', active: true, ev: 'transaction.created' });

    const txns = requests.filter((r) => r.path === '/transactions');
    assert.equal(txns[0].query.get('updated_at[GTE]'), '2025-01-01T00:00:00.000Z', 'transactions from the start date');
    assert.ok(txns.every((r) => r.query.get('order_by') === 'updated_at[ASC]' && r.query.get('per_page') === '30'));
    assert.ok(txns.filter((r) => r.query.get('after')).length >= 20, 'transactions were paged with after');
    const products = requests.filter((r) => r.path === '/products');
    assert.deepEqual(products.slice(0, 2).map((r) => [r.query.get('status'), r.query.get('per_page'), r.query.get('after')]), [['active,archived', '200', null], ['active,archived', '200', 'pro_01h00000000000000000000199']]);
    assert.ok(requests.some((r) => r.path === '/customers/ctm_01h00000000000000000000449/addresses'), 'addresses per customer');
    assert.ok(requests.filter((r) => r.path === '/adjustments').every((r) => r.query.get('per_page') === '50'));
    const events = requests.filter((r) => r.path === '/events');
    assert.ok(Math.abs(Date.parse(events[0].query.get('from')) - (Date.now() - 89 * 86400000)) < 10 * 60000, 'events from 89 days back, not the older start date');
    assert.ok(events.every((r) => r.query.get('order_by') === 'id[ASC]'));
  },
});
