'use strict';
// End to end against recorded UptimeRobot responses
// (tests/recorded/uptimerobotApi.js, sample data written by hand in the shape
// of UptimeRobot's API documentation, not captured from a real account):
// check, discover, a first sync of every stream into a DuckDB warehouse (with
// one rate limit answer on the way), then a new down event and an incremental
// sync.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createUptimerobotApi, ORIGIN } = require('./recorded/uptimerobotApi');
const connector = require('../main');

const api = createUptimerobotApi();
const config = { api_key: ` ${api.key} `, start_date: '2020-01-01' };

runRecordedApiSuite({
  name: 'UptimeRobot',
  type: 'source-uptimerobot',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config,
  badConfig: { ...config, api_key: 'wrong' },
  badMessage: /UptimeRobot refused the API key \(api_key is invalid\.\)/,
  streams: ['monitors', 'monitor_logs', 'alert_contacts', 'maintenance_windows', 'status_pages'],
  first: { monitors: 120, monitor_logs: 600, alert_contacts: 3, maintenance_windows: 1, status_pages: 1 },
  // The logs from a day before the newest one read (three for each of 30 monitors), and the new one.
  second: { monitors: 120, monitor_logs: 91, alert_contacts: 3, maintenance_windows: 1, status_pages: 1 },
  after: async ({ n, warehouse, requests }) => {
    assert.ok(requests.some((r) => r.path === '/v2/getMonitors' && r.body.offset === '100'));
    assert.equal(await n('SELECT count(*) AS n FROM raw.monitor_logs'), 601);
    const [r] = await warehouse('SELECT monitor_id::INTEGER AS m, reason_code AS c FROM raw.monitor_logs WHERE id = 78000099');
    assert.deepEqual(r, { m: 780000, c: '503' });
  },
});
