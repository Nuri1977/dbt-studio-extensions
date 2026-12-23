'use strict';
// End to end against recorded Wrike responses (tests/recorded/wrikeApi.js,
// written by hand from Wrike's API reference, not captured from a real
// account): check, discover, a first sync of every stream into a DuckDB
// warehouse (with one rate limit answer on the way), then new and changed
// data and an incremental sync. Needs INLET_DUCKDB_NODE_API (see
// ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createWrikeApi, ORIGIN, WRONG_ORIGIN } = require('./recorded/wrikeApi');
const connector = require('../main');

const api = createWrikeApi();
// The account lives on the EU data center; the host is pasted as the whole
// address from the browser.
const config = { access_token: api.token, host: 'https://app-eu.wrike.com/workspace.htm?acc=1#path=folder', start_date: '2025-01-01', comment_window_days: 7 };

runRecordedApiSuite({
  name: 'Wrike',
  type: 'source-wrike',
  connector,
  api: { origins: { [ORIGIN]: api.handler, [WRONG_ORIGIN]: api.wrongHandler }, advance: api.advance },
  config,
  badConfig: { ...config, host: 'www.wrike.com' },
  badMessage: /Wrike refused the token \(Access token is unknown or invalid\)\. A token works only on the host of its account's data center/,
  streams: ['account', 'contacts', 'spaces', 'folders', 'projects', 'tasks', 'timelogs', 'comments', 'workflows', 'custom_statuses', 'custom_fields'],
  // Tasks and time logs changed since the start date (150 tasks and 60
  // time logs were last changed in 2024); subtasks included. Comments made
  // since the start date, in windows of 7 days (80 comments are older).
  first: { account: 1, contacts: 12, spaces: 3, folders: 14, projects: 6, tasks: 2150, timelogs: 1040, comments: 1720, workflows: 2, custom_statuses: 10, custom_fields: 5 },
  // In each incremental stream: the record at the saved cursor (Wrike's
  // filters include their start), read again, and the new and changed ones
  // (three new tasks and two completed, one of them last changed in 2024;
  // two new time logs and one changed; four new comments). The other
  // streams are full refresh (a new contact, folder and custom field).
  second: { account: 1, contacts: 13, spaces: 3, folders: 15, projects: 6, tasks: 6, timelogs: 4, comments: 5, workflows: 2, custom_statuses: 10, custom_fields: 6 },
  after: async ({ n, warehouse, requests }) => {
    assert.equal(await n('SELECT count(*) AS n FROM raw.tasks'), 2154, 'task 5 was last changed in 2024 and arrives when completed');
    const [t] = await warehouse("SELECT status, title, typeof(updated_date) AS ty, completed_date IS NOT NULL AS done FROM raw.tasks WHERE id = 'IEAAATSTKQ000400'");
    assert.deepEqual(t, { status: 'Completed', title: 'Task 400 (done)', ty: 'TIMESTAMP WITH TIME ZONE', done: true });
    const [u] = await warehouse("SELECT dates_type, start_date, duration_minutes::INTEGER AS d, json_array_length(responsible_ids)::INTEGER AS r, json_array_length(super_task_ids)::INTEGER AS sup, brief_description, billing_type, created_date = TIMESTAMPTZ '2025-01-02 12:15:00+00' AS at FROM raw.tasks WHERE id = 'IEAAATSTKQ000164'");
    assert.deepEqual(u, { dates_type: 'Planned', start_date: '2025-03-03T09:00:00', d: 960, r: 1, sup: 0, brief_description: 'Steps for task 164', billing_type: 'NonBillable', at: true });
    assert.equal(await n('SELECT count(*) AS n FROM raw.tasks WHERE json_array_length(super_task_ids) > 0'), 94, 'subtasks are read');
    assert.equal(await n("SELECT count(*) AS n FROM raw.tasks WHERE updated_date < TIMESTAMPTZ '2025-01-01 00:00:00+00'"), 0);
    assert.equal((await warehouse("SELECT hours FROM raw.timelogs WHERE id = 'IEAAATSTJQ000100'"))[0].hours, 7.5);
    assert.equal(await n('SELECT count(*) AS n FROM raw.timelogs'), 1042);
    assert.equal(await n('SELECT count(*) AS n FROM raw.comments'), 1724);
    assert.equal(await n("SELECT count(*) AS n FROM raw.comments WHERE text LIKE '<%'"), 0, 'comments come as plain text');
    assert.equal(await n("SELECT count(*) AS n FROM raw.comments WHERE type = 'Regular'"), 1724);
    assert.equal(await n('SELECT count(*) AS n FROM raw.comments WHERE folder_id IS NOT NULL AND task_id IS NULL'), 192);
    assert.equal(await n("SELECT count(*) AS n FROM raw.spaces WHERE archived"), 1, 'archived spaces are read too');
    const [p] = await warehouse("SELECT project_status, project_budget::INTEGER AS budget, project_start_date::VARCHAR AS s, json_array_length(project_owner_ids)::INTEGER AS owners FROM raw.projects WHERE id = 'IEAAATSTI4000102'");
    assert.deepEqual(p, { project_status: 'OnHold', budget: 1030000, s: '2025-02-01', owners: 2 });
    assert.equal(await n("SELECT count(*) AS n FROM raw.folders WHERE title LIKE 'Folder %'"), 15, 'folders and projects are apart');
    assert.deepEqual((await warehouse("SELECT workflow_id, \"group\" FROM raw.custom_statuses WHERE name = 'Live'"))[0], { workflow_id: 'IEAAATSTK77YYYYY', group: 'Completed' });
    const [c] = await warehouse("SELECT me, admin, role, primary_email FROM raw.contacts WHERE id = 'KUAA0000'");
    assert.deepEqual(c, { me: true, admin: true, role: 'User', primary_email: 'person0@example.com' });
    assert.equal((await warehouse('SELECT subscription_type FROM raw.account'))[0].subscription_type, 'Business');

    assert.ok(requests.every((r) => r.headers.authorization === `Bearer ${api.token}`), 'every request is signed with the Bearer token');
    const tasks = requests.filter((r) => r.path === '/api/v4/tasks');
    assert.equal(tasks[0].query.get('updatedDate'), '{"start":"2025-01-01T00:00:00Z"}');
    assert.ok(tasks.every((r) => r.query.get('sortField') === 'UpdatedDate' && r.query.get('sortOrder') === 'Asc' && r.query.get('subTasks') === 'true' && r.query.get('pageSize') === '1000'));
    assert.ok(tasks.every((r) => JSON.parse(r.query.get('fields')).includes('responsibleIds')), 'the fields are repeated on every page');
    assert.ok(tasks.filter((r) => r.query.get('nextPageToken')).length >= 2, 'tasks were paged with nextPageToken');
    assert.match(tasks[tasks.length - 1].query.get('updatedDate'), /^\{"start":"20\d\d-\d\d-\d\dT\d\d:\d\d:\d\dZ"\}$/, 'the incremental sync asks from the saved cursor, without milliseconds');
    const comments = requests.filter((r) => r.path === '/api/v4/comments');
    assert.equal(comments[0].query.get('createdDate'), '{"start":"2025-01-01T00:00:00Z","end":"2025-01-08T00:00:00Z"}');
    assert.ok(comments.every((r) => { const w = JSON.parse(r.query.get('createdDate')); return Date.parse(w.end) - Date.parse(w.start) <= 7 * 86400000; }), 'no comment window is longer than 7 days');
    assert.ok(comments.every((r) => r.query.get('plainText') === 'true' && r.query.get('limit') === '1000'));
    assert.ok(requests.filter((r) => r.path === '/api/v4/folders').every((r) => ['true', 'false'].includes(r.query.get('project'))));
    assert.equal(requests.filter((r) => r.path === '/api/v4/spaces')[0].query.get('withArchived'), 'true');
  },
});
