'use strict';
// End to end against recorded Toggl Track responses
// (tests/recorded/togglApi.js, written by hand from Toggl's API
// documentation, not captured from a real account): check, discover, a first
// sync of every stream into a DuckDB warehouse (with one rate limit answer on
// the way), then new and changed data and an incremental sync. Needs
// INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createTogglApi, ORIGIN } = require('./recorded/togglApi');
const connector = require('../main');

const api = createTogglApi();
const DAY = 86400000;
const day = (t) => new Date(t).toISOString().slice(0, 10);
// 500 days back: two report windows of a year per workspace. The third
// workspace is left out by the Workspace IDs setting.
const config = { api_token: ` ${api.token} `, start_date: day(api.MIDNIGHT - 500 * DAY), workspace_ids: '1000001, 1000002', lookback_days: 14, report_page_size: 200 };

runRecordedApiSuite({
  name: 'Toggl Track',
  type: 'source-toggl',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config,
  badConfig: { ...config, api_token: 'wrong' },
  badMessage: /Toggl Track refused the API token \(Incorrect username and\/or password\)/,
  streams: ['me', 'organizations', 'workspaces', 'workspace_users', 'groups', 'projects', 'clients', 'tags', 'tasks', 'time_entries'],
  // Two of the three workspaces; projects and tasks whole on the first sync
  // (deleted projects come only with since); clients archived too; time
  // entries from the day before the start date: all 1,500 of workspace 1 and
  // 251 of workspace 2's 300.
  first: { me: 1, organizations: 1, workspaces: 2, workspace_users: 17, groups: 4, projects: 475, clients: 45, tags: 260, tasks: 260, time_entries: 1751 },
  // Projects and tasks changed within 10 minutes before the saved cursor,
  // and the new and changed ones (two new projects, one deleted, one
  // renamed; a new task and one done); time entries of the last 14 days
  // (and the day before), read again, and four new ones. The other streams
  // are full refresh.
  second: { me: 1, organizations: 1, workspaces: 2, workspace_users: 18, groups: 4, projects: 5, clients: 46, tags: 261, tasks: 3, time_entries: 76 },
  after: async ({ n, warehouse, requests }) => {
    // 475 from the first sync and the two new ones; the deleted one was
    // already there and only changed. The five projects deleted long ago
    // never come: without since Toggl leaves deleted projects out, and they
    // were deleted before the saved cursor.
    assert.equal(await n('SELECT count(*) AS n FROM raw.projects'), 477);
    assert.equal((await warehouse('SELECT status FROM raw.projects WHERE id = 200000010'))[0].status, 'deleted', 'a deleted project comes with since');
    assert.equal((await warehouse('SELECT name FROM raw.projects WHERE id = 210000004'))[0].name, 'Project 4 (renamed)');
    const [p] = await warehouse('SELECT workspace_id::INTEGER AS workspace_id, client_id::INTEGER AS client_id, billable, rate, currency, estimated_seconds::INTEGER AS estimated_seconds, start_date::VARCHAR AS sd, typeof("at") AS ty FROM raw.projects WHERE id = 200000002');
    assert.deepEqual(p, { workspace_id: 1000001, client_id: 300002, billable: true, rate: 85.5, currency: 'EUR', estimated_seconds: null, sd: '2024-12-02', ty: 'TIMESTAMP WITH TIME ZONE' });
    assert.equal(await n('SELECT count(*) AS n FROM raw.tasks'), 261);
    assert.equal((await warehouse('SELECT active FROM raw.tasks WHERE id = 400000005'))[0].active, false);
    assert.equal(await n('SELECT count(*) AS n FROM raw.clients WHERE archived'), 8);
    assert.equal(await n('SELECT count(*) AS n FROM raw.workspaces WHERE id = 1000003'), 0);
    assert.equal((await warehouse('SELECT json_array_length(user_ids)::INTEGER AS n FROM raw.groups WHERE group_id = 800010'))[0].n, 5);
    assert.equal(await n('SELECT count(*) AS n FROM raw.time_entries'), 1755);
    assert.equal((await warehouse('SELECT description FROM raw.time_entries WHERE id = 3000000004'))[0].description, 'Work item 4 (edited)', 'an entry edited within the days read again');
    const [e] = await warehouse('SELECT workspace_id::INTEGER AS workspace_id, user_id::INTEGER AS user_id, username, project_id::INTEGER AS project_id, task_id::INTEGER AS task_id, billable, seconds::INTEGER AS seconds, json_array_length(tag_ids)::INTEGER AS tags, billable_amount_in_cents::INTEGER AS cents, (epoch(stop) - epoch(start))::INTEGER AS span, typeof(start) AS ty FROM raw.time_entries WHERE id = 3000000012');
    assert.deepEqual(e, { workspace_id: 1000001, user_id: 7000000, username: 'Member 0', project_id: 200000013, task_id: 400000012, billable: true, seconds: 5400, tags: 2, cents: 12825, span: 5400, ty: 'TIMESTAMP WITH TIME ZONE' });
    const [z] = await warehouse("SELECT strftime(start AT TIME ZONE 'UTC', '%H:%M') AS utc FROM raw.time_entries WHERE id = 3000000001");
    assert.equal(z.utc, '15:00', 'a start with a zone offset is stored as the same moment');
    assert.equal((await warehouse('SELECT fullname, default_workspace_id FROM raw.me'))[0].fullname, 'Member 0');

    const basic = `Basic ${Buffer.from(`${api.token}:api_token`).toString('base64')}`;
    assert.ok(requests.every((r) => r.headers.authorization === basic || r.headers.authorization === `Basic ${Buffer.from('wrong:api_token').toString('base64')}`), 'basic auth with the token and api_token');
    assert.ok(!requests.some((r) => r.path.includes('1000003')), 'the left-out workspace is never asked for');
    const projects = requests.filter((r) => r.path === '/api/v9/workspaces/1000001/projects');
    assert.ok(projects.every((r) => r.query.get('active') === 'both' && r.query.get('per_page') === '200'));
    assert.deepEqual(projects.filter((r) => !r.query.get('since')).map((r) => r.query.get('page')), ['1', '2', '3'], 'the first sync pages projects without since');
    assert.match(projects[projects.length - 1].query.get('since'), /^\d{10}$/, 'the incremental sync sends since as a UNIX time');
    const tasks = requests.filter((r) => r.path === '/api/v9/workspaces/1000001/tasks');
    assert.deepEqual(tasks.filter((r) => !r.query.get('since')).map((r) => r.query.get('page')), ['1', '2', '3'], 'tasks page by the per_page Toggl answers until total_count');
    assert.ok(tasks.every((r) => r.query.get('active') === 'both'));
    assert.ok(requests.filter((r) => r.path.endsWith('/clients')).every((r) => r.query.get('status') === 'both'));
    assert.deepEqual(requests.filter((r) => r.path === '/api/v9/workspaces/1000001/tags').map((r) => r.query.get('page')), ['1', '2', '1', '2']);
    const reports = requests.filter((r) => r.path === '/reports/api/v3/workspace/1000001/search/time_entries');
    assert.ok(reports.every((r) => r.method === 'POST' && r.body.page_size === 200 && r.body.order_by === 'date' && r.body.order_dir === 'ASC'));
    const windows = [...new Set(reports.map((r) => `${r.body.start_date}..${r.body.end_date}`))];
    assert.equal(windows.length, 3, 'two windows on the first sync, one on the second');
    assert.equal(reports[0].body.start_date, day(api.MIDNIGHT - 501 * 86400000), 'the report starts the day before the start date');
    assert.equal(reports[0].body.first_row_number, null);
    assert.deepEqual(reports.slice(0, 5).map((r) => r.body.first_row_number), [null, 201, 401, 601, 801], 'pages follow X-Next-Row-Number');
    assert.equal(reports[reports.length - 1].body.start_date, day(api.MIDNIGHT - 16 * 86400000), 'the incremental report starts 14 days (and one) before the newest entry');
  },
});
