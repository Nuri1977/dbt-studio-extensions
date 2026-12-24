'use strict';
// End to end against recorded Azure DevOps responses
// (tests/recorded/azureDevopsApi.js, sample data written by hand in the shape
// of Microsoft's Azure DevOps REST API reference, not captured from a real
// organization): check, discover, a first sync of every stream into a DuckDB
// warehouse (with one rate limit answer on the way), then new and changed
// data and an incremental sync. Needs INLET_DUCKDB_NODE_API (see
// ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createAzureDevopsApi } = require('./recorded/azureDevopsApi');
const hooks = require('../hooks');
const connector = require('../main');

const api = createAzureDevopsApi();
const startDate = new Date(api.day0).toISOString().slice(0, 10);
// WIQL queries of at most 100 work items here (20,000 for real), so the
// windows that go on from the last changed date are exercised.
hooks.limits.wiql = 100;
// The organization as its address, the token with spaces around it, two of
// the three projects in another case.
const config = { organization: 'https://dev.azure.com/rosetta-test/', personal_access_token: ` ${api.pat}\n`, projects: 'payments,\nWEB', start_date: startDate };

runRecordedApiSuite({
  name: 'Azure DevOps',
  type: 'source-azure-devops',
  connector,
  api: { origins: { [api.origin]: api.handler, [api.vssps]: api.handler }, advance: api.advance },
  config,
  badConfig: { ...config, personal_access_token: 'wrong' },
  badMessage: /Azure DevOps refused the personal access token for the organization rosetta-test \(Access Denied: The Personal Access Token used has expired\.\)/,
  streams: ['projects', 'teams', 'team_iterations', 'repositories', 'pull_requests', 'commits', 'pushes', 'build_definitions', 'builds', 'work_items', 'users'],
  // The two projects asked for (not Archive): their teams, the teams'
  // sprints, their repositories, every pull request; commits, pushes,
  // completed builds and changed work items from the start date on; and
  // every user of the organization.
  first: { projects: 2, teams: 3, team_iterations: 12, repositories: 4, pull_requests: 150, commits: 204, pushes: 83, build_definitions: 5, builds: 271, work_items: 257, users: 50 },
  // Full refresh streams again in full (a new pull request and user). The
  // saved cursor is one for the stream: commits and pushes from the newest
  // saved (web-app's for commits, payments-api's for pushes), the one at it
  // read again; builds finished after it (the one that was running and a
  // new one); work items changed since (five changed, two new, and the one
  // at the cursor again).
  second: { projects: 2, teams: 3, team_iterations: 12, repositories: 4, pull_requests: 151, commits: 7, pushes: 3, build_definitions: 5, builds: 2, work_items: 8, users: 51 },
  after: async ({ n, warehouse, requests }) => {
    assert.ok(api.rateLimited(), 'one 429 was answered, and the read went on');
    const basic = `Basic ${Buffer.from(`:${api.pat}`).toString('base64')}`;
    assert.ok(requests.filter((r) => r.headers.authorization !== `Basic ${Buffer.from(':wrong').toString('base64')}`).every((r) => r.headers.authorization === basic), 'the token on every request, trimmed, with an empty user name');
    assert.ok(requests.filter((r) => r.method === 'GET' && r.path !== '/rosetta-test/_apis/connectionData').every((r) => /^7\.1/.test(r.query.get('api-version'))), 'api-version on every request');

    assert.deepEqual((await warehouse('SELECT name FROM raw.projects ORDER BY name')).map((r) => r.name), ['Payments', 'Web']);
    const [t] = await warehouse("SELECT t.name, i.time_frame, typeof(i.start_date) AS ty FROM raw.team_iterations i JOIN raw.teams t ON t.id = i.team_id WHERE t.name = 'Web Team' AND i.name = 'Sprint 1'");
    assert.deepEqual(t, { name: 'Web Team', time_frame: 'past', ty: 'TIMESTAMP WITH TIME ZONE' });
    const [r] = await warehouse("SELECT project_name, default_branch, is_disabled, web_url FROM raw.repositories WHERE name = 'payments-old'");
    assert.deepEqual(r, { project_name: 'Payments', default_branch: 'refs/heads/main', is_disabled: true, web_url: 'https://dev.azure.com/rosetta-test/Payments/_git/payments-old' });
    assert.ok(!requests.some((q) => q.path.includes('d0000000-0000-4000-8000-000000000002') || q.path.includes('d0000000-0000-4000-8000-000000000003')), 'no commits asked of a disabled or an empty repository');

    const [pr] = await warehouse('SELECT status, repository_name, created_by_name, closed_by_name, last_merge_commit, reviewers->0->>\'vote\' AS vote, completion_options->>\'mergeStrategy\' AS strategy FROM raw.pull_requests WHERE pull_request_id = 4');
    assert.deepEqual(pr, { status: 'completed', repository_name: 'payments-api', created_by_name: 'Dev 4', closed_by_name: 'Dev 5', last_merge_commit: 'mrg000004', vote: '10', strategy: 'squash' });
    assert.equal(await n("SELECT count(*) AS n FROM raw.pull_requests WHERE status = 'active' AND closed_date IS NULL"), await n("SELECT count(*) AS n FROM raw.pull_requests WHERE status = 'active'"));

    assert.equal(await n('SELECT count(*) AS n FROM raw.commits'), 208);
    const [c] = await warehouse("SELECT author_email, adds::INTEGER AS adds, edits::INTEGER AS edits, deletes::INTEGER AS deletes, comment_truncated FROM raw.commits WHERE comment = 'Commit 51'");
    assert.deepEqual(c, { author_email: 'dev3@example.com', adds: 0, edits: 2, deletes: 1, comment_truncated: true });
    assert.equal(await n('SELECT count(*) AS n FROM raw.pushes'), 85);

    assert.equal(await n('SELECT count(*) AS n FROM raw.builds'), 273);
    const [b] = await warehouse("SELECT result, definition_name, reason, repository_name FROM raw.builds WHERE id = 26");
    assert.deepEqual(b, { result: 'failed', definition_name: 'payments-ci', reason: 'individualCI', repository_name: 'payments-api' });
    assert.equal(await n("SELECT count(*) AS n FROM raw.builds WHERE status <> 'completed'"), 0, 'only completed builds');
    const builds = requests.filter((q) => q.path.endsWith('/_apis/build/builds'));
    assert.ok(builds.some((q) => q.query.get('continuationToken')), 'builds were paged by continuation token');
    assert.equal(builds[0].query.get('minTime'), `${startDate}T00:00:00.000Z`);

    // Work items 3 and 40 changed before the start date, so the change brings
    // them in for the first time, with the two new ones.
    assert.equal(await n('SELECT count(*) AS n FROM raw.work_items'), 261);
    const [w] = await warehouse("SELECT title, work_item_type, state, assigned_to_name, priority::INTEGER AS priority, tags, parent_id::INTEGER AS parent_id, fields->>'System.CommentCount' AS comments FROM raw.work_items WHERE id = 60");
    assert.deepEqual(w, { title: 'Work item 60', work_item_type: 'Epic', state: 'Closed', assigned_to_name: null, priority: 1, tags: 'backend; urgent', parent_id: null, comments: '0' });
    assert.equal((await warehouse('SELECT state FROM raw.work_items WHERE id = 100'))[0].state, 'Closed', 'a changed work item was read again');
    const wiql = requests.filter((q) => q.path.endsWith('/_apis/wit/wiql'));
    assert.ok(wiql.length >= 5, 'work items over 100 were read in windows');
    assert.ok(wiql.every((q) => q.query.get('timePrecision') === 'true' && q.query.get('$top') === '100'));
    assert.match(wiql[0].body.query, new RegExp(`\\[System\\.ChangedDate\\] >= '${startDate}T00:00:00Z'`));
    assert.ok(requests.filter((q) => q.path.endsWith('/workitemsbatch')).every((q) => q.body.ids.length <= 100));

    const [u] = await warehouse("SELECT display_name, origin, meta_type, principal_name FROM raw.users WHERE descriptor = 'aad.00000009'");
    assert.deepEqual(u, { display_name: 'Dev 9', origin: 'msa', meta_type: 'guest', principal_name: 'dev9@example.com' });
    assert.ok(requests.some((q) => q.path === '/rosetta-test/_apis/graph/users' && q.query.get('continuationToken')), 'Graph users were paged');
  },
});
