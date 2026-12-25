'use strict';
// End to end against recorded ShipBob responses (tests/recorded/shipbobApi.js,
// sample data written by hand in the shape of ShipBob's developer reference,
// not captured from a real account): check, discover, a first sync of every
// stream into a DuckDB warehouse (with one rate limit answer on the way), then
// an order that shipped, a new order and an incremental sync.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createShipBobApi, ORIGIN } = require('./recorded/shipbobApi');
const connector = require('../main');

const DAY = 86400000;
const api = createShipBobApi();
const day = (t) => new Date(t).toISOString().slice(0, 10);
const config = { access_token: ` ${api.token} `, start_date: day(Date.now() - 90 * DAY) };

runRecordedApiSuite({
  name: 'ShipBob',
  type: 'source-shipbob',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config,
  badConfig: { ...config, access_token: 'wrong' },
  badMessage: /ShipBob refused the access token \(The access token is not valid\)/,
  streams: ['orders', 'products', 'inventory', 'fulfillment_centers', 'channels'],
  first: { orders: 300, products: 40, inventory: 40, fulfillment_centers: 3, channels: 2 },
  // Made from seven days before the newest order read (the look-back): 29
  // orders, the one that shipped among them, and the new one.
  second: { orders: 30, products: 40, inventory: 40, fulfillment_centers: 3, channels: 2 },
  after: async ({ n, warehouse, requests }) => {
    const o = requests.filter((r) => r.path === '/1.0/order');
    assert.equal(Date.parse(o[0].query.get('StartDate')), Date.parse(config.start_date));
    assert.ok(o.some((r) => r.query.get('Page') === '2'));
    assert.equal(await n('SELECT count(*) AS n FROM raw.orders'), 301);
    const [r] = await warehouse('SELECT status AS s, CAST(channel_id AS INTEGER) AS c FROM raw.orders WHERE id = 70279');
    assert.deepEqual(r, { s: 'Completed', c: 11 });
  },
});
