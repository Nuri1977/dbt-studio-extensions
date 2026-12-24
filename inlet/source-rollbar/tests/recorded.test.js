'use strict';
// End to end against recorded Rollbar responses (tests/recorded/rollbarApi.js,
// sample data written by hand in the shape of Rollbar's API reference, not
// captured from a real account): check, discover, a first sync of every
// stream into a DuckDB warehouse (with one rate limit answer on the way),
// then new and changed data and an incremental sync. Needs
// INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createRollbarApi } = require('./recorded/rollbarApi');
const connector = require('../main');

const api = createRollbarApi();
// Tokens pasted with spaces around them; production items only.
const config = { project_access_token: ` ${api.projectToken} `, account_access_token: `${api.accountToken}\n`, start_date: '2025-01-01', environment: ' production ' };

runRecordedApiSuite({
  name: 'Rollbar',
  type: 'source-rollbar',
  connector,
  api: { origins: { [api.origin]: api.handler }, advance: api.advance },
  config,
  badConfig: { ...config, project_access_token: 'wrong' },
  badMessage: /Rollbar refused the project access token \(Invalid access token\)/,
  streams: ['items', 'occurrences', 'deploys', 'environments', 'projects', 'teams', 'users', 'team_projects', 'team_users'],
  // The 320 production items of 340; occurrences since the start date (792
  // of 3,000 are older); every deploy, environment, project, team and user;
  // each team's projects and users.
  first: { items: 320, occurrences: 2208, deploys: 45, environments: 4, projects: 3, teams: 4, users: 25, team_projects: 9, team_users: 24 },
  // Full refresh streams again in full (a new item, deploy, user and team
  // member); occurrences: the one at the saved ID, read again, and the
  // seven new ones.
  second: { items: 321, occurrences: 8, deploys: 46, environments: 4, projects: 3, teams: 4, users: 26, team_projects: 9, team_users: 25 },
  after: async ({ n, warehouse, requests }) => {
    const account = ['/api/1/projects', '/api/1/teams', '/api/1/users'];
    for (const r of requests) {
      const isAccount = account.includes(r.path) || r.path.startsWith('/api/1/team/');
      if (isAccount) assert.equal(r.headers['x-rollbar-access-token'], api.accountToken, r.path);
      else assert.ok([api.projectToken, 'wrong'].includes(r.headers['x-rollbar-access-token']), r.path);
    }

    assert.equal(await n("SELECT count(*) AS n FROM raw.items WHERE environment <> 'production'"), 0);
    const [i] = await warehouse('SELECT counter::INTEGER AS counter, level, status, framework, assigned_team_id::INTEGER AS team, typeof(last_occurrence_timestamp) AS ty, last_occurrence_timestamp::VARCHAR AS last FROM raw.items WHERE id = 272000007');
    assert.deepEqual(i, { counter: 8, level: 'critical', status: 'active', framework: 'browser-js', team: 12001, ty: 'TIMESTAMP WITH TIME ZONE', last: '2025-01-01 07:00:00+00' });
    const [resolved] = await warehouse('SELECT status, resolved_in_version FROM raw.items WHERE id = 272000002');
    assert.deepEqual(resolved, { status: 'resolved', resolved_in_version: 'v2.0.0' }, 'the changed item, read again');

    assert.equal(await n('SELECT count(*) AS n FROM raw.occurrences'), 2215);
    assert.equal(await n("SELECT count(*) AS n FROM raw.occurrences WHERE timestamp < TIMESTAMPTZ '2025-01-01 00:00:00+00'"), 0, 'none older than the start date');
    const [o] = await warehouse("SELECT item_id::INTEGER AS item_id, environment, level, code_version, server_host, request_method, person_username, body->'trace'->'exception'->>'class' AS cls, data->'notifier'->>'name' AS notifier FROM raw.occurrences WHERE id = 200000902");
    assert.deepEqual(o, { item_id: 272000222, environment: 'production', level: 'critical', code_version: 'v1.2.0', server_host: null, request_method: 'GET', person_username: 'customer22', cls: 'TypeError', notifier: 'rollbar-browser-js' });
    assert.equal(await n("SELECT count(*) AS n FROM raw.occurrences WHERE (body->'message') IS NOT NULL"), 370);

    const [d] = await warehouse('SELECT environment, status, revision, user_id::INTEGER AS user_id, start_time::VARCHAR AS start FROM raw.deploys WHERE id = 9000011');
    assert.deepEqual(d, { environment: 'production', status: 'failed', revision: '0011f3c2b1a09e8d7c6b5a4f3e2d1c0b9a8f7e6d', user_id: 6, start: '2025-01-12 00:00:00+00' });
    assert.deepEqual(await warehouse('SELECT environment, visible FROM raw.environments ORDER BY id'), [
      { environment: 'production', visible: true }, { environment: 'staging', visible: true }, { environment: 'development', visible: true }, { environment: 'qa', visible: false },
    ]);
    const [p] = await warehouse("SELECT name, status, timezone, encryption_at_rest, settings_data->'grouping'->>'auto_upgrade' AS auto FROM raw.projects WHERE id = 178029");
    assert.deepEqual(p, { name: 'shop-web', status: 'enabled', timezone: 'Europe/Skopje', encryption_at_rest: true, auto: 'true' });
    assert.equal((await warehouse("SELECT access_level FROM raw.teams WHERE name = 'Support'"))[0].access_level, 'view');
    assert.equal(await n("SELECT count(*) AS n FROM raw.users WHERE email LIKE '%@example.com'"), 26);
    assert.equal(await n('SELECT count(*) AS n FROM raw.team_projects WHERE team_id = 12003'), 3);
    assert.equal(await n('SELECT count(*) AS n FROM raw.team_users WHERE team_id = 12001 AND user_id = 26'), 1);

    const items = requests.filter((r) => r.path === '/api/1/items');
    assert.deepEqual(items.slice(0, 4).map((r) => [r.query.get('page'), r.query.get('environment')]), [['1', 'production'], ['2', 'production'], ['3', 'production'], ['4', 'production']], 'pages of 100 from 1, a short fourth page stops');
    const occ = requests.filter((r) => r.path === '/api/1/instances');
    assert.equal(occ[0].query.get('last_id'), null, 'the first page has no last_id');
    assert.ok(occ.every((r) => r.query.get('limit') === '500' && (r.query.get('last_id') === null || /^\d+$/.test(r.query.get('last_id')))));
    assert.equal(new Set(occ.filter((r) => r.query.get('last_id') === null).map((r) => r.query.toString())).size, 1, 'only the first page of each sync has no last_id');
    assert.ok(occ.filter((r) => r.query.get('last_id')).length >= 4, 'occurrences paged after the last ID');
    const deploys = requests.filter((r) => r.path === '/api/1/deploys');
    assert.deepEqual(deploys.slice(0, 4).map((r) => r.query.get('page')), ['1', '2', '3', '4'], 'deploys paged until an empty page');
  },
});
