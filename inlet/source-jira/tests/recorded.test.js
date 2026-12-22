'use strict';
// End to end against recorded Jira Cloud responses (tests/recorded/jiraApi.js):
// check, discover, a first sync of every stream into a DuckDB warehouse
// (with one rate limit answer on the way), then new and changed issues,
// comments and worklogs, and an incremental sync. Needs INLET_DUCKDB_NODE_API
// (see ../../core/tests/support/studio.js); skipped without it.
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createJiraApi, commentsOf } = require('./recorded/jiraApi');
const connector = require('../main');

const api = createJiraApi();
const config = { site: 'https://rosetta.atlassian.net/jira/software', email: api.email, api_token: api.apiToken, projects: [], start_date: '2025-01-01', sprints: true };
const comments = (list, extra = {}) => list.reduce((s, n) => s + commentsOf(n, extra[n] || 0).length, 0);
const range = (a, b) => Array.from({ length: b - a + 1 }, (_, k) => a + k);

runRecordedApiSuite({
  name: 'Jira',
  type: 'source-jira',
  connector,
  api: { origins: { 'https://rosetta.atlassian.net': api.handler }, advance: api.advance },
  config,
  badConfig: { ...config, api_token: 'wrong' },
  badMessage: /refused the sign-in to rosetta\.atlassian\.net/,
  streams: ['issues', 'issue_comments', 'worklogs', 'projects', 'users', 'sprints'],
  first: { issues: 300, issue_comments: comments(range(1, 300)), worklogs: 400, projects: 3, users: 25, sprints: 12 },
  // New and changed records, plus the newest of the last sync again (JQL from its minute; worklogs from a millisecond
  // before it). For comments that is issue 299, the newest issue that had comments (300 has none).
  second: { issues: 11, issue_comments: comments([301, 302, 303, 304, 305, 306, 11, 45, 120, 250, 299], { 45: 1 }), worklogs: 13, projects: 3, users: 25, sprints: 12 },
  after: async ({ warehouse, n, requests }) => {
    assert.equal(await n('SELECT count(*) AS n FROM raw.issues'), 306);
    const [i] = await warehouse("SELECT key, project_key, issue_type, status, status_category, priority, json_extract(custom_fields, '$.customfield_10016')::INTEGER AS points, json_extract_string(description, '$.content[0].content[0].text') AS text, typeof(updated) AS t FROM raw.issues WHERE key = 'ROS-13'");
    assert.deepEqual(i, { key: 'ROS-13', project_key: 'ROS', issue_type: 'Story', status: 'In Progress', status_category: 'indeterminate', priority: 'Medium', points: 6, text: 'Steps for issue 13.', t: 'TIMESTAMP WITH TIME ZONE' });
    assert.equal(await n("SELECT count(*) AS n FROM raw.issues WHERE key = 'OPS-120' AND status = 'Done'"), 1);
    assert.equal(await n("SELECT count(*) AS n FROM raw.issue_comments WHERE issue_key = 'ROS-13'"), 24, 'an issue with more than 20 comments has all of them');
    assert.equal(await n("SELECT count(*) AS n FROM raw.issue_comments WHERE issue_key = 'OPS-45'"), 2);
    assert.equal(await n('SELECT sum(time_spent_seconds)::INTEGER AS n FROM raw.worklogs WHERE id IN (\'30005\', \'30006\')'), 14400);
    assert.equal(await n('SELECT count(*) AS n FROM raw.sprints WHERE id = 14'), 1, 'a sprint shared by two boards is kept once');
    assert.equal(await n("SELECT count(*) AS n FROM raw.users WHERE account_type = 'app'"), 3);
    const searches = requests.filter((r) => r.path === '/rest/api/3/search/jql');
    const last = searches[searches.length - 1].body;
    assert.match(last.jql, /^updated >= "\d{4}-\d{2}-\d{2} \d{2}:\d{2}" ORDER BY updated ASC$/);
    assert.ok(requests.some((r) => /\/rest\/api\/3\/issue\/\d+\/comment$/.test(r.path)), 'long comment lists were read from the issue');
  },
});
