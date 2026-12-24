'use strict';
// End to end against recorded Todoist responses (tests/recorded/todoistApi.js,
// sample data written by hand in the shape of Todoist's API reference, not
// captured from a real account): check, discover, a first sync of every
// stream into a DuckDB warehouse (with one rate limit answer on the way),
// then new and changed data and an incremental sync. Needs
// INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createTodoistApi } = require('./recorded/todoistApi');
const connector = require('../main');

const api = createTodoistApi();
// The token pasted with spaces around it; task comments and the activity log on.
const config = { api_token: ` ${api.token} `, start_date: '2025-01-01', lookback_minutes: 60, include_task_comments: true, include_activity: true };

runRecordedApiSuite({
  name: 'Todoist',
  type: 'source-todoist',
  connector,
  api: { origins: { [api.origin]: api.handler }, advance: api.advance },
  config,
  badConfig: { ...config, api_token: 'wrong' },
  badMessage: /Todoist refused the API token \(Invalid token\)/,
  streams: ['user', 'projects', 'archived_projects', 'collaborators', 'sections', 'tasks', 'completed_tasks', 'labels', 'project_comments', 'task_comments', 'activities'],
  // Every project, section, active task and label; collaborators of the
  // three shared projects; completed tasks since the start date (one every
  // 8 hours for 200 days), read in 30-day windows; comments of each project
  // and of each active task; every activity log event since the start date.
  first: { user: 1, projects: 12, archived_projects: 4, collaborators: 12, sections: 40, tasks: 450, completed_tasks: 600, labels: 15, project_comments: 12, task_comments: 90, activities: 480 },
  // Full refresh streams again in full (a new project and a new task);
  // completed tasks and activity log events: those from an hour before the
  // saved cursor (read again), and the new ones.
  second: { user: 1, projects: 13, archived_projects: 4, collaborators: 12, sections: 40, tasks: 451, completed_tasks: 4, labels: 15, project_comments: 12, task_comments: 90, activities: 5 },
  after: async ({ n, warehouse, requests }) => {
    assert.ok(requests.filter((r) => r.headers.authorization !== 'Bearer wrong').every((r) => r.headers.authorization === `Bearer ${api.token}`), 'the token on every request, trimmed');

    const [u] = await warehouse('SELECT email, full_name, timezone, is_premium, karma FROM raw."user"');
    assert.deepEqual(u, { email: 'reader@example.com', full_name: 'Sam Reader', timezone: 'Europe/Skopje', is_premium: true, karma: 4821 });
    const [t] = await warehouse("SELECT content, project_id, priority::INTEGER AS priority, labels->>0 AS label, due_date, due_is_recurring, typeof(added_at) AS ty FROM raw.tasks WHERE id = '6Xtask0000000012'");
    assert.deepEqual(t, { content: 'Task 12', project_id: '6Xproj0000000000', priority: 1, label: 'work', due_date: '2027-01-04', due_is_recurring: true, ty: 'TIMESTAMP WITH TIME ZONE' });
    assert.equal((await warehouse("SELECT content FROM raw.tasks WHERE id = '6Xtask0000000003'"))[0].content, 'Task 3 (renamed)');
    assert.equal(await n('SELECT count(*) AS n FROM raw.completed_tasks'), 603);
    assert.equal(await n('SELECT count(*) AS n FROM raw.completed_tasks WHERE checked AND completed_at IS NOT NULL'), 603);
    assert.equal(await n("SELECT count(*) AS n FROM raw.collaborators WHERE project_id = '6Xproj0000000004'"), 4);
    assert.equal(await n('SELECT count(*) AS n FROM raw.projects WHERE is_shared'), 3);
    const [c] = await warehouse("SELECT task_id, project_id, content, file_attachment->>'file_name' AS file FROM raw.task_comments WHERE id = '7Tc0000200'");
    assert.deepEqual(c, { task_id: '6Xtask0000000020', project_id: '6Xproj0000000008', content: 'Comment 20', file: 'notes-20.pdf' });
    assert.equal(await n('SELECT count(*) AS n FROM raw.activities'), 482);
    assert.equal(await n('SELECT count(*) AS n FROM raw.activities WHERE id IS NULL'), 49, 'events without an id are kept, keyed by object, type and date');

    const done = requests.filter((r) => r.path === '/api/v1/tasks/completed/by_completion_date');
    assert.equal(done[0].query.get('since'), '2025-01-01T00:00:00.000Z', 'completed tasks from the start date');
    assert.ok(done.every((r) => Date.parse(r.query.get('until')) - Date.parse(r.query.get('since')) <= 30 * 86400000), 'in windows of at most 30 days');
    assert.ok(done.every((r) => r.query.get('limit') === '200'));
    const tasks = requests.filter((r) => r.path === '/api/v1/tasks');
    assert.deepEqual(tasks.slice(0, 3).map((r) => [r.query.get('limit'), Boolean(r.query.get('cursor'))]), [['200', false], ['200', true], ['200', true]]);
    assert.ok(requests.filter((r) => r.path === '/api/v1/comments').every((r) => Boolean(r.query.get('task_id')) !== Boolean(r.query.get('project_id'))), 'comments by task or by project, never both');
    const user = requests.find((r) => r.path === '/api/v1/user');
    assert.equal(user.query.get('limit'), null, 'no paging on /user');
    const acts = requests.filter((r) => r.path === '/api/v1/activities');
    assert.equal(acts[0].query.get('date_from'), '2025-01-01T00:00:00.000Z');
  },
});
