'use strict';
// End to end against recorded Hubstaff responses
// (tests/recorded/hubstaffApi.js, sample data written by hand in the shape of
// Hubstaff's API documentation, not captured from a real account): check
// (with a refresh token that is replaced on each use), discover, a first
// sync of every stream into a DuckDB warehouse (with one rate limit answer
// on the way), then new data and an incremental sync. Needs
// INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createHubstaffApi, API, ACCOUNT, ORGS } = require('./recorded/hubstaffApi');
const connector = require('../main');

const DAY = 86400000;
const api = createHubstaffApi();
const day = (t) => new Date(t).toISOString().slice(0, 10);
// Two of the three organizations; 21 days back: three windows of 7 days of
// activities and one of 31 days of daily activities.
const config = { personal_access_token: ` ${api.pat} `, organization_ids: `${ORGS[0]},${ORGS[1]}`, start_date: day(Date.now() - 21 * DAY), lookback_days: 3 };

runRecordedApiSuite({
  name: 'Hubstaff',
  type: 'source-hubstaff',
  connector,
  api: { origins: { [API]: api.apiHandler, [ACCOUNT]: api.accountHandler }, advance: api.advance },
  config,
  badConfig: { ...config, personal_access_token: 'wrong' },
  badMessage: /Hubstaff refused the personal access token \(The provided authorization grant is invalid, expired, or revoked\)/,
  streams: ['organizations', 'members', 'users', 'projects', 'tasks', 'clients', 'teams', 'activities', 'daily_activities'],
  // Two organizations (the second has nothing); the first one's members and
  // their users, projects, tasks over two pages, clients and teams; 21 days
  // of activities (4 users, a slot every 2 hours) and their daily totals.
  first: { organizations: 2, members: 26, users: 26, projects: 45, tasks: 620, clients: 9, teams: 4, activities: 1008, daily_activities: 84 },
  // Activities from 3 days before the newest one already read, and the two
  // new ones; daily activities of the 4 days up to the newest day read. The
  // rest read whole (a new task).
  second: { organizations: 2, members: 26, users: 26, projects: 45, tasks: 621, clients: 9, teams: 4, activities: 150, daily_activities: 16 },
  after: async ({ n, warehouse, requests }) => {
    const tokens = requests.filter((r) => r.path === '/access_tokens');
    assert.ok(tokens.length >= 2, 'the access token was renewed');
    assert.ok(tokens.slice(1).some((r) => r.body.refresh_token !== api.pat), 'the replaced refresh token was used next');
    const acts = requests.filter((r) => r.path === `/v2/organizations/${ORGS[0]}/activities`);
    assert.ok(acts.every((r) => Date.parse(r.query.get('time_slot[stop]')) - Date.parse(r.query.get('time_slot[start]')) <= 7 * DAY), 'windows of 7 days at most');
    assert.equal(acts[0].query.get('time_slot[start]'), `${config.start_date}T00:00:00Z`);
    const tasks = requests.filter((r) => r.path === `/v2/organizations/${ORGS[0]}/tasks`);
    assert.ok(tasks.some((r) => r.query.get('page_start_id')), 'tasks paged with page_start_id');
    assert.ok(!requests.some((r) => r.path.includes(String(ORGS[2]))), 'the third organization is not read');
    assert.equal(await n('SELECT count(*) AS n FROM raw.activities'), 1010);
    const [a] = await warehouse('SELECT user_id::INTEGER AS u, tracked::INTEGER AS t, overall::INTEGER AS o, typeof(starts_at) AS ty, organization_id::INTEGER AS org FROM raw.activities ORDER BY starts_at, user_id LIMIT 1');
    assert.deepEqual(a, { u: 900, t: 600, o: 450, ty: 'TIMESTAMP WITH TIME ZONE', org: ORGS[0] });
    const [d] = await warehouse('SELECT tracked::INTEGER AS t, typeof(date) AS ty FROM raw.daily_activities ORDER BY date, user_id LIMIT 1');
    assert.deepEqual(d, { t: 7200, ty: 'DATE' });
    const [m] = await warehouse('SELECT membership_role, pay_rate FROM raw.members WHERE user_id = 900');
    assert.deepEqual(m, { membership_role: 'owner', pay_rate: 25 });
    assert.equal(await n("SELECT count(*) AS n FROM raw.users WHERE email LIKE '%@example.com'"), 26);
  },
});
