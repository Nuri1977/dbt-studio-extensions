'use strict';
// End to end against recorded Honeybadger answers (tests/recorded/honeybadgerApi.js,
// sample data written by hand in the shape of Honeybadger's API documentation,
// not captured from a real account): check, discover, a first sync of every
// stream into a DuckDB warehouse (with one rate limit answer on the way), then
// a new fault and a second sync.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createHoneybadgerApi, ORIGIN } = require('./recorded/honeybadgerApi');
const connector = require('../main');

const api = createHoneybadgerApi();

runRecordedApiSuite({
  name: 'Honeybadger',
  type: 'source-honeybadger',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config: { auth_token: ` ${api.token} `, start_date: '2000-01-01' },
  badConfig: { auth_token: 'wrong' },
  badMessage: /Honeybadger refused the auth token \(Invalid authentication token\)/,
  streams: ['projects', 'faults', 'deploys', 'uptime_sites', 'teams'],
  first: { projects: 2, faults: 35, deploys: 3, uptime_sites: 1, teams: 1 },
  // Faults seen after an hour before the last one read in each project (the
  // last one of each project again, and the new one); the rest whole.
  second: { projects: 2, faults: 3, deploys: 3, uptime_sites: 1, teams: 1 },
  after: async ({ n, warehouse, requests }) => {
    assert.ok(requests.some((r) => r.path === '/v2/projects/1/faults' && r.query.get('page') === '2'));
    assert.equal(await n('SELECT count(*) AS n FROM raw.faults'), 36);
    const [s] = await warehouse("SELECT project_id::INTEGER AS p FROM raw.uptime_sites WHERE id = 'a1b2-site'");
    assert.equal(s.p, 1);
  },
});
