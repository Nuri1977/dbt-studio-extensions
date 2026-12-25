'use strict';
// End to end against recorded Pingdom answers (tests/recorded/pingdomApi.js,
// sample data written by hand in the shape of Pingdom's API reference, not
// captured from a real account): check, discover, a first sync of every stream
// into a DuckDB warehouse (with one rate limit answer on the way), then a new
// alert and an incremental sync.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createPingdomApi, ORIGIN } = require('./recorded/pingdomApi');
const connector = require('../main');

const api = createPingdomApi();

runRecordedApiSuite({
  name: 'Pingdom',
  type: 'source-pingdom',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config: { api_token: ` ${api.token} ` },
  badConfig: { api_token: 'wrong' },
  badMessage: /Pingdom refused the API token \(Invalid token\)/,
  streams: ['checks', 'alerts', 'contacts', 'maintenance', 'probes'],
  first: { checks: 4, alerts: 320, contacts: 1, maintenance: 1, probes: 1 },
  // Alerts sent from the last one read on (that one again, and the new one);
  // the rest whole.
  second: { checks: 4, alerts: 2, contacts: 1, maintenance: 1, probes: 1 },
  after: async ({ n, warehouse, requests }) => {
    assert.ok(requests.some((r) => r.path === '/api/3.1/actions' && r.query.get('offset') === '300'));
    assert.equal(await n('SELECT count(*) AS n FROM raw.alerts'), 321);
    const [c] = await warehouse('SELECT paused, status, lastresponsetime::INTEGER AS r FROM raw.checks WHERE id = 85003');
    assert.deepEqual(c, { paused: true, status: 'paused', r: 230 });
  },
});
