'use strict';
// End to end against recorded Bitrise answers (tests/recorded/bitriseApi.js,
// sample data written by hand in the shape of Bitrise's API reference, not
// captured from a real account): check, discover, a first sync of every stream
// into a DuckDB warehouse (with one rate limit answer on the way), then a new
// build and a second sync.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createBitriseApi, ORIGIN } = require('./recorded/bitriseApi');
const connector = require('../main');

const api = createBitriseApi();

runRecordedApiSuite({
  name: 'Bitrise',
  type: 'source-bitrise',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config: { api_token: ` ${api.token} ` },
  badConfig: { api_token: 'wrong' },
  badMessage: /Bitrise refused the token \(Unauthorized\)/,
  streams: ['apps', 'builds', 'pipelines', 'organizations'],
  first: { apps: 2, builds: 63, pipelines: 1, organizations: 1 },
  // Builds triggered after an hour before the newest one read, in whole
  // seconds (the two newest of the first app, and the new one); the old
  // pipeline is kept too, as it is not older than where the read started.
  second: { apps: 2, builds: 3, pipelines: 1, organizations: 1 },
  after: async ({ n, requests }) => {
    assert.ok(requests.some((r) => r.path === '/v0.1/apps/a1/builds' && r.query.get('next') === 'b9'));
    assert.equal(await n("SELECT count(*) AS n FROM raw.builds WHERE app_slug = 'a2' AND status_text = 'success'"), 4);
  },
});
