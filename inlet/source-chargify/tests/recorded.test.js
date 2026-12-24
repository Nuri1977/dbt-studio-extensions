'use strict';
// End to end against recorded Chargify (Maxio Advanced Billing) responses
// (tests/recorded/chargifyApi.js, sample data written by hand in the shape of
// Maxio's API reference, not captured from a real site): check, discover, a
// first sync of every stream into a DuckDB warehouse (with one rate limit
// answer on the way), then new data and an incremental sync.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createChargifyApi, ORIGIN } = require('./recorded/chargifyApi');
const connector = require('../main');

const DAY = 86400000;
const api = createChargifyApi();
const day = (t) => new Date(t).toISOString().slice(0, 10);
const config = { site: 'acme', api_key: ` ${api.key} `, start_date: day(Date.now() - 90 * DAY) };

runRecordedApiSuite({
  name: 'Chargify',
  type: 'source-chargify',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config,
  badConfig: { ...config, api_key: 'wrong' },
  badMessage: /Chargify \(acme\.chargify\.com\) refused the API key \(HTTP Basic: Access denied\.\)/,
  streams: ['customers', 'subscriptions', 'products', 'invoices', 'transactions'],
  first: { customers: 450, subscriptions: 300, products: 12, invoices: 180, transactions: 900 },
  second: { customers: 8, subscriptions: 6, products: 12, invoices: 4, transactions: 14 },
  after: async ({ n, warehouse, requests }) => {
    const c = requests.filter((r) => r.path === '/customers.json' && r.query.get('start_datetime'));
    assert.equal(c[0].query.get('start_datetime'), `${config.start_date} 00:00:00`);
    assert.ok(c.every((r) => r.query.get('per_page') === '200'));
    assert.equal(await n('SELECT count(*) AS n FROM raw.transactions'), 901);
    const [s] = await warehouse('SELECT state, customer_id::INTEGER AS c, product_handle AS p FROM raw.subscriptions WHERE id = 5020');
    assert.deepEqual(s, { state: 'canceled', c: 1020, p: 'plan-8' });
    assert.equal(await n('SELECT count(*) AS n FROM raw.products WHERE archived_at IS NOT NULL'), 1);
  },
});
