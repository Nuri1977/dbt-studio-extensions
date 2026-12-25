'use strict';
// End to end against recorded EasyPost responses (tests/recorded/easypostApi.js,
// sample data written by hand in the shape of EasyPost's API reference, not
// captured from a real account): check, discover, a first sync of every
// stream into a DuckDB warehouse (with one rate limit answer on the way), then
// a new shipment and tracker and an incremental sync.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createEasyPostApi, ORIGIN } = require('./recorded/easypostApi');
const connector = require('../main');

const DAY = 86400000;
const api = createEasyPostApi();
const day = (t) => new Date(t).toISOString().slice(0, 10);
const config = { api_key: ` ${api.key} `, start_date: day(Date.now() - 90 * DAY) };

runRecordedApiSuite({
  name: 'EasyPost',
  type: 'source-easypost',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config,
  badConfig: { ...config, api_key: 'wrong' },
  badMessage: /EasyPost refused the API key \(This api key is no longer active\)/,
  streams: ['shipments', 'trackers', 'addresses', 'refunds', 'batches'],
  first: { shipments: 150, trackers: 60, addresses: 30, refunds: 3, batches: 2 },
  // Made from a day before the newest one read: three shipments and the new
  // one; two trackers and the new one.
  second: { shipments: 4, trackers: 3, addresses: 30, refunds: 3, batches: 2 },
  after: async ({ n, warehouse, requests }) => {
    const s = requests.filter((r) => r.path === '/v2/shipments');
    assert.equal(Date.parse(s[0].query.get('start_datetime')), Date.parse(config.start_date));
    assert.ok(s.some((r) => r.query.get('before_id') === 'shp_0050'));
    assert.equal(await n('SELECT count(*) AS n FROM raw.shipments'), 151);
    const [r] = await warehouse("SELECT CAST(usps_zone AS INTEGER) AS z, batch_id AS b FROM raw.shipments WHERE id = 'shp_0010'");
    assert.deepEqual(r, { z: 3, b: 'batch_0' });
  },
});
