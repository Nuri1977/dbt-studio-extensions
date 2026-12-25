'use strict';
// End to end against recorded Clover responses (tests/recorded/cloverApi.js,
// sample data written by hand in the shape of Clover's API reference, not
// captured from a real merchant): check, discover, a first sync of every
// stream into a DuckDB warehouse (with one rate limit answer on the way), then
// new data and a second sync. Needs INLET_DUCKDB_NODE_API (see
// ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createCloverApi, ORIGIN } = require('./recorded/cloverApi');
const connector = require('../main');

const api = createCloverApi();

runRecordedApiSuite({
  name: 'Clover',
  type: 'source-clover',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config: { merchant_id: ` ${api.mid.toLowerCase()} `, api_token: ` ${api.token} `, start_date: '2024-12-01' },
  badConfig: { merchant_id: api.mid, api_token: 'wrong', start_date: '2024-12-01' },
  badMessage: /Clover \(api\.clover\.com\) refused the API token for merchant MID0000ABC123 \(401 Unauthorized\)/,
  streams: ['orders', 'payments', 'refunds', 'customers', 'items', 'categories', 'employees'],
  first: { orders: 250, payments: 200, refunds: 10, customers: 40, items: 45, categories: 6, employees: 5 },
  second: { orders: 4, payments: 3, refunds: 11, customers: 2, items: 45, categories: 6, employees: 5 },
  after: async ({ n, warehouse, requests }) => {
    const [o] = await warehouse("SELECT total, payment_state AS p, employee_id AS e, customer_ids->>'$[0]' AS c, line_items->>'$[0].name' AS li, strftime(created_at, '%Y-%m-%d %H:%M') AS t FROM raw.orders WHERE id = 'ORD000016'");
    assert.deepEqual(o, { total: 1080n, p: 'PAID', e: 'EMP1', c: 'CUS16', li: 'Item 16', t: '2025-01-03 00:00' });
    assert.equal(await n("SELECT count(*) AS n FROM raw.orders WHERE payment_state = 'OPEN'"), 16);
    assert.equal(await n("SELECT count(*) AS n FROM raw.customers WHERE email = 'guest7@example.com'"), 1);
    assert.equal(await n("SELECT count(*) AS n FROM raw.items WHERE category_ids->>'$[0]' = 'CAT2'"), 8);
    assert.equal(await n("SELECT count(*) AS n FROM raw.payments WHERE card_type = 'VISA'"), 135);
    const orders = requests.filter((r) => r.path.endsWith('/orders'));
    assert.ok(orders.some((r) => r.query.get('offset') === '200'), 'reads every page');
  },
});
