'use strict';
// End to end against recorded Backlog answers (tests/recorded/backlogApi.js,
// sample data written by hand in the shape of Backlog's API v2 documentation,
// not captured from a real space): check, discover, a first sync of every
// stream into a DuckDB warehouse (with one rate limit answer on the way), then
// a changed and a new issue and a second sync.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createBacklogApi, ORIGIN } = require('./recorded/backlogApi');
const connector = require('../main');

const api = createBacklogApi();

runRecordedApiSuite({
  name: 'Backlog',
  type: 'source-backlog',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config: { space: ' https://ACME.backlog.com/dashboard ', api_key: ' backlog_recorded_key ' },
  badConfig: { space: 'acme.backlog.com', api_key: 'wrong' },
  badMessage: /Backlog refused the API key \(Authentication failure\.\)/,
  streams: ['issues', 'projects', 'users'],
  first: { issues: 230, projects: 2, users: 2 },
  // updatedSince takes a day; rows from before the saved time are dropped,
  // so the last issue of the first sync (at the saved time), the changed
  // and the new one are read.
  second: { issues: 3, projects: 2, users: 2 },
  after: async ({ n, warehouse, requests }) => {
    assert.ok(requests.some((r) => r.path === '/api/v2/issues' && r.query.get('offset') === '200'));
    assert.equal(await n('SELECT count(*) AS n FROM raw.issues'), 231);
    const [i] = await warehouse("SELECT summary AS s, issue_key AS k, status AS st, assignee AS a, json_extract_string(milestone, '$[0].name') AS m FROM raw.issues WHERE id = 5004");
    assert.deepEqual({ ...i }, { s: 'Issue 4 renamed', k: 'WEB-5', st: 'Open', a: 'Dana Moss', m: 'v1' });
  },
});
