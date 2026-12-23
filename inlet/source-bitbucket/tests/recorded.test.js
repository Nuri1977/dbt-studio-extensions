'use strict';
// End to end against recorded Bitbucket Cloud responses
// (tests/recorded/bitbucketApi.js, written by hand from Bitbucket's API
// reference, not captured from a real account): check, discover, a first
// sync of every stream into a DuckDB warehouse (with one rate limit answer
// on the way), then new and changed data and an incremental sync. Needs
// INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createBitbucketApi, ORIGIN } = require('./recorded/bitbucketApi');
const connector = require('../main');

const api = createBitbucketApi();
// Three of the four repositories (legacy is left out); signed in with the
// Atlassian account email and an API token.
const config = { workspace: `https://bitbucket.org/${api.workspace}/`, email: api.email, token: api.apiToken, repositories: 'api, WEB,infra', start_date: '2025-01-01', lookback_hours: 24 };

runRecordedApiSuite({
  name: 'Bitbucket',
  type: 'source-bitbucket',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config,
  badConfig: { ...config, token: 'wrong' },
  badMessage: /Bitbucket refused the email and API token \(Unauthorized: Invalid credentials\. With an API token, use your Atlassian account email\.\)\. With an API token, the email is your Atlassian account email/,
  streams: ['repositories', 'projects', 'workspace_members', 'pull_requests', 'issues', 'commits', 'pipelines', 'branches'],
  // Pull requests and issues: those changed since the start date (10 pull
  // requests and 5 issues per repository were last changed in 2024); issues
  // only of api and infra (web has no issue tracker); commits and pipelines
  // made since the start date (api's 9 oldest commits are older).
  first: { repositories: 3, projects: 3, workspace_members: 7, pull_requests: 185, issues: 75, commits: 401, pipelines: 170, branches: 20 },
  // In each incremental stream: the records within 24 hours before the
  // saved cursor, read again, and the new and changed ones (a new pull
  // request and one merged; two new issues and one resolved; three new
  // commits; a new pipeline and the running one, now finished). The other
  // streams are full refresh (one new branch).
  second: { repositories: 3, projects: 3, workspace_members: 7, pull_requests: 3, issues: 4, commits: 6, pipelines: 3, branches: 21 },
  after: async ({ n, warehouse, requests }) => {
    assert.equal(await n("SELECT count(*) AS n FROM raw.repositories WHERE slug = 'legacy'"), 0, 'only the named repositories');
    assert.equal(await n('SELECT count(*) AS n FROM raw.pull_requests'), 187, 'web #6 was last changed in 2024 and arrives when merged');
    const [p] = await warehouse("SELECT state, merge_commit, closed_by_uuid IS NOT NULL AS closed, typeof(updated_on) AS ty FROM raw.pull_requests WHERE repository = 'rosetta-test/web' AND id = 6");
    assert.deepEqual(p, { state: 'MERGED', merge_commit: 'abcdef123456', closed: true, ty: 'TIMESTAMP WITH TIME ZONE' });
    const [q] = await warehouse("SELECT source_branch, destination_branch, author_display_name, comment_count::INTEGER AS comments, created_on = TIMESTAMPTZ '2024-12-29 00:00:00+00' AS at FROM raw.pull_requests WHERE repository = 'rosetta-test/api' AND id = 11");
    assert.deepEqual(q, { source_branch: 'feature/api-10', destination_branch: 'main', author_display_name: 'Developer 3', comments: 4, at: true });
    assert.equal(await n("SELECT count(*) AS n FROM raw.issues WHERE repository = 'rosetta-test/web'"), 0, 'web has no issue tracker');
    assert.equal((await warehouse("SELECT state FROM raw.issues WHERE repository = 'rosetta-test/api' AND id = 10"))[0].state, 'resolved');
    assert.equal(await n('SELECT count(*) AS n FROM raw.commits'), 404);
    assert.equal(await n("SELECT count(*) AS n FROM raw.commits WHERE \"date\" < TIMESTAMPTZ '2025-01-01 00:00:00+00'"), 0, 'nothing before the start date');
    const [c] = await warehouse("SELECT author_uuid IS NULL AS bot, author_raw, json_array_length(parents)::INTEGER AS parents FROM raw.commits WHERE repository = 'rosetta-test/api' AND message LIKE 'Commit 245 %'");
    assert.deepEqual(c, { bot: true, author_raw: 'Bot <bot@example.com>', parents: 1 });
    assert.equal(await n("SELECT count(*) AS n FROM raw.pipelines WHERE state = 'IN_PROGRESS'"), 0, 'the running pipeline was read again when it finished');
    assert.equal(await n("SELECT count(*) AS n FROM raw.pipelines WHERE result = 'FAILED'"), 17);
    assert.equal((await warehouse("SELECT target_date IS NOT NULL AS d FROM raw.branches WHERE repository = 'rosetta-test/web' AND name = 'feature/web-5'"))[0].d, true);
    const basic = `Basic ${Buffer.from(`${api.email}:${api.apiToken}`).toString('base64')}`;
    assert.deepEqual(requests.filter((r) => r.headers.authorization !== basic).map((r) => r.headers.authorization), [`Basic ${Buffer.from(`${api.email}:wrong`).toString('base64')}`], 'Basic sign-in with the email and API token (and the one refused check)');
    const prs = requests.filter((r) => r.path.endsWith('/pullrequests'));
    assert.ok(prs.every((r) => r.query.get('pagelen') === '50' && r.query.getAll('state').join(',') === 'OPEN,MERGED,DECLINED,SUPERSEDED' && r.query.get('sort') === 'updated_on'));
    assert.equal(prs[0].query.get('q'), 'updated_on >= 2025-01-01T00:00:00.000+00:00');
    assert.ok(prs.some((r) => r.query.get('page') === '3'), 'pull requests of api were paged with next');
    assert.ok(!requests.some((r) => r.path.includes('/legacy/')), 'legacy is never asked for');
    assert.ok(!requests.some((r) => r.path.endsWith('/web/issues')), 'no issues asked of a repository without a tracker');
    const commits = requests.filter((r) => r.path.endsWith('/api/commits'));
    assert.ok(commits.length >= 4, 'api commits were paged with the opaque token');
    const pipes = requests.filter((r) => r.path.endsWith('/pipelines'));
    assert.ok(pipes.every((r) => r.query.get('sort') === '-created_on'));
    assert.ok(requests.filter((r) => !r.path.endsWith('/pullrequests') && r.query.get('pagelen') !== '1').every((r) => r.query.get('pagelen') === '100'));
  },
});
