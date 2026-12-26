'use strict';
// End to end against recorded Polar answers (tests/recorded/polarApi.js,
// sample data written by hand in the shape of Polar's API reference, not
// captured from a real organization): check, discover, a first sync of every
// stream into a DuckDB warehouse (with one rate limit answer on the way),
// then a new order and a second sync.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createPolarApi, ORIGIN } = require('./recorded/polarApi');
const connector = require('../main');

const api = createPolarApi();

runRecordedApiSuite({
  name: 'Polar',
  type: 'source-polar',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config: { access_token: ' polar_oat_recorded ' },
  badConfig: { access_token: 'polar_oat_wrong' },
  badMessage: /Polar refused the access token \(The access token provided is expired/,
  streams: ['products', 'customers', 'orders', 'subscriptions'],
  first: { products: 2, customers: 140, orders: 230, subscriptions: 5 },
  // No changed-since filter, so every stream is read whole again.
  second: { products: 2, customers: 140, orders: 231, subscriptions: 5 },
  after: async ({ n, warehouse, requests }) => {
    assert.ok(requests.some((r) => r.path === '/v1/orders/' && r.query.get('page') === '3'));
    assert.ok(!requests.some((r) => r.path === '/v1/customers/' && r.query.get('page') === '3'));
    assert.equal(await n('SELECT count(*) AS n FROM raw.orders'), 231);
    const [o] = await warehouse("SELECT status AS s, refunded_amount::INTEGER AS r, subscription_id AS sub FROM raw.orders WHERE id = 'ord_20'");
    assert.deepEqual({ ...o }, { s: 'refunded', r: 1500, sub: null });
    const [p] = await warehouse("SELECT json_extract(prices, '$[0].price_amount')::INTEGER AS a, is_archived AS x FROM raw.products WHERE id = 'prod_2'");
    assert.deepEqual({ ...p }, { a: 900, x: true });
  },
});
