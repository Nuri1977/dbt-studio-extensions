'use strict';
// End to end against recorded Lemon Squeezy responses
// (tests/recorded/lemonSqueezyApi.js, sample data written by hand in the
// shape of Lemon Squeezy's API reference, not captured from a real store):
// check, discover, a first sync of every stream into a DuckDB warehouse (with
// one rate limit answer on the way), then a new order and a second sync.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createLemonSqueezyApi, ORIGIN } = require('./recorded/lemonSqueezyApi');
const connector = require('../main');

const api = createLemonSqueezyApi();
const config = { api_key: ` Bearer ${api.key} ` };
const all = { stores: 1, products: 3, variants: 4, customers: 150, orders: 220, order_items: 220, subscriptions: 15, subscription_invoices: 45, discounts: 1, license_keys: 30 };

runRecordedApiSuite({
  name: 'Lemon Squeezy',
  type: 'source-lemon-squeezy',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config,
  badConfig: { api_key: 'wrong' },
  badMessage: /Lemon Squeezy refused the API key \(Unauthenticated\.\)/,
  streams: Object.keys(all),
  first: all,
  // The API has no change filter: every stream is read again, with the new order.
  second: { ...all, orders: 221, order_items: 221 },
  after: async ({ n, warehouse, requests }) => {
    const o = requests.filter((r) => r.path === '/v1/orders');
    assert.ok(o.every((r) => r.query.get('page[size]') === '100'));
    assert.ok(o.some((r) => r.query.get('page[number]') === '3'));
    assert.equal(await n('SELECT count(*) AS n FROM raw.orders WHERE refunded'), 9);
    const [r] = await warehouse("SELECT customer_id::INTEGER AS c, total::INTEGER AS t, first_order_item->>'variant_id' AS v FROM raw.orders WHERE id = '5004'");
    assert.deepEqual(r, { c: 1004, t: 4500, v: '21' });
  },
});
