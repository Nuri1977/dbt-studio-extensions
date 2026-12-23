'use strict';
// End to end against recorded PagerDuty responses (tests/recorded/pagerdutyApi.js,
// written by hand from PagerDuty's API reference, not captured from a real
// account): check, discover, a first sync of every stream into a DuckDB
// warehouse (with one rate limit answer on the way), then new and changed
// data and an incremental sync. Needs INLET_DUCKDB_NODE_API (see
// ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createPagerDutyApi, ORIGIN } = require('./recorded/pagerdutyApi');
const connector = require('../main');

const api = createPagerDutyApi();
const config = { api_key: ` ${api.key} `, region: 'us', start_date: '2025-01-01', window_days: 30, lookback_days: 3 };

runRecordedApiSuite({
  name: 'PagerDuty',
  type: 'source-pagerduty',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config,
  badConfig: { ...config, api_key: 'wrong' },
  badMessage: /PagerDuty \(us region\) refused the API key \(Authentication failed: Invalid API key\. Please use a valid REST API key\.\)\. Use a REST API key, not an Events integration key/,
  streams: ['incidents', 'log_entries', 'services', 'users', 'teams', 'escalation_policies', 'schedules', 'oncalls', 'priorities'],
  // Incidents: 380 every 20 hours from January 2025 and a burst of 120 in
  // one hour on 10 March 2025 (two pages in one window); the 20 from December
  // 2024 are before the start date. Log entries: two or three per incident.
  first: { incidents: 500, log_entries: 1497, services: 12, users: 130, teams: 6, escalation_policies: 8, schedules: 5, oncalls: 16, priorities: 5 },
  // Incidents: the 4 created in the 3 days before the saved cursor (read
  // again, one of them now resolved) and 5 new. Log entries: the 9 in the
  // look-back, the new resolution and 12 for the new incidents. The other
  // streams are full refresh (one new user).
  second: { incidents: 9, log_entries: 22, services: 12, users: 131, teams: 6, escalation_policies: 8, schedules: 5, oncalls: 16, priorities: 5 },
  after: async ({ n, warehouse, requests }) => {
    assert.equal(await n('SELECT count(*) AS n FROM raw.incidents'), 505);
    const [i] = await warehouse("SELECT status, typeof(resolved_at) AS ty, resolved_at IS NOT NULL AS done, service_id, incident_number::INTEGER AS num, json_extract_string(alert_counts, '$.resolved') AS resolved FROM raw.incidents WHERE id = 'PINC00399'");
    assert.deepEqual(i, { status: 'resolved', ty: 'TIMESTAMP WITH TIME ZONE', done: true, service_id: 'PSVC003', num: 1399, resolved: '1' });
    const [p] = await warehouse("SELECT priority_name, urgency, json_extract_string(teams, '$[0].id') AS team, created_at = TIMESTAMPTZ '2025-01-01 00:07:00+00' AS at FROM raw.incidents WHERE id = 'PINC00020'");
    assert.deepEqual(p, { priority_name: 'P1', urgency: 'high', team: 'PTEAM2', at: true });
    assert.equal(await n("SELECT count(*) AS n FROM raw.incidents WHERE status = 'triggered'"), 5);
    assert.equal(await n("SELECT count(*) AS n FROM raw.log_entries WHERE type = 'resolve_log_entry' AND incident_id = 'PINC00399'"), 1);
    assert.equal(await n("SELECT count(*) AS n FROM raw.log_entries WHERE channel_type = 'email' AND user_id IS NOT NULL"), 505, 'one notification per incident since the start date');
    assert.equal((await warehouse("SELECT name FROM raw.teams WHERE id = 'PTEAM2'"))[0].name, 'Platform');
    assert.equal(await n('SELECT count(*) AS n FROM raw.users'), 131);
    assert.equal(await n('SELECT count(*) AS n FROM raw.oncalls WHERE schedule_id IS NULL AND start IS NULL'), 8, 'direct targets have no schedule and no start');
    const [s] = await warehouse("SELECT auto_resolve_timeout::INTEGER AS t, escalation_policy_id, json_extract_string(support_hours, '$.time_zone') AS tz FROM raw.services WHERE id = 'PSVC001'");
    assert.deepEqual(s, { t: 14400, escalation_policy_id: 'PEP1', tz: 'Europe/Skopje' });
    assert.ok(requests.every((r) => r.headers.accept === 'application/vnd.pagerduty+json;version=2'));
    const lists = requests.filter((r) => r.path !== '/abilities');
    assert.ok(lists.every((r) => r.query.get('limit') === '100'), 'pages of 100');
    const incidents = lists.filter((r) => r.path === '/incidents');
    assert.ok(incidents.every((r) => r.query.get('sort_by') === 'created_at:asc' && r.query.get('time_zone') === 'UTC' && r.query.has('since') && r.query.has('until')));
    assert.equal(incidents[0].query.get('since'), '2025-01-01T00:00:00.000Z');
    assert.ok(incidents.every((r) => Date.parse(r.query.get('until')) - Date.parse(r.query.get('since')) <= 30 * 86400000), 'windows of 30 days at most');
    assert.ok(incidents.some((r) => r.query.get('offset') === '100'), 'the burst window was paged with offset');
    assert.ok(lists.some((r) => r.path === '/users' && r.query.get('offset') === '100'), 'users were paged');
    const second = incidents.filter((r) => Date.parse(r.query.get('since')) > Date.parse('2025-11-01T00:00:00Z'));
    assert.ok(second.length >= 1, 'the incremental sync starts near the saved cursor');
  },
});
