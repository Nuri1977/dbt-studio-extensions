'use strict';
// End to end against recorded Raygun answers (tests/recorded/raygunApi.js,
// sample data written by hand in the shape of Raygun's API reference, not
// captured from a real account): check, discover, a first sync of every stream
// into a DuckDB warehouse (with one rate limit answer on the way), then a new
// error group and a second sync.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createRaygunApi, ORIGIN } = require('./recorded/raygunApi');
const connector = require('../main');

const api = createRaygunApi();

runRecordedApiSuite({
  name: 'Raygun',
  type: 'source-raygun',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config: { api_token: ` ${api.token} ` },
  badConfig: { api_token: 'wrong' },
  badMessage: /Raygun refused the token \(The access token is invalid\)/,
  streams: ['applications', 'error_groups', 'deployments', 'customers', 'pages'],
  first: { applications: 2, error_groups: 123, deployments: 3, customers: 2, pages: 2 },
  // Every stream is read whole again; one new error group.
  second: { applications: 2, error_groups: 124, deployments: 3, customers: 2, pages: 2 },
  after: async ({ n, requests }) => {
    assert.ok(requests.some((r) => r.path === '/v3/applications/app1/error-groups' && r.query.get('offset') === '100'));
    assert.equal(await n("SELECT count(*) AS n FROM raw.error_groups WHERE application_identifier = 'app2'"), 4);
  },
});
