'use strict';
// End to end against recorded Opsgenie responses (tests/recorded/opsgenieApi.js,
// sample data written by hand in the shape of Opsgenie's API reference, not
// captured from a real account): check, discover, a first sync of every
// stream into a DuckDB warehouse (with one rate limit answer on the way),
// then new and changed data and an incremental sync. Needs
// INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createOpsgenieApi } = require('./recorded/opsgenieApi');
const connector = require('../main');

const api = createOpsgenieApi();
// A key pasted with spaces and the GenieKey word in front, in the EU region.
const config = { region: 'eu', api_key: ` GenieKey ${api.apiKey} `, start_date: api.startDate, alerts_query: '', lookback_minutes: 5, include_incidents: true };

runRecordedApiSuite({
  name: 'Opsgenie',
  type: 'source-opsgenie',
  connector,
  api: { origins: { [api.origin]: api.handler }, advance: api.advance },
  config,
  badConfig: { ...config, api_key: '00000000-0000-0000-0000-000000000000' },
  badMessage: /Opsgenie \(eu\) refused the API key \(Could not authenticate\)/,
  streams: ['alerts', 'incidents', 'users', 'teams', 'team_members', 'schedules', 'schedule_rotations', 'escalations', 'services', 'integrations', 'heartbeats'],
  // Alerts and incidents changed since the start date (650 of 1,250 alerts,
  // 60 of 140 incidents), read newest change first until a page reaches
  // older ones; every user, team, team member (3 to 11 a team), schedule,
  // rotation (1 to 3 a schedule), escalation, service, integration and
  // heartbeat.
  first: { alerts: 650, incidents: 60, users: 230, teams: 9, team_members: 63, schedules: 6, schedule_rotations: 12, escalations: 7, services: 130, integrations: 15, heartbeats: 11 },
  // Alerts: the one at the saved cursor (5 minutes of look-back), three new
  // and four changed (one created long before the start date); incidents:
  // a new one and the last one, resolved. The rest again in full, with a new
  // user, team member, rotation and service.
  second: { alerts: 8, incidents: 2, users: 231, teams: 9, team_members: 64, schedules: 6, schedule_rotations: 13, escalations: 7, services: 131, integrations: 15, heartbeats: 11 },
  after: async ({ n, warehouse, requests }) => {
    assert.ok(requests.every((r) => r.headers.authorization === `GenieKey ${api.apiKey}` || r.headers.authorization === 'GenieKey 00000000-0000-0000-0000-000000000000'), 'the key as GenieKey on every request, trimmed');

    assert.equal(await n('SELECT count(*) AS n FROM raw.alerts'), 654, '650, three new and the one created before the start date');
    const [a] = await warehouse("SELECT tiny_id, alias, status, acknowledged, priority, count::INTEGER AS count, integration_name, ack_time::INTEGER AS ack_time, close_time::INTEGER AS close_time, closed_by, responders->0->>'type' AS rtype, tags->>1 AS tag, typeof(updated_at) AS ty FROM raw.alerts WHERE tiny_id = '1601'");
    assert.deepEqual(a, { tiny_id: '1601', alias: 'host-1-disk', status: 'closed', acknowledged: true, priority: 'P2', count: 8, integration_name: 'Datadog', ack_time: 61000, close_time: 601000, closed_by: 'user1@example.com', rtype: 'team', tag: 'disk', ty: 'TIMESTAMP WITH TIME ZONE' });
    const [changed] = await warehouse("SELECT status, closed_by FROM raw.alerts WHERE tiny_id = '1010'");
    assert.deepEqual(changed, { status: 'closed', closed_by: 'user10@example.com' }, 'an old alert changed after the last sync is read');
    assert.equal(await n("SELECT count(*) AS n FROM raw.alerts WHERE tiny_id = '1900' AND status = 'closed'"), 1, 'the change replaced the row');
    assert.equal(await n('SELECT count(*) AS n FROM raw.alerts WHERE snoozed AND snoozed_until IS NOT NULL'), 13);

    assert.equal(await n('SELECT count(*) AS n FROM raw.incidents'), 61);
    const [i] = await warehouse("SELECT status, priority, json_array_length(impacted_services)::INTEGER AS impacted, responders->0->>'id' AS team FROM raw.incidents WHERE tiny_id = '81'");
    assert.deepEqual(i, { status: 'open', priority: 'P3', impacted: 2, team: 'c4d2bb00-0008-4008-8000-000000000008' });
    assert.equal((await warehouse("SELECT status FROM raw.incidents WHERE tiny_id = '140'"))[0].status, 'resolved');

    const [u] = await warehouse("SELECT full_name, role_name, blocked, verified, time_zone, user_address->>'city' AS city, tags->>0 AS tag FROM raw.users WHERE username = 'user010@example.com'");
    assert.deepEqual(u, { full_name: 'User 10', role_name: 'User', blocked: false, verified: true, time_zone: 'America/New_York', city: 'New York', tag: 'oncall' });
    assert.equal(await n("SELECT count(*) AS n FROM raw.users WHERE role_name = 'Owner'"), 1);
    const [m] = await warehouse("SELECT team_name, username, role FROM raw.team_members WHERE team_id = 'c4d2bb00-0002-4002-8000-000000000002' AND role = 'admin'");
    assert.deepEqual(m, { team_name: 'team-2', username: 'user040@example.com', role: 'admin' });
    assert.equal(await n("SELECT count(*) AS n FROM raw.team_members WHERE role = 'user'"), 55, 'members without a role are users');
    const [s] = await warehouse("SELECT timezone, enabled, owner_team_name, rotation_count::INTEGER AS rotations FROM raw.schedules WHERE name = 'schedule-2'");
    assert.deepEqual(s, { timezone: 'America/New_York', enabled: true, owner_team_name: 'team-2', rotations: 3 });
    assert.equal(await n('SELECT count(*) AS n FROM raw.schedules WHERE owner_team_id IS NULL'), 1);
    const [r] = await warehouse("SELECT schedule_name, type, length::INTEGER AS length, end_date IS NOT NULL AS ends, time_restriction->>'type' AS restriction, participants->1->>'name' AS team FROM raw.schedule_rotations WHERE name = 'Rota 2-1'");
    assert.deepEqual(r, { schedule_name: 'schedule-2', type: 'daily', length: 2, ends: false, restriction: 'time-of-day', team: 'team-2' });
    const [e] = await warehouse("SELECT owner_team_name, rules->1->>'notifyType' AS notify, rules->0->'recipient'->>'type' AS recipient, repeat->>'count' AS count FROM raw.escalations WHERE name = 'escalation-1'");
    assert.deepEqual(e, { owner_team_name: 'team-1', notify: 'all', recipient: 'schedule', count: '2' });
    assert.equal(await n('SELECT count(*) AS n FROM raw.escalations WHERE repeat IS NULL'), 3);
    assert.equal(await n('SELECT count(*) AS n FROM raw.services WHERE is_external'), 8);
    assert.equal(await n('SELECT count(*) AS n FROM raw.integrations WHERE team_id IS NOT NULL'), 5);
    const [h] = await warehouse("SELECT interval::INTEGER AS interval, interval_unit, enabled, owner_team_name, alert_priority FROM raw.heartbeats WHERE name = 'hb-4'");
    assert.deepEqual(h, { interval: 1, interval_unit: 'hours', enabled: true, owner_team_name: 'team-4', alert_priority: 'P3' });

    const alerts = requests.filter((r) => r.path === '/v2/alerts');
    assert.ok(alerts.every((r) => r.query.get('sort') === 'updatedAt' && r.query.get('order') === 'desc' && r.query.get('limit') === '100' && !r.query.has('query')), 'newest change first, 100 a page, no query when none is set');
    assert.deepEqual(alerts.slice(0, 8).map((r) => r.query.get('offset')), ['0', '100', '200', '300', '300', '400', '500', '600'], 'the first sync stops at the page that reaches the start date; the page answered 429 is asked again');
    assert.equal(alerts.length, 9, 'seven pages (and the retry) on the first sync, one on the incremental sync');
    const incidents = requests.filter((r) => r.path === '/v1/incidents');
    assert.equal(incidents.length, 2);
    const users = requests.filter((r) => r.path === '/v2/users');
    assert.deepEqual(users.slice(0, 3).map((r) => [r.query.get('offset'), r.query.get('limit'), r.query.get('sort'), r.query.get('order')]), [['0', '100', 'username', 'asc'], ['100', '100', 'username', 'asc'], ['200', '100', 'username', 'asc']]);
    assert.ok(requests.filter((r) => r.path === '/v2/schedules').every((r) => r.query.get('expand') === 'rotation'));
    assert.equal(requests.filter((r) => /^\/v2\/teams\/./.test(r.path)).length, 18, 'each team read once a sync for its members');
  },
});
