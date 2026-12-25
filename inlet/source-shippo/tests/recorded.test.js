'use strict';
// End to end against recorded Shippo responses (tests/recorded/shippoApi.js,
// sample data written by hand in the shape of Shippo's API reference, not
// captured from a real account): check, discover, a first sync of every
// stream into a DuckDB warehouse (with one rate limit answer on the way), then
// a new shipment, a new order and an incremental sync.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createShippoApi, ORIGIN } = require('./recorded/shippoApi');
const connector = require('../main');

const DAY = 86400000;
const api = createShippoApi();
const day = (t) => new Date(t).toISOString().slice(0, 10);
const config = { api_token: ` ShippoToken ${api.token} `, start_date: day(Date.now() - 90 * DAY) };

runRecordedApiSuite({
  name: 'Shippo',
  type: 'source-shippo',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config,
  badConfig: { ...config, api_token: 'wrong' },
  badMessage: /Shippo refused the API token \(Invalid token\.\)/,
  streams: ['shipments', 'transactions', 'orders', 'refunds', 'carrier_accounts'],
  first: { shipments: 150, transactions: 50, orders: 40, refunds: 4, carrier_accounts: 3 },
  // Made after a day before the newest one read: two shipments and the new
  // one; the newest order and the new one.
  second: { shipments: 3, transactions: 50, orders: 2, refunds: 4, carrier_accounts: 3 },
  after: async ({ n, warehouse, requests }) => {
    const s = requests.filter((r) => r.path === '/shipments');
    assert.equal(Date.parse(s[0].query.get('object_created_gt')), Date.parse(config.start_date));
    assert.ok(s.some((r) => r.query.get('page') === '2'));
    assert.equal(await n('SELECT count(*) AS n FROM raw.shipments'), 151);
    const [r] = await warehouse("SELECT order_id AS o, metadata AS m FROM raw.shipments WHERE object_id = 'shp_3'");
    assert.deepEqual(r, { o: 'ord_3', m: 'Order 3' });
  },
});
