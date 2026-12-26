'use strict';
// End to end against recorded Printful answers (tests/recorded/printfulApi.js,
// sample data written by hand in the shape of Printful's API reference, not
// captured from a real store): check, discover, a first sync of every stream
// into a DuckDB warehouse (with one rate limit answer on the way), then a new
// order and a second sync.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createPrintfulApi, ORIGIN } = require('./recorded/printfulApi');
const connector = require('../main');

const api = createPrintfulApi();

runRecordedApiSuite({
  name: 'Printful',
  type: 'source-printful',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config: { api_token: ` ${api.token} ` },
  badConfig: { api_token: 'wrong' },
  badMessage: /Printful refused the token \(Malformed token\)/,
  streams: ['orders', 'products'],
  first: { orders: 205, products: 3 },
  // No changed-since filter, so both streams are read whole again.
  second: { orders: 206, products: 3 },
  after: async ({ n, warehouse, requests }) => {
    assert.ok(requests.some((r) => r.path === '/orders' && r.query.get('offset') === '200'));
    assert.equal(await n('SELECT count(*) AS n FROM raw.orders'), 206);
    const [o] = await warehouse("SELECT recipient_country AS c, total AS t, json_extract(items, '$[0].quantity')::INTEGER AS q FROM raw.orders WHERE id = 7001");
    assert.deepEqual({ ...o }, { c: 'US', t: 15.5, q: 1 });
  },
});
