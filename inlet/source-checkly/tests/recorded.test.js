'use strict';
// End to end against recorded Checkly answers (tests/recorded/checklyApi.js,
// sample data written by hand in the shape of Checkly's API reference, not
// captured from a real account): check, discover, a first sync of every stream
// into a DuckDB warehouse (with one rate limit answer on the way), then a new
// maintenance window and a second sync, which reads every stream whole again.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createChecklyApi, ORIGIN } = require('./recorded/checklyApi');
const connector = require('../main');

const api = createChecklyApi();

runRecordedApiSuite({
  name: 'Checkly',
  type: 'source-checkly',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config: { account_id: ` ${api.account} `, api_key: ` ${api.key} ` },
  badConfig: { account_id: api.account, api_key: 'wrong' },
  badMessage: /Checkly refused the API key \(Invalid API key\)/,
  streams: ['checks', 'check_groups', 'check_statuses', 'alert_channels', 'maintenance_windows'],
  first: { checks: 110, check_groups: 1, check_statuses: 20, alert_channels: 1, maintenance_windows: 0 },
  second: { checks: 110, check_groups: 1, check_statuses: 20, alert_channels: 1, maintenance_windows: 1 },
  after: async ({ n, warehouse, requests }) => {
    assert.ok(requests.some((r) => r.path === '/v1/checks' && r.query.get('page') === '2'));
    assert.equal(await n('SELECT count(*) AS n FROM raw.maintenance_windows'), 1);
    const [s] = await warehouse("SELECT has_failures AS f, ssl_days_remaining::INTEGER AS d FROM raw.check_statuses WHERE check_id = '00000000-0000-4000-8000-000000000004'");
    assert.deepEqual({ ...s }, { f: true, d: 60 });
  },
});
