'use strict';
// End to end against recorded BugSnag responses (tests/recorded/bugsnagApi.js,
// sample data written by hand in the shape of BugSnag's Data Access API
// reference, not captured from a real account): check, discover, a first
// sync of every stream into a DuckDB warehouse (with one rate limit answer on
// the way), then new and changed data and an incremental sync. Needs
// INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createBugsnagApi } = require('./recorded/bugsnagApi');
const connector = require('../main');

const api = createBugsnagApi();
// The token pasted with "token " in front; errors and events of the last 20
// days (a day's start, so the counts do not change with the time of day).
const start = new Date(Math.floor(Date.now() / 86400000) * 86400000 - 20 * 86400000).toISOString().slice(0, 10);
const config = { auth_token: ` token ${api.token} `, project_ids: '', start_date: start, include_events: true };

runRecordedApiSuite({
  name: 'BugSnag',
  type: 'source-bugsnag',
  connector,
  api: { origins: { [api.origin]: api.handler }, advance: api.advance },
  config,
  badConfig: { ...config, auth_token: 'wrong' },
  badMessage: /BugSnag refused the personal auth token \(Invalid token\)/,
  streams: ['organizations', 'collaborators', 'projects', 'errors', 'events', 'releases'],
  // Every organization, collaborator, project and release; errors seen and
  // events received in the last 20 days, newest first, stopping at the
  // start date.
  first: { organizations: 1, collaborators: 9, projects: 4, errors: 960, events: 3840, releases: 120 },
  // Full refresh streams again (a new collaborator); errors: the one at each
  // project's cursor (an hour of look-back), the one seen again and the new
  // one; events: the last hour before each cursor and the three new ones.
  second: { organizations: 1, collaborators: 10, projects: 4, errors: 6, events: 15, releases: 120 },
  after: async ({ n, requests }) => {
    assert.ok(requests.every((r) => r.method === 'GET' && r.headers['x-version'] === '2'), 'only reads, with X-Version: 2');
    assert.equal(await n("SELECT count(*) AS n FROM raw.projects WHERE to_json(raw.projects)::VARCHAR LIKE '%never-read%'"), 0, 'no project API keys kept');
    const errors = requests.filter((r) => /\/errors$/.test(r.path));
    assert.ok(errors.length < 40, `errors stopped paging at the start date (${errors.length} requests)`);
  },
});
