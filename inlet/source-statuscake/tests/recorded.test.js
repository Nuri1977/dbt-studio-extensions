'use strict';
// End to end against recorded StatusCake answers (tests/recorded/statuscakeApi.js,
// sample data written by hand in the shape of StatusCake's API reference, not
// captured from a real account): check, discover, a first sync of every stream
// into a DuckDB warehouse (with one rate limit answer on the way), then a new
// check run and a second sync.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createStatuscakeApi, ORIGIN } = require('./recorded/statuscakeApi');
const connector = require('../main');

const api = createStatuscakeApi();

runRecordedApiSuite({
  name: 'StatusCake',
  type: 'source-statuscake',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config: { api_token: ` ${api.token} ` },
  badConfig: { api_token: 'wrong' },
  badMessage: /StatusCake refused the API token \(The provided API key is invalid\)/,
  streams: ['uptime_checks', 'uptime_history', 'uptime_alerts', 'ssl_checks', 'pagespeed_checks', 'heartbeat_checks', 'contact_groups'],
  first: { uptime_checks: 3, uptime_history: 170, uptime_alerts: 2, ssl_checks: 1, pagespeed_checks: 1, heartbeat_checks: 1, contact_groups: 1 },
  // History and alerts from an hour before the newest one read, in whole
  // seconds (the two newest rows of the first check again, and the new run;
  // both alerts, an hour apart); the rest whole.
  second: { uptime_checks: 3, uptime_history: 3, uptime_alerts: 2, ssl_checks: 1, pagespeed_checks: 1, heartbeat_checks: 1, contact_groups: 1 },
  after: async ({ n, warehouse, requests }) => {
    assert.ok(requests.some((r) => r.path === '/v1/uptime/600/history' && r.query.get('before')));
    assert.equal(await n('SELECT count(*) AS n FROM raw.uptime_history'), 171);
    const [p] = await warehouse("SELECT json_extract(latest_stats, '$.loadtime')::INTEGER AS l FROM raw.pagespeed_checks WHERE id = '800'");
    assert.equal(p.l, 1200);
  },
});
