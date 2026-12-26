'use strict';
// End to end against recorded Redmine answers (tests/recorded/redmineApi.js,
// sample data written by hand in the shape of Redmine's REST API documentation,
// not captured from a real server): check, discover, a first sync of every
// stream into a DuckDB warehouse (with one rate limit answer on the way), then
// a new issue and a second sync.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createRedmineApi, ORIGIN } = require('./recorded/redmineApi');
const connector = require('../main');

const api = createRedmineApi();

runRecordedApiSuite({
  name: 'Redmine',
  type: 'source-redmine',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config: { url: ` ${ORIGIN}/ `, api_key: ` ${api.key} `, read_users: true },
  badConfig: { url: ORIGIN, api_key: 'wrong' },
  badMessage: /Redmine refused the API key \(Invalid API key\)/,
  streams: ['projects', 'issues', 'time_entries', 'versions', 'trackers', 'issue_statuses', 'users'],
  first: { projects: 2, issues: 130, time_entries: 3, versions: 1, trackers: 1, issue_statuses: 2, users: 1 },
  // Issues from an hour before the newest one read (the two newest, and the
  // new one); time entries from the day before the newest one (the two newest).
  second: { projects: 2, issues: 3, time_entries: 2, versions: 1, trackers: 1, issue_statuses: 2, users: 1 },
  after: async ({ n, requests }) => {
    assert.ok(requests.some((r) => r.path === '/issues.json' && r.query.get('offset') === '100'));
    assert.equal(await n('SELECT count(*) AS n FROM raw.issues'), 131);
    assert.equal(await n("SELECT count(*) AS n FROM raw.issues WHERE assigned_to_name = 'Sam Roe' AND tracker_name = 'Bug'"), 65);
  },
});
