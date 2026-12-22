'use strict';
// End to end against recorded GitHub responses (tests/recorded/githubApi.js):
// check, discover, a first sync of every stream of two repositories into a
// DuckDB warehouse (with one secondary rate limit answer on the way), then
// new and changed issues, a changed pull request, new comments and commits,
// and an incremental sync. Needs INLET_DUCKDB_NODE_API (see
// ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createGithubApi } = require('./recorded/githubApi');
const connector = require('../main');

const api = createGithubApi();
const config = { access_token: api.token, repositories: 'rosetta/studio, https://github.com/rosetta/docs', start_date: '2025-01-01' };

runRecordedApiSuite({
  name: 'GitHub',
  type: 'source-github',
  connector,
  api: { origins: { 'https://api.github.com': api.handler }, advance: api.advance },
  config,
  badConfig: { ...config, access_token: 'ghp_wrong' },
  badMessage: /GitHub refused the token: Bad credentials/,
  streams: ['repositories', 'issues', 'pull_requests', 'issue_comments', 'commits', 'releases'],
  // 300 numbers per repository, one in five a pull request.
  first: { repositories: 2, issues: 480, pull_requests: 120, issue_comments: 800, commits: 500, releases: 24 },
  // issues: 3 new and 2 closed in studio, and the newest issue of docs again
  // (since is inclusive); pull_requests: the changed one, and the newest of
  // docs again; comments: 5 new, and the newest of each repository again;
  // commits: 4 new, and the newest of docs again.
  second: { repositories: 2, issues: 6, pull_requests: 2, issue_comments: 7, commits: 5, releases: 24 },
  after: async ({ n, warehouse, requests }) => {
    assert.equal(await n('SELECT count(*) AS n FROM raw.issues'), 483);
    assert.equal(await n("SELECT count(*) AS n FROM raw.issues WHERE repository = 'rosetta/studio' AND number IN (7, 8) AND state_reason = 'not_planned'"), 2);
    assert.equal(await n('SELECT count(*) AS n FROM raw.issues WHERE number % 5 = 0'), 0, 'pull requests are not issues');
    const [pr] = await warehouse("SELECT title, head_ref, json_extract_string(requested_reviewers, '$[0]') AS reviewer, typeof(merged_at) AS ty FROM raw.pull_requests WHERE repository = 'rosetta/studio' AND number = 15");
    assert.deepEqual(pr, { title: 'Change 15, reviewed', head_ref: 'feature-15', reviewer: 'dev2', ty: 'TIMESTAMP WITH TIME ZONE' });
    assert.equal(await n('SELECT count(*) AS n FROM raw.issue_comments WHERE issue_number = 301'), 5);
    assert.equal(await n('SELECT count(*) AS n FROM raw.commits'), 504);
    assert.equal(await n("SELECT count(*) AS n FROM raw.repositories WHERE private AND full_name = 'rosetta/docs'"), 1);
    assert.equal(await n("SELECT count(*) AS n FROM raw.issues WHERE json_extract_string(labels, '$[1]') = 'good first issue'"), 120);
    const issuePages = requests.filter((r) => r.path === '/repos/rosetta/studio/issues');
    assert.ok(issuePages.some((r) => r.query.get('page') === '3'), 'the Link header was followed');
    assert.ok(issuePages.every((r) => r.query.get('state') === 'all' && r.query.get('direction') === 'asc'));
    assert.ok(requests.every((r) => r.headers['x-github-api-version'] === '2026-03-10'));
  },
});
