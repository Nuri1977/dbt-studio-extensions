'use strict';
// End to end against recorded Squarespace responses
// (tests/recorded/squarespaceApi.js, sample data written by hand in the shape
// of Squarespace's developer reference, not captured from a real site): check,
// discover, a first sync of every stream into a DuckDB warehouse (with one rate
// limit answer on the way), then new data and a second sync. Needs
// INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createSquarespaceApi, ORIGIN } = require('./recorded/squarespaceApi');
const connector = require('../main');

const api = createSquarespaceApi();

runRecordedApiSuite({
  name: 'Squarespace',
  type: 'source-squarespace',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config: { api_key: ` ${api.key} `, start_date: '2024-12-01' },
  badConfig: { api_key: 'wrong', start_date: '2024-12-01' },
  badMessage: /Squarespace refused the API key \(Authorization header is invalid\)/,
  streams: ['orders', 'transactions', 'products', 'inventory', 'profiles'],
  first: { orders: 180, transactions: 120, products: 15, inventory: 30, profiles: 60 },
  second: { orders: 4, transactions: 3, products: 15, inventory: 30, profiles: 60 },
  after: async ({ n, warehouse, requests }) => {
    const [o] = await warehouse("SELECT order_number AS num, customer_email AS e, fulfillment_status AS f, subtotal, grand_total AS g, refunded_total AS r, currency, line_items->>'$[0].sku' AS sku FROM raw.orders WHERE id = 'o00030'");
    assert.deepEqual(o, { num: '1030', e: 'buyer30@example.com', f: 'PENDING', subtotal: 25, g: 32, r: 97, currency: 'USD', sku: 'SKU-0' });
    assert.equal(await n('SELECT count(*) AS n FROM raw.orders'), 182);
    assert.equal(await n('SELECT count(*) AS n FROM raw.transactions WHERE voided'), 5);
    assert.equal(await n("SELECT count(*) AS n FROM raw.inventory WHERE is_unlimited"), 2);
    const orders = requests.filter((r) => r.path === '/1.0/commerce/orders');
    assert.ok(orders.some((r) => r.query.get('cursor') && !r.query.get('modifiedAfter')), 'follows nextPageUrl alone');
  },
});
