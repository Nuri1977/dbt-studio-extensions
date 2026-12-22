'use strict';
// End to end against recorded Linear responses (tests/recorded/linearApi.js):
// check, discover, a first sync of every stream into a DuckDB warehouse (with
// one rate limit answer on the way), then new and changed issues and
// comments and an incremental sync. Needs INLET_DUCKDB_NODE_API (see
// ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createLinearApi } = require('./recorded/linearApi');
const connector = require('../main');

const api = createLinearApi();
const config = { api_key: api.key, start_date: '2025-01-01' };

runRecordedApiSuite({
  name: 'Linear',
  type: 'source-linear',
  connector,
  api: { origins: { 'https://api.linear.app': api.handler }, advance: api.advance },
  config,
  badConfig: { api_key: 'lin_api_wrong' },
  badMessage: /Linear refused the API key: Authentication required, not authenticated/,
  streams: ['teams', 'users', 'workflow_states', 'labels', 'projects', 'cycles', 'issues', 'comments'],
  first: { teams: 3, users: 20, workflow_states: 15, labels: 8, projects: 5, cycles: 6, issues: 450, comments: 260 },
  // 4 new and 2 changed issues, 3 new comments, and the newest record of the
  // last sync again (the filter is gte).
  second: { teams: 3, users: 20, workflow_states: 15, labels: 8, projects: 5, cycles: 6, issues: 7, comments: 4 },
  after: async ({ n, warehouse, requests }) => {
    assert.equal(await n('SELECT count(*) AS n FROM raw.issues'), 454);
    const [i] = await warehouse("SELECT identifier, state, state_type, priority_label, json_extract_string(labels, '$[0]') AS label, completed_at IS NOT NULL AS done FROM raw.issues WHERE number = 11");
    assert.deepEqual(i, { identifier: 'OPS-11', state: 'Done', state_type: 'completed', priority_label: 'Urgent', label: 'Bug', done: true });
    assert.equal(await n("SELECT count(*) AS n FROM raw.projects WHERE status_type = 'started'"), 2);
    assert.ok(requests.filter((r) => /issues \(first/.test(r.body.query) && r.body.variables.after).length >= 4, 'issues were paged');
  },
});
