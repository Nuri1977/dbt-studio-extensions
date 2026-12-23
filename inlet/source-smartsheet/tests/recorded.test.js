'use strict';
// End to end against recorded Smartsheet responses
// (tests/recorded/smartsheetApi.js, written by hand from Smartsheet's API
// reference, not captured from a real account): check, discover, a first
// sync of every stream into a DuckDB warehouse (with one rate limit answer
// on the way), then new and changed rows and an incremental sync. Needs
// INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createSmartsheetApi, ORIGIN } = require('./recorded/smartsheetApi');
const connector = require('../main');

const api = createSmartsheetApi();
// Four of the five sheets (Archive is left out), named by name or ID.
const config = { token: api.token, region: 'us', sheets: `Project Plan, budget,${api.sheetId(3)} ,Hiring`, start_date: '2025-01-01' };

runRecordedApiSuite({
  name: 'Smartsheet',
  type: 'source-smartsheet',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config,
  badConfig: { ...config, token: 'wrong' },
  badMessage: /Smartsheet \(us region\) refused the token \(Your Access Token is invalid\. \(error 1002\)\)/,
  streams: ['sheets', 'columns', 'rows', 'workspaces', 'reports', 'dashboards', 'users', 'groups'],
  // Rows changed since the start date: 1000 of Project Plan's 1050 and all
  // 40 of Budget; Hiring has none, and Old Tracker (last changed in 2024)
  // is not asked for.
  first: { sheets: 4, columns: 23, rows: 1040, workspaces: 130, reports: 12, dashboards: 7, users: 130, groups: 4 },
  // Rows: the row at the saved cursor, read again, Project Plan's two new
  // rows and one changed, and Hiring's first row (Budget changed, but only
  // a column). The other streams are full refresh (a new column, a new user).
  second: { sheets: 4, columns: 24, rows: 5, workspaces: 130, reports: 12, dashboards: 7, users: 131, groups: 4 },
  after: async ({ n, warehouse, requests }) => {
    assert.equal(await n("SELECT count(*) AS n FROM raw.sheets WHERE name = 'Archive'"), 0, 'only the named sheets');
    assert.equal(await n('SELECT count(*) AS n FROM raw.rows'), 1043);
    assert.equal(await n("SELECT count(*) AS n FROM raw.rows WHERE modified_at < TIMESTAMPTZ '2025-01-01 00:00:00+00'"), 0, 'nothing before the start date');
    const [r] = await warehouse(`SELECT sheet_name, row_number::INTEGER AS num, "values"->>'Status' AS status, ("values"->>'Done')::BOOLEAN AS done, "values"->>'Assigned To' AS email, display_values->>'Assigned To' AS who, display_values->>'% Complete' AS pct, json_array_length(cells)::INTEGER AS cells, modified_by, typeof(modified_at) AS ty FROM raw.rows WHERE id = ${2331373580117892 + 100}`);
    assert.deepEqual(r, { sheet_name: 'Project Plan', num: 101, status: 'Complete', done: true, email: 'user2@example.com', who: 'User 2', pct: '0%', cells: 8, modified_by: 'user3@example.com', ty: 'TIMESTAMP WITH TIME ZONE' });
    const [h] = await warehouse("SELECT \"values\"->>'Candidate' AS candidate, \"values\"->>'Notes' AS notes, json_array_length(cells)::INTEGER AS cells, parent_id IS NULL AS top FROM raw.rows WHERE sheet_name = 'Hiring'");
    assert.deepEqual(h, { candidate: 'Candidate 0', notes: 'Notes 0', cells: 6, top: true });
    assert.equal(await n("SELECT count(*) AS n FROM raw.rows WHERE sheet_name = 'Project Plan' AND parent_id IS NOT NULL"), 901);
    const [c] = await warehouse("SELECT type, \"primary\", system_column_type, auto_number_format->>'prefix' AS prefix FROM raw.columns WHERE sheet_name = 'Project Plan' AND title = 'Row ID'");
    assert.deepEqual(c, { type: 'TEXT_NUMBER', primary: null, system_column_type: 'AUTO_NUMBER', prefix: 'R-' });
    assert.equal(await n("SELECT count(*) AS n FROM raw.columns WHERE sheet_name = 'Budget'"), 6);
    assert.equal(await n('SELECT count(*) AS n FROM raw.dashboards'), 7);
    assert.ok(requests.every((r) => r.headers.authorization === `Bearer ${api.token}` || r.headers.authorization === 'Bearer wrong'), 'a Bearer token');
    const rows = requests.filter((r) => /^\/2\.0\/sheets\/\d+$/.test(r.path));
    assert.ok(rows.every((r) => r.query.get('pageSize') === '500' && r.query.get('include') === 'writerInfo' && r.query.get('exclude') === 'nonexistentCells'));
    assert.ok(!rows.some((r) => r.path.endsWith(String(api.sheetId(3)))), 'Old Tracker, unchanged since the start, is never asked for its rows');
    assert.ok(!requests.some((r) => r.path.includes(String(api.sheetId(4)))), 'Archive is never asked for');
    const plan = rows.filter((r) => r.path.endsWith(String(api.sheetId(0))));
    assert.deepEqual(plan.map((r) => r.query.get('page')), ['1', '2', '3', '1'], 'Project Plan: two full pages, a third that repeats the last (stopped by totalRowCount), then one page');
    assert.equal(plan[0].query.get('rowsModifiedSince'), '2025-01-01T00:00:00.000Z');
    assert.ok(Date.parse(plan[3].query.get('rowsModifiedSince')) > Date.parse('2025-09-01'), 'the incremental sync asks from the saved cursor');
    const budget = rows.filter((r) => r.path.endsWith(String(api.sheetId(1))));
    assert.equal(budget.length, 2, 'Budget is asked again after its column changed');
    const workspaces = requests.filter((r) => r.path === '/2.0/workspaces');
    assert.deepEqual(workspaces.map((r) => [r.query.get('maxItems'), r.query.has('lastKey'), r.query.has('page')]), [['100', false, false], ['100', true, false], ['100', false, false], ['100', true, false]]);
    const users = requests.filter((r) => r.path === '/2.0/users');
    assert.deepEqual(users.map((r) => r.query.get('page')), ['1', '2', '1', '2'], 'users: two pages, stopped by totalPages');
  },
});
