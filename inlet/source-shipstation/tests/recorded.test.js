'use strict';
// End to end against recorded ShipStation responses (tests/recorded/shipstationApi.js,
// sample data written by hand in the shape of ShipStation's API documentation,
// not captured from a real account): check, discover, a first sync of every
// stream into a DuckDB warehouse (with one rate limit answer on the way), then
// a changed order, a new order, a new shipment and an incremental sync.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createShipStationApi, ORIGIN } = require('./recorded/shipstationApi');
const { pacific } = require('../hooks');
const connector = require('../main');

const DAY = 86400000;
const api = createShipStationApi();
const day = (t) => new Date(t).toISOString().slice(0, 10);
const config = { api_key: ` ${api.key}`, api_secret: api.secret, start_date: day(Date.now() - 90 * DAY) };

runRecordedApiSuite({
  name: 'ShipStation',
  type: 'source-shipstation',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config,
  badConfig: { ...config, api_secret: 'wrong' },
  badMessage: /ShipStation refused the API key and secret \(401 Unauthorized/,
  streams: ['orders', 'shipments', 'stores', 'carriers', 'warehouses'],
  first: { orders: 120, shipments: 60, stores: 3, carriers: 4, warehouses: 2 },
  // Changed since a day before the newest change read: the three newest
  // orders, the changed one and the new one; two shipments and the new one.
  second: { orders: 5, shipments: 3, stores: 3, carriers: 4, warehouses: 2 },
  after: async ({ n, warehouse, requests }) => {
    assert.equal(pacific('2026-12-01T08:15:00.0000000'), '2026-12-01T16:15:00.000Z');
    assert.equal(pacific('2026-07-01T08:15:00.0000000'), '2026-07-01T15:15:00.000Z');
    const o = requests.filter((r) => r.path === '/orders');
    assert.ok(o.some((r) => r.query.get('page') === '2'));
    assert.equal(await n('SELECT count(*) AS n FROM raw.orders'), 121);
    const [r] = await warehouse('SELECT CAST(store_id AS INTEGER) AS s, order_status AS st FROM raw.orders WHERE order_id = 9005');
    assert.deepEqual(r, { s: 102, st: 'awaiting_shipment' });
  },
});
