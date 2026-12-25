'use strict';
// End to end against recorded Ecwid answers (tests/recorded/ecwidApi.js,
// sample data written by hand in the shape of Ecwid's API reference, not
// captured from a real store): check, discover, a first sync of every stream
// into a DuckDB warehouse (with one rate limit answer on the way), then a new
// order and an incremental sync.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createEcwidApi, ORIGIN } = require('./recorded/ecwidApi');
const connector = require('../main');

const api = createEcwidApi();

runRecordedApiSuite({
  name: 'Ecwid',
  type: 'source-ecwid',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config: { store_id: ` ${api.store} `, secret_token: ` ${api.token} ` },
  badConfig: { store_id: api.store, secret_token: 'wrong' },
  badMessage: /Ecwid refused the secret token \(Invalid access token\)/,
  streams: ['orders', 'products', 'customers', 'categories', 'discount_coupons'],
  first: { orders: 130, products: 4, customers: 50, categories: 1, discount_coupons: 1 },
  // Orders and products changed after an hour before the last one read (the
  // last one again, and the new order); the rest whole.
  second: { orders: 2, products: 1, customers: 50, categories: 1, discount_coupons: 1 },
  after: async ({ n, warehouse, requests }) => {
    assert.ok(requests.some((r) => r.path === `/api/v3/${api.store}/orders` && r.query.get('offset') === '100'));
    assert.equal(await n('SELECT count(*) AS n FROM raw.orders'), 131);
    const [o] = await warehouse("SELECT order_number::INTEGER AS n, payment_status AS p, customer_id::INTEGER AS c FROM raw.orders WHERE id = 'ORD14'");
    assert.deepEqual(o, { n: 1014, p: 'AWAITING_PAYMENT', c: 514 });
  },
});
