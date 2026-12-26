'use strict';
// End to end against recorded Big Cartel answers (tests/recorded/bigCartelApi.js,
// sample data written by hand in the shape of Big Cartel's API documentation,
// not captured from a real store): check, discover, a first sync of every
// stream into a DuckDB warehouse (with one rate limit answer on the way), then
// a changed and a new order and a second sync.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createBigCartelApi, ORIGIN } = require('./recorded/bigCartelApi');
const connector = require('../main');

const api = createBigCartelApi();

runRecordedApiSuite({
  name: 'Big Cartel',
  type: 'source-big-cartel',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config: { account_id: ' 4242 ', access_token: ' bc_recorded_token ' },
  badConfig: { account_id: '4242', access_token: 'wrong' },
  badMessage: /Big Cartel refused the access token \(Invalid access token\)/,
  streams: ['orders', 'products', 'categories'],
  first: { orders: 215, products: 1, categories: 1 },
  // Orders from an hour before the last saved change: the last two of the
  // first sync again, and the changed and the new one.
  second: { orders: 4, products: 1, categories: 1 },
  after: async ({ n, warehouse, requests }) => {
    assert.ok(requests.some((r) => r.path === '/v1/accounts/4242/orders' && r.query.get('page[offset]') === '200'));
    assert.equal(await n('SELECT count(*) AS n FROM raw.orders'), 216);
    const [o] = await warehouse("SELECT shipping_status AS s, total AS t, currency AS c, customer_email AS e FROM raw.orders WHERE id = 'ORD1006'");
    assert.deepEqual({ ...o }, { s: 'shipped', t: 33.5, c: 'USD', e: 'buyer6@mail.example' });
  },
});
