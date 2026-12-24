'use strict';
// End to end against recorded Better Stack responses
// (tests/recorded/betterStackApi.js, sample data written by hand in the shape
// of Better Stack's Uptime API reference, not captured from a real team):
// check, discover, a first sync of every stream into a DuckDB warehouse (with
// one rate limit answer on the way), then a new incident and an incremental
// sync.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createBetterStackApi, ORIGIN } = require('./recorded/betterStackApi');
const connector = require('../main');

const api = createBetterStackApi();
const config = { api_token: ` ${api.token} `, start_date: '2020-01-01' };

runRecordedApiSuite({
  name: 'Better Stack',
  type: 'source-better-stack',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config,
  badConfig: { ...config, api_token: 'wrong' },
  badMessage: /Better Stack refused the API token \(Invalid Team API Token\)/,
  streams: ['monitors', 'heartbeats', 'incidents', 'monitor_groups', 'status_pages'],
  first: { monitors: 60, heartbeats: 4, incidents: 200, monitor_groups: 1, status_pages: 1 },
  // The incidents from a day before the newest one read (three), and the new one.
  second: { monitors: 60, heartbeats: 4, incidents: 4, monitor_groups: 1, status_pages: 1 },
  after: async ({ n, warehouse, requests }) => {
    assert.ok(requests.some((r) => r.path === '/api/v3/incidents' && r.query.get('page') === '4'));
    assert.equal(await n('SELECT count(*) AS n FROM raw.incidents'), 201);
    const [r] = await warehouse("SELECT paused, monitor_group_id AS g, name FROM raw.monitors WHERE id = '120'");
    assert.deepEqual(r, { paused: true, g: null, name: 'Site 20' });
  },
});
