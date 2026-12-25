'use strict';
// End to end against recorded AfterShip responses (tests/recorded/aftershipApi.js,
// sample data written by hand in the shape of AfterShip's API reference, not
// captured from a real account): check, discover, a first sync of every
// stream into a DuckDB warehouse (with one rate limit answer on the way), then
// a changed tracking, a new one and an incremental sync.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createAfterShipApi, ORIGIN } = require('./recorded/aftershipApi');
const connector = require('../main');

const DAY = 86400000;
const api = createAfterShipApi();
const day = (t) => new Date(t).toISOString().slice(0, 10);
const config = { api_key: ` ${api.key} `, start_date: day(Date.now() - 90 * DAY) };

runRecordedApiSuite({
  name: 'AfterShip',
  type: 'source-aftership',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config,
  badConfig: { ...config, api_key: 'wrong' },
  badMessage: /AfterShip refused the API key \(Invalid API key\.\)/,
  streams: ['trackings', 'checkpoints', 'couriers'],
  first: { trackings: 120, checkpoints: 240, couriers: 3 },
  // Changed from a day before the newest change read: three trackings, the
  // changed one and the new one, with their checkpoints.
  second: { trackings: 5, checkpoints: 11, couriers: 3 },
  after: async ({ n, requests }) => {
    const t = requests.filter((r) => r.path === '/tracking/2024-04/trackings');
    assert.equal(Date.parse(t[0].query.get('created_at_min')), Date.parse(config.start_date));
    assert.ok(t.some((r) => r.query.get('cursor') === '100'));
    assert.equal(await n('SELECT count(*) AS n FROM raw.checkpoints'), 243);
    assert.equal(await n("SELECT count(*) AS n FROM raw.checkpoints WHERE tracking_id = 'trk0005'"), 3);
  },
});
