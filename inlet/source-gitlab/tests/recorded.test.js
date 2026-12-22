'use strict';
// End to end against recorded GitLab responses (tests/recorded/gitlabApi.js):
// check, discover, a first sync of every stream of a group (with its
// subgroup) and one more project into a DuckDB warehouse (with one rate limit
// answer on the way), then new and changed issues, merge requests, pipelines,
// commits, a release and a member, and an incremental sync. Needs
// INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createGitlabApi } = require('./recorded/gitlabApi');
const connector = require('../main');

const api = createGitlabApi();
const config = { access_token: api.token, groups: 'rosetta', projects: 'other-team/infra', start_date: '2025-01-01' };

runRecordedApiSuite({
  name: 'GitLab',
  type: 'source-gitlab',
  connector,
  api: { origins: { 'https://gitlab.com': api.handler }, advance: api.advance },
  config,
  badConfig: { ...config, access_token: 'wrong-token' },
  badMessage: /GitLab at https:\/\/gitlab\.com refused the access token: 401 Unauthorized/,
  streams: ['projects', 'groups', 'issues', 'merge_requests', 'pipelines', 'commits', 'releases', 'milestones', 'project_members'],
  // rosetta/studio, rosetta/docs, rosetta/data/warehouse (subgroup, archived)
  // and other-team/infra; not other-team/shared-lib, which is only shared with
  // the group. docs has CI/CD off and an empty repository, so no pipelines or
  // commits are asked for there. 10 issues and 10 commits are older than the
  // start date.
  first: { projects: 4, groups: 2, issues: 330, merge_requests: 150, pipelines: 200, commits: 320, releases: 11, milestones: 10, project_members: 17 },
  // issues: 3 new and 2 closed in studio, 1 new in infra, and the newest one
  // again (updated_after is "on or after"); merge requests: the new and the
  // merged one, and the newest again; pipelines: 4 new, 1 retried, and the
  // newest again; commits: 5 new and the newest again; the rest in full.
  second: { projects: 4, groups: 2, issues: 7, merge_requests: 3, pipelines: 6, commits: 6, releases: 12, milestones: 10, project_members: 18 },
  after: async ({ n, warehouse, requests }) => {
    assert.equal(await n('SELECT count(*) AS n FROM raw.issues'), 334);
    assert.equal(await n("SELECT count(*) AS n FROM raw.issues WHERE project_id = 101 AND iid IN (7, 8) AND state = 'closed' AND closed_by_id = 2"), 2);
    const [i] = await warehouse("SELECT reference, author_username, json_extract_string(labels, '$[1]') AS label, json_extract_string(assignees, '$[0]') AS assignee, milestone_title, typeof(updated_at) AS ty FROM raw.issues WHERE project_id = 201 AND iid = 5");
    assert.deepEqual(i, { reference: 'other-team/infra#5', author_username: 'dev1', label: 'priority::high', assignee: 'dev6', milestone_title: null, ty: 'TIMESTAMP WITH TIME ZONE' });
    assert.equal(await n("SELECT count(*) AS n FROM raw.merge_requests WHERE project_id = 101 AND iid = 15 AND state = 'merged' AND merge_user_username = 'dev3'"), 1);
    assert.equal(await n('SELECT count(*) AS n FROM raw.pipelines WHERE project_id = 102'), 0);
    assert.equal(await n('SELECT count(*) AS n FROM raw.commits'), 325);
    assert.equal(await n("SELECT count(*) AS n FROM raw.projects WHERE path_with_namespace = 'rosetta/data/warehouse' AND archived AND namespace_path = 'rosetta/data'"), 1);
    assert.equal(await n("SELECT count(*) AS n FROM raw.groups WHERE full_path IN ('rosetta', 'rosetta/data')"), 2);
    assert.equal(await n("SELECT count(*) AS n FROM raw.releases WHERE project_id = 101 AND tag_name = 'v1.9.0'"), 1);
    const issuePages = requests.filter((r) => r.path === '/api/v4/projects/101/issues');
    assert.ok(issuePages.some((r) => r.query.get('page') === '3'), 'the Link header was followed');
    assert.ok(issuePages.every((r) => r.query.get('scope') === 'all' && r.query.get('order_by') === 'updated_at' && r.query.get('sort') === 'asc' && r.query.get('per_page') === '100'));
    assert.ok(requests.some((r) => r.path === '/api/v4/projects/other-team%2Finfra'), 'a project is asked for by its encoded path');
    assert.ok(requests.some((r) => r.path === '/api/v4/groups/rosetta/projects' && r.query.get('include_subgroups') === 'true' && r.query.get('with_shared') === 'false'));
    assert.ok(requests.every((r) => !/\/projects\/102\/(pipelines|repository)/.test(r.path)), 'features that are off are not asked for');
    assert.ok(requests.every((r) => r.headers['private-token'] === api.token || r.path === '/api/v4/user'));
  },
});
