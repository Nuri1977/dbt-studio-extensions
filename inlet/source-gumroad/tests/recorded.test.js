'use strict';
// End to end against recorded Gumroad responses (tests/recorded/gumroadApi.js,
// sample data written by hand in the shape of Gumroad's API reference, not
// captured from a real account): check, discover, a first sync of every
// stream into a DuckDB warehouse (with one rate limit answer on the way), then
// a new sale and an incremental sync.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createGumroadApi, ORIGIN } = require('./recorded/gumroadApi');
const connector = require('../main');

const DAY = 86400000;
const api = createGumroadApi();
const day = (t) => new Date(t).toISOString().slice(0, 10);
const config = { access_token: ` ${api.token} `, start_date: day(Date.now() - 90 * DAY) };

runRecordedApiSuite({
  name: 'Gumroad',
  type: 'source-gumroad',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config,
  badConfig: { ...config, access_token: 'wrong' },
  badMessage: /Gumroad refused the access token \(The access token you provided is invalid\.\)/,
  streams: ['products', 'sales', 'subscribers'],
  // Subscribers only of the membership.
  first: { products: 3, sales: 90, subscribers: 12 },
  // Sales of the day before the newest one read, and the new one.
  second: { products: 3, sales: 3, subscribers: 12 },
  after: async ({ n, warehouse, requests }) => {
    const s = requests.filter((r) => r.path === '/v2/sales');
    assert.equal(s[0].query.get('after'), config.start_date);
    assert.ok(s.some((r) => r.query.get('page_key') === '80'));
    assert.deepEqual([...new Set(requests.filter((r) => r.path.endsWith('/subscribers')).map((r) => r.path))], ['/v2/products/prod_c/subscribers']);
    assert.equal(await n('SELECT count(*) AS n FROM raw.sales'), 91);
    const [r] = await warehouse("SELECT product_name AS p, variants->>'Tier' AS t, price::INTEGER AS c FROM raw.sales WHERE id = 'sale_5'");
    assert.deepEqual(r, { p: 'Art club', t: 'Fan', c: 500 });
  },
});
