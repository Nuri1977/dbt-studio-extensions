'use strict';
// End to end against recorded Clockify responses
// (tests/recorded/clockifyApi.js, sample data written by hand in the shape of
// Clockify's API documentation, not captured from a real account): check,
// discover, a first sync of every stream into a DuckDB warehouse (with one
// rate limit answer on the way), then new data and an incremental sync.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createClockifyApi, ORIGIN, WS } = require('./recorded/clockifyApi');
const connector = require('../main');

const DAY = 86400000;
const api = createClockifyApi();
const day = (t) => new Date(t).toISOString().slice(0, 10);
// The EU region; two of the three workspaces; 200 days back.
const config = { api_key: ` ${api.key} `, region: 'euc1', workspace_ids: `${WS[0]}, ${WS[1]}`, start_date: day(Date.now() - 200 * DAY), lookback_days: 7 };

runRecordedApiSuite({
  name: 'Clockify',
  type: 'source-clockify',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config,
  badConfig: { ...config, api_key: 'wrong' },
  badMessage: /Clockify \(euc1\.clockify\.me\) refused the API key \(Full authentication is required to access this resource\)/,
  streams: ['user', 'workspaces', 'users', 'user_groups', 'clients', 'projects', 'tasks', 'tags', 'time_entries'],
  // The user; two workspaces (the second is empty); the first one's users
  // over pages of 200, groups, clients, 230 projects over two pages, two
  // tasks for every fifth project, tags, and 200 days of time entries for
  // each of its six users who are not deleted (the pending one has none).
  first: { user: 1, workspaces: 2, users: 8, user_groups: 3, clients: 12, projects: 230, tasks: 92, tags: 15, time_entries: 2400 },
  // Time entries from 7 days before the newest one read (worker 0's, so one
  // more for worker 0 than for the others) and the three new ones, one of
  // them still running. The rest read whole (a new project).
  second: { user: 1, workspaces: 2, users: 8, user_groups: 3, clients: 12, projects: 231, tasks: 94, tags: 15, time_entries: 88 },
  after: async ({ n, warehouse, requests }) => {
    assert.ok(requests.every((r) => r.headers['x-api-key'] === api.key || r.headers['x-api-key'] === 'wrong'), 'the key on every request, trimmed');
    const projects = requests.filter((r) => r.path === `/api/v1/workspaces/${WS[0]}/projects`);
    assert.deepEqual([...new Set(projects.map((r) => r.query.get('page')))].slice(0, 2), ['1', '2']);
    assert.ok(projects.every((r) => r.query.get('page-size') === '200'));
    const entries = requests.filter((r) => /\/time-entries$/.test(r.path));
    assert.equal(entries[0].query.get('start'), `${config.start_date}T00:00:00Z`, 'from the start date');
    assert.ok(entries.every((r) => /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(r.query.get('start'))), 'whole seconds with Z');
    assert.ok(!entries.some((r) => r.path.includes('65b000000000000000000007')), 'not the deleted user');
    assert.ok(!requests.some((r) => r.path.includes(WS[2])), 'the third workspace is not read');
    assert.equal(await n('SELECT count(*) AS n FROM raw.time_entries'), 2403);
    assert.equal(await n('SELECT count(*) AS n FROM raw.time_entries WHERE "end" IS NULL'), 1, 'the running entry');
    const [e] = await warehouse("SELECT user_id, billable, hourly_rate, currency, duration, json_array_length(tag_ids)::INTEGER AS tags, typeof(start) AS ty FROM raw.time_entries WHERE id = '66c000000000000000000599'");
    assert.deepEqual(e, { user_id: '65b000000000000000000000', billable: false, hourly_rate: null, currency: null, duration: 'PT2H29M', tags: 1, ty: 'TIMESTAMP WITH TIME ZONE' });
    const [w] = await warehouse(`SELECT currency_code, hourly_rate, cost_rate, subdomain FROM raw.workspaces WHERE id = '${WS[0]}'`);
    assert.deepEqual(w, { currency_code: 'EUR', hourly_rate: 45, cost_rate: 20, subdomain: 'acme' });
    const [t] = await warehouse("SELECT status, workspace_id, json_array_length(assignee_ids)::INTEGER AS a FROM raw.tasks WHERE id = '68e000000000000000000011'");
    assert.deepEqual(t, { status: 'DONE', workspace_id: WS[0], a: 1 });
  },
});
