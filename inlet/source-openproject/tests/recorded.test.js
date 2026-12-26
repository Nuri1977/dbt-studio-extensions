'use strict';
// End to end against recorded OpenProject answers (tests/recorded/openprojectApi.js,
// sample data written by hand in the shape of OpenProject's API v3 documentation,
// not captured from a real instance): check, discover, a first sync of every
// stream into a DuckDB warehouse (with one rate limit answer on the way), then a
// changed and a new work package and a second sync.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createOpenProjectApi, ORIGIN } = require('./recorded/openprojectApi');
const connector = require('../main');

const api = createOpenProjectApi();

runRecordedApiSuite({
  name: 'OpenProject',
  type: 'source-openproject',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config: { url: `${ORIGIN}/projects/website `, api_key: ' op_recorded_token ' },
  badConfig: { url: ORIGIN, api_key: 'wrong' },
  badMessage: /OpenProject refused the API token \(You did not provide the correct credentials\.\)/,
  streams: ['work_packages', 'projects', 'versions', 'time_entries', 'statuses'],
  first: { work_packages: 215, projects: 1, versions: 1, time_entries: 1, statuses: 2 },
  // Work packages from an hour before the last saved change: the last two of
  // the first sync again, and the changed and the new one.
  second: { work_packages: 4, projects: 1, versions: 1, time_entries: 1, statuses: 2 },
  after: async ({ n, warehouse, requests }) => {
    assert.ok(requests.some((r) => r.path === '/api/v3/work_packages' && r.query.get('offset') === '3'));
    assert.equal(await n('SELECT count(*) AS n FROM raw.work_packages'), 216);
    const [w] = await warehouse("SELECT subject AS s, status AS st, assignee AS a, estimated_time AS e, description AS d FROM raw.work_packages WHERE id = 103");
    assert.deepEqual({ ...w }, { s: 'Task 3 renamed', st: 'In progress', a: 'Dana Moss', e: 'PT2H', d: 'Details 3' });
    const [x] = await warehouse('SELECT assignee AS a FROM raw.work_packages WHERE id = 100');
    assert.equal(x.a, null);
  },
});
