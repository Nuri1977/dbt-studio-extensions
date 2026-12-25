'use strict';
// End to end against recorded Buildkite responses (tests/recorded/buildkiteApi.js,
// sample data written by hand in the shape of Buildkite's REST API docs, not
// captured from a real organization): check, discover, a first sync of every
// stream into a DuckDB warehouse (with one rate limit answer on the way), then
// a new build and an incremental sync.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createBuildkiteApi, ORIGIN } = require('./recorded/buildkiteApi');
const connector = require('../main');

const api = createBuildkiteApi();
const config = { api_token: ` ${api.token} `, organization: ` https://buildkite.com/${api.org}/ `, start_date: '2020-01-01' };

runRecordedApiSuite({
  name: 'Buildkite',
  type: 'source-buildkite',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config,
  badConfig: { ...config, api_token: 'wrong' },
  badMessage: /Buildkite refused the API access token \(Authentication required/,
  streams: ['pipelines', 'builds', 'agents', 'clusters', 'teams'],
  first: { pipelines: 12, builds: 250, agents: 8, clusters: 2, teams: 3 },
  // Builds from two days before the newest one read (11 of them) again, and the new one.
  second: { pipelines: 12, builds: 12, agents: 8, clusters: 2, teams: 3 },
  after: async ({ n, warehouse, requests }) => {
    assert.ok(requests.some((r) => r.path.endsWith('/builds') && r.query.get('page') === '3'));
    assert.equal(await n('SELECT count(*) AS n FROM raw.builds'), 251);
    const [r] = await warehouse("SELECT pipeline_slug AS p, job_count::INTEGER AS j, state AS s FROM raw.builds WHERE id = 'b-9'");
    assert.deepEqual(r, { p: 'app-9', j: 2, s: 'failed' });
  },
});
