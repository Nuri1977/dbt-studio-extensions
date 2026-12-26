'use strict';
// End to end against recorded Codecov answers (tests/recorded/codecovApi.js,
// sample data written by hand in the shape of Codecov's API reference, not
// captured from a real account): check, discover, a first sync of every stream
// into a DuckDB warehouse (with one rate limit answer on the way), then a new
// commit and a second sync.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createCodecovApi, ORIGIN } = require('./recorded/codecovApi');
const connector = require('../main');

const api = createCodecovApi();

runRecordedApiSuite({
  name: 'Codecov',
  type: 'source-codecov',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config: { api_token: ` ${api.token} `, service: 'github', owner: ' acme ', commits_per_repo: 200 },
  badConfig: { api_token: 'wrong', owner: 'acme' },
  badMessage: /Codecov refused the API token \(Invalid token\.\)/,
  streams: ['repos', 'commits', 'pulls', 'branches', 'users'],
  // The api repository has 250 commits; Commits per repository stops at 200.
  first: { repos: 2, commits: 204, pulls: 1, branches: 3, users: 1 },
  second: { repos: 2, commits: 205, pulls: 1, branches: 3, users: 1 },
  after: async ({ n, warehouse, requests }) => {
    assert.ok(!requests.some((r) => r.path === '/api/v2/github/acme/repos/api/commits/' && r.query.get('page') === '3'));
    assert.equal(await n("SELECT count(*) AS n FROM raw.commits WHERE repo = 'web' AND ci_passed"), 5);
    const [r] = await warehouse("SELECT coverage FROM raw.repos WHERE name = 'web'");
    assert.equal(r.coverage, 81);
  },
});
