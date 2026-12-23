'use strict';
// End to end against recorded Recharge responses (tests/recorded/rechargeApi.js,
// sample data written from Recharge's API reference, not captured from a real
// store): check, discover, a first sync of every stream into a DuckDB
// warehouse (with one rate limit answer on the way), then new and changed
// data and an incremental sync. Needs INLET_DUCKDB_NODE_API (see
// ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createRechargeApi } = require('./recorded/rechargeApi');
const connector = require('../main');

const api = createRechargeApi();
const config = { api_token: api.token, start_date: '2025-01-01', lookback_minutes: 10 };

runRecordedApiSuite({
  name: 'Recharge',
  type: 'source-recharge',
  connector,
  api: { origins: { 'https://api.rechargeapps.com': api.handler }, advance: api.advance },
  config,
  badConfig: { ...config, api_token: 'wrong' },
  badMessage: /Recharge refused the API token: The access token is invalid\./,
  streams: ['customers', 'addresses', 'subscriptions', 'onetimes', 'charges', 'orders', 'discounts', 'plans'],
  // Customers: the 400 updated since the start date; the 20 last updated in
  // 2024 are not asked for.
  first: { customers: 400, addresses: 450, subscriptions: 600, onetimes: 80, charges: 700, orders: 650, discounts: 30, plans: 24 },
  // The new and changed records, and in each stream the record at the saved
  // cursor, read again (the look-back).
  second: { customers: 4, addresses: 2, subscriptions: 4, onetimes: 2, charges: 5, orders: 3, discounts: 2, plans: 1 },
  after: async ({ n, warehouse, requests }) => {
    assert.equal(await n('SELECT count(*) AS n FROM raw.customers'), 402);
    const [c] = await warehouse("SELECT email, external_customer_id, typeof(updated_at) AS ty, lifetime_value, created_at = TIMESTAMPTZ '2024-12-31 00:05:00+00' AS at FROM raw.customers WHERE id = 1000");
    assert.deepEqual(c, { email: 'subscriber0@example.com', external_customer_id: '7000000', ty: 'TIMESTAMP WITH TIME ZONE', lifetime_value: 0, at: true });
    assert.equal((await warehouse('SELECT email FROM raw.customers WHERE id = 1010'))[0].email, 'changed10@example.com');
    assert.equal((await warehouse('SELECT city FROM raw.addresses WHERE id = 2005'))[0].city, 'Ohrid');
    const [s] = await warehouse("SELECT status, cancellation_reason, price, title, typeof(next_charge_scheduled_at) AS day FROM raw.subscriptions WHERE id = 4003");
    assert.deepEqual(s, { status: 'cancelled', cancellation_reason: 'Too much product', price: 49, title: 'Box 3', day: 'DATE' });
    const [ch] = await warehouse("SELECT status, total_price, total_refunds, customer_id::INTEGER AS customer_id, external_order_id, json_extract_string(line_items, '$[0].sku') AS sku FROM raw.charges WHERE id = 6001");
    assert.deepEqual(ch, { status: 'refunded', total_price: 34.22, total_refunds: 34.22, customer_id: 1001, external_order_id: '9900001', sku: 'BOX-1' });
    assert.equal(await n("SELECT count(*) AS n FROM raw.charges WHERE status = 'error' AND error_type IS NOT NULL"), 42);
    const [o] = await warehouse('SELECT charge_id::INTEGER AS charge_id, customer_email, external_order_number, total_price FROM raw.orders WHERE id = 7002');
    assert.deepEqual(o, { charge_id: 6002, customer_email: 'subscriber2@example.com', external_order_number: '1002', total_price: 46.02 });
    assert.equal((await warehouse('SELECT status FROM raw.discounts WHERE id = 9002'))[0].status, 'disabled');
    assert.equal(await n('SELECT count(*) AS n FROM raw.plans WHERE interval_unit = \'month\' AND charge_interval_frequency BETWEEN 1 AND 3'), 24);
    assert.ok(requests.every((r) => r.headers['x-recharge-version'] === '2021-11' && r.headers['x-recharge-access-token']), 'every request names API version 2021-11');
    const lists = requests.filter((r) => r.path !== '/token_information');
    assert.ok(lists.every((r) => r.query.get('limit') === '250'), 'pages of 250');
    const firsts = lists.filter((r) => !r.query.has('cursor'));
    const nexts = lists.filter((r) => r.query.has('cursor'));
    assert.ok(firsts.every((r) => r.query.get('sort_by') === 'updated_at-asc' && r.query.has('updated_at_min')), 'first pages filter and sort');
    assert.ok(nexts.length >= 8 && nexts.every((r) => [...r.query.keys()].sort().join() === 'cursor,limit'), 'next pages send only cursor and limit');
    assert.equal(firsts.find((r) => r.path === '/customers').query.get('updated_at_min'), '2025-01-01T00:00:00');
    assert.ok(nexts.some((r) => r.path === '/orders'), 'orders were paged with their next cursor');
  },
});
