'use strict';
// End to end against recorded Asana responses (tests/recorded/asanaApi.js):
// check, discover, a first sync of every stream of two workspaces into a
// DuckDB warehouse (with one rate limit answer on the way), then new and
// completed tasks and an incremental sync. Needs INLET_DUCKDB_NODE_API (see
// ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createAsanaApi } = require('./recorded/asanaApi');
const connector = require('../main');

const api = createAsanaApi();
const config = { access_token: api.token, start_date: '2025-01-01' };

runRecordedApiSuite({
  name: 'Asana',
  type: 'source-asana',
  connector,
  api: { origins: { 'https://app.asana.com': api.handler }, advance: api.advance },
  config,
  badConfig: { access_token: 'wrong' },
  badMessage: /Asana refused the token: Not Authorized/,
  streams: ['workspaces', 'users', 'teams', 'projects', 'sections', 'tasks', 'tags'],
  // Users: 15 + 3; teams: the organization only; tasks: 120 + 80 + 40 + 15 + 60 + 0.
  first: { workspaces: 2, users: 18, teams: 3, projects: 6, sections: 18, tasks: 315, tags: 10 },
  // Tasks: 4 new and 3 completed, and the most recently changed task of the
  // last sync again (modified_since is inclusive).
  second: { workspaces: 2, users: 18, teams: 3, projects: 6, sections: 18, tasks: 8, tags: 10 },
  after: async ({ n, warehouse, requests }) => {
    assert.equal(await n('SELECT count(*) AS n FROM raw.tasks'), 319);
    assert.equal(await n("SELECT count(*) AS n FROM raw.tasks WHERE project_gid = '1250000000000001' AND completed"), 29);
    const [t] = await warehouse("SELECT name, section, assignee_name, json_extract_string(custom_fields, '$[0].display_value') AS priority, json_extract_string(tags, '$[0]') AS tag, due_on::VARCHAR AS due FROM raw.tasks WHERE gid = '1300000000000006'");
    assert.deepEqual(t, { name: 'Task 6 of project 0', section: 'To do', assignee_name: 'User 6', priority: 'Low', tag: 'Urgent', due: '2025-01-08' });
    assert.equal(await n("SELECT count(*) AS n FROM raw.projects WHERE status = 'on_track'"), 1);
    assert.ok(requests.some((r) => r.path === '/api/1.0/tasks' && r.query.get('offset')), 'next_page was followed');
    assert.ok(!requests.some((r) => r.path === '/api/1.0/organizations/1100000000000002/teams'), 'a workspace that is not an organization has no teams to read');
  },
});
