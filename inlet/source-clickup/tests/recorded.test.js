'use strict';
// End to end against recorded ClickUp responses (tests/recorded/clickupApi.js):
// check, discover, a first sync of every stream into a DuckDB warehouse (with
// one rate limit answer on the way), then new and closed tasks and an
// incremental sync. Needs INLET_DUCKDB_NODE_API (see
// ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createClickupApi } = require('./recorded/clickupApi');
const connector = require('../main');

const api = createClickupApi();
const config = { api_token: api.token, start_date: '2025-01-01' };

runRecordedApiSuite({
  name: 'ClickUp',
  type: 'source-clickup',
  connector,
  api: { origins: { 'https://api.clickup.com': api.handler }, advance: api.advance },
  config,
  badConfig: { api_token: 'pk_wrong' },
  badMessage: /ClickUp refused the token: Token invalid/,
  streams: ['workspaces', 'members', 'spaces', 'folders', 'lists', 'folderless_lists', 'tasks'],
  // Spaces: the archived one left out (and its folderless list); tasks: 260
  // (three pages) + 40.
  first: { workspaces: 2, members: 11, spaces: 3, folders: 4, lists: 6, folderless_lists: 2, tasks: 300 },
  second: { workspaces: 2, members: 11, spaces: 3, folders: 4, lists: 6, folderless_lists: 2, tasks: 5 },
  after: async ({ n, warehouse, requests }) => {
    assert.equal(await n('SELECT count(*) AS n FROM raw.tasks'), 303);
    assert.equal(await n("SELECT count(*) AS n FROM raw.tasks WHERE workspace_id = '9010000002' AND status_type = 'closed'"), 10);
    const [t] = await warehouse("SELECT custom_id, status, priority, json_extract_string(tags, '$[0]') AS tag, json_array_length(assignee_ids)::INTEGER AS assignees, time_estimate::INTEGER AS estimate, date_created::VARCHAR AS created FROM raw.tasks WHERE id = '860000072'");
    assert.deepEqual(t, { custom_id: 'ROS-72', status: 'to do', priority: 'high', tag: 'urgent', assignees: 0, estimate: 7200000, created: '2025-01-07 00:00:00+00' });
    assert.ok(requests.some((r) => /\/task$/.test(r.path) && r.query.get('page') === '2'), 'pages were followed');
    assert.ok(requests.filter((r) => /\/(space|folder|list)$/.test(r.path)).every((r) => r.query.get('archived') === 'false'), 'archived spaces, folders and lists are left out');
  },
});
