'use strict';
// End to end against recorded Airbrake answers (tests/recorded/airbrakeApi.js,
// sample data written by hand in the shape of Airbrake's API reference, not
// captured from a real account): check, discover, a first sync of every stream
// into a DuckDB warehouse (with one rate limit answer on the way), then a new
// notice and a second sync.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createAirbrakeApi, ORIGIN } = require('./recorded/airbrakeApi');
const connector = require('../main');

const api = createAirbrakeApi();

runRecordedApiSuite({
  name: 'Airbrake',
  type: 'source-airbrake',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config: { user_key: ` ${api.key} `, notices_per_group: 200 },
  badConfig: { user_key: 'wrong' },
  badMessage: /Airbrake refused the user key \(unauthorized: invalid user key\)/,
  streams: ['projects', 'groups', 'notices', 'deploys'],
  // Group 111 has 150 notices, read in two pages of 100.
  first: { projects: 2, groups: 3, notices: 158, deploys: 1 },
  second: { projects: 2, groups: 3, notices: 159, deploys: 1 },
  after: async ({ n, requests }) => {
    assert.ok(requests.some((r) => r.path === '/api/v4/projects/1/groups/111/notices' && r.query.get('page') === '2'));
    assert.equal(await n("SELECT count(*) AS n FROM raw.notices WHERE group_id = '112' AND project_id = 1"), 6);
  },
});
