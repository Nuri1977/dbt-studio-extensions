'use strict';
// End to end against recorded Snyk responses (tests/recorded/snykApi.js,
// sample data written by hand in the shape of Snyk's REST API reference, not
// captured from a real tenant): check, discover, a first sync of every stream
// into a DuckDB warehouse (with one rate limit answer on the way), then new
// and changed data and an incremental sync. Needs INLET_DUCKDB_NODE_API (see
// ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createSnykApi } = require('./recorded/snykApi');
const connector = require('../main');

const api = createSnykApi();
// The EU region; the token pasted with "token " in front; issues changed in
// the last 100 days (a day's start, so the count does not change with the
// time of day).
const start = new Date(Math.floor(Date.now() / 86400000) * 86400000 - 100 * 86400000).toISOString().slice(0, 10);
const config = { region: 'eu', api_token: ` token ${api.token} `, org_ids: '', start_date: start, api_version: '2024-10-15' };

runRecordedApiSuite({
  name: 'Snyk',
  type: 'source-snyk',
  connector,
  api: { origins: { [api.origin]: api.handler }, advance: api.advance },
  config,
  badConfig: { ...config, api_token: 'wrong' },
  badMessage: /Snyk \(api\.eu\.snyk\.io\) refused the API token \(Authentication credentials not recognized/,
  streams: ['orgs', 'groups', 'projects', 'targets', 'issues', 'org_memberships', 'container_images'],
  // Every org, group, project, target, membership and container image;
  // issues changed in the last 100 days (600 of 1,200 in each org).
  first: { orgs: 3, groups: 1, projects: 173, targets: 87, issues: 1800, org_memberships: 26, container_images: 7 },
  // Full refresh streams again (a new project, target and member); issues:
  // the one at each org's saved cursor (an hour of look-back), the resolved
  // one and the two new ones.
  second: { orgs: 3, groups: 1, projects: 174, targets: 88, issues: 6, org_memberships: 27, container_images: 7 },
  after: async ({ n, requests }) => {
    assert.ok(requests.every((r) => r.method === 'GET' && r.query.get('version') === '2024-10-15'), 'only reads, always with the version');
    assert.ok(requests.filter((r) => r.query.get('starting_after')).length > 10, 'lists were paged by their next links');
    assert.equal(await n("SELECT count(*) AS n FROM raw.issues WHERE status = 'resolved' AND id = '00000000-0000-4000-8000-000000040100'"), 1, 'the resolved issue');
  },
});
