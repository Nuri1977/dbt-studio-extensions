'use strict';
// End to end against recorded Lightspeed Retail (X-Series) responses
// (tests/recorded/lightspeedApi.js, sample data written by hand in the shape
// of Lightspeed's X-Series API reference, not captured from a real store):
// check, discover, a first sync of every stream into a DuckDB warehouse (with
// one rate limit answer on the way), then new data and a second sync. Needs
// INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createLightspeedApi, ORIGIN } = require('./recorded/lightspeedApi');
const connector = require('../main');

const api = createLightspeedApi();

runRecordedApiSuite({
  name: 'Lightspeed',
  type: 'source-lightspeed',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config: { domain_prefix: ' https://ACME.retail.lightspeed.app/ ', token: ` ${api.token} ` },
  badConfig: { domain_prefix: 'acme', token: 'wrong' },
  badMessage: /Lightspeed \(acme\.retail\.lightspeed\.app\) refused the token \(Unauthorized\)/,
  streams: ['sales', 'products', 'customers', 'inventory', 'outlets', 'users'],
  first: { sales: 320, products: 90, customers: 70, inventory: 180, outlets: 2, users: 4 },
  second: { sales: 3, products: 1, customers: 1, inventory: 0, outlets: 0, users: 0 },
  after: async ({ n, warehouse, requests }) => {
    const [s] = await warehouse("SELECT outlet_id AS o, customer_id AS c, invoice_number AS i, status, total_price AS t, line_items->>'$[0].product_id' AS p, strftime(sale_date, '%Y-%m-%d %H:%M') AS d FROM raw.sales WHERE id = 'sal-75'");
    assert.deepEqual(s, { o: 'out-1', c: 'cus-5', i: '5075', status: 'VOIDED', t: 23, p: 'prd-75', d: '2025-01-02 13:30' });
    assert.equal(await n('SELECT price_excluding_tax AS n FROM raw.products WHERE id = \'prd-4\''), 99);
    assert.equal(await n('SELECT count(*) AS n FROM raw.customers WHERE deleted_at IS NOT NULL'), 1);
    assert.equal(await n("SELECT count(*) AS n FROM raw.inventory WHERE outlet_id = 'out-1'"), 90);
    const sales = requests.filter((r) => r.path === '/api/2.0/sales');
    assert.ok(sales.length >= 2 && sales.some((r) => Number(r.query.get('after')) > 0), 'pages by version');
  },
});
