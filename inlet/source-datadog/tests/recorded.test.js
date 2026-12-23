'use strict';
// End to end against recorded Datadog responses (tests/recorded/datadogApi.js,
// sample data written by hand in the shape of Datadog's API reference, not
// captured from a real organization): check, discover, a first sync of every
// stream into a DuckDB warehouse (with one rate limit answer on the way),
// then new and changed data and an incremental sync. Needs
// INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createDatadogApi } = require('./recorded/datadogApi');
const connector = require('../main');

const api = createDatadogApi();
// Keys pasted with spaces around them, on the EU1 site, Audit Trail on.
const config = { site: 'datadoghq.eu', api_key: ` ${api.apiKey} `, application_key: api.appKey, start_date: '2025-01-01', events_query: '', lookback_minutes: 15, include_audit_logs: true };

runRecordedApiSuite({
  name: 'Datadog',
  type: 'source-datadog',
  connector,
  api: { origins: { [api.origin]: api.handler }, advance: api.advance },
  config,
  badConfig: { ...config, application_key: 'wrong' },
  badMessage: /Datadog \(datadoghq\.eu\) refused the keys \(Forbidden\)/,
  streams: ['monitors', 'dashboards', 'synthetic_tests', 'slos', 'downtimes', 'incidents', 'users', 'roles', 'teams', 'hosts', 'events', 'audit_logs'],
  // Every monitor, dashboard, SLO, downtime, incident, user, role and team;
  // the synthetic tests the key may see (two of 230 are left out, so the
  // first page is short and paging goes on); hosts that reported in the last
  // 7 days (20 of 1,500 did not); every event since the start date (one
  // every 20 minutes for 20 days); Audit Trail events of the last 89 days
  // (Datadog keeps 90), not from the older start date.
  first: { monitors: 230, dashboards: 140, synthetic_tests: 228, slos: 120, downtimes: 35, incidents: 25, users: 260, roles: 3, teams: 12, hosts: 1480, events: 1440, audit_logs: 2136 },
  // Full refresh streams again in full (a new monitor, downtime, incident,
  // user and host); events and Audit Trail events: the one at the saved
  // cursor, read again (15 minutes of look-back), and the new ones.
  second: { monitors: 231, dashboards: 140, synthetic_tests: 228, slos: 120, downtimes: 36, incidents: 26, users: 261, roles: 3, teams: 12, hosts: 1481, events: 7, audit_logs: 5 },
  after: async ({ n, warehouse, requests }) => {
    assert.ok(requests.every((r) => r.headers['dd-application-key'] === api.appKey || r.headers['dd-application-key'] === 'wrong'), 'the application key on every request');
    assert.ok(requests.every((r) => r.headers['dd-api-key'] === api.apiKey), 'the API key on every request, trimmed');

    const [m] = await warehouse("SELECT name, type, priority::INTEGER AS priority, overall_state, creator_email, tags->>0 AS tag, options->'thresholds'->>'critical' AS critical, typeof(modified) AS ty FROM raw.monitors WHERE id = 1000001");
    assert.deepEqual(m, { name: '[api] Error rate 1', type: 'query alert', priority: 2, overall_state: 'Alert', creator_email: 'user1@example.com', tag: 'team:payments', critical: '90', ty: 'TIMESTAMP WITH TIME ZONE' });
    assert.equal(await n('SELECT count(*) AS n FROM raw.monitors WHERE priority IS NULL'), 39);
    assert.equal(await n('SELECT count(*) AS n FROM raw.synthetic_tests WHERE public_id IN (\'def-017-p2q\', \'def-054-p2q\')'), 0, 'tests the key may not see are not there');
    assert.equal(await n("SELECT count(*) AS n FROM raw.synthetic_tests WHERE type = 'browser' AND subtype IS NULL"), 57);
    const [s] = await warehouse("SELECT name, timeframe, target_threshold, created_at::VARCHAR AS created FROM raw.slos WHERE name = 'Availability 0'");
    assert.deepEqual(s, { name: 'Availability 0', timeframe: '7d', target_threshold: 99.9, created: '2024-12-02 00:00:00+00' });
    const [d] = await warehouse("SELECT status, scope, monitor_id::INTEGER AS monitor_id, monitor_tags IS NULL AS no_tags, created_by_id FROM raw.downtimes WHERE id = '00e000000-0001-11ee-9a00-000000000000'");
    assert.deepEqual(d, { status: 'active', scope: 'env:prod', monitor_id: 1000001, no_tags: true, created_by_id: '5f3b0001-1d2e-11ee-9a6b-000000000001' });
    const [i] = await warehouse("SELECT public_id::INTEGER AS public_id, severity, state, commander_user_id, fields->'teams'->'value'->>0 AS team, time_to_resolve::INTEGER AS time_to_resolve FROM raw.incidents WHERE public_id = 3");
    assert.deepEqual(i, { public_id: 3, severity: 'SEV-3', state: 'resolved', commander_user_id: '5f3b0002-1d2e-11ee-9a6b-000000000002', team: 'payments', time_to_resolve: 7200 });
    const [u] = await warehouse("SELECT status, disabled, role_ids->>0 AS role FROM raw.users WHERE email = 'user10@example.com'");
    assert.deepEqual(u, { status: 'Disabled', disabled: true, role: 'a1b2c3d4-0000-11ee-8000-000000000002' });
    assert.equal(await n("SELECT count(*) AS n FROM raw.users WHERE status = 'Pending'"), 9);
    assert.equal((await warehouse("SELECT json_array_length(permission_ids)::INTEGER AS p FROM raw.roles WHERE name = 'Datadog Admin Role'"))[0].p, 3);
    const [h] = await warehouse("SELECT id::INTEGER AS id, aws_id, agent_version, cpu_cores::INTEGER AS cpu_cores, up FROM raw.hosts WHERE name = 'host-0010'");
    assert.deepEqual(h, { id: null, aws_id: 'i-00000000000000010', agent_version: '7.60.0', cpu_cores: 4, up: true });
    assert.equal(await n('SELECT count(*) AS n FROM raw.hosts WHERE id IS NULL'), 149, 'EC2 hosts (the new one too) have aws_id, and are keyed by name');

    assert.equal(await n('SELECT count(*) AS n FROM raw.events'), 1446);
    const [e] = await warehouse("SELECT title, status, monitor_id::INTEGER AS monitor_id, monitor_name, source_type_name, evt_id, attributes->>'aggregation_key' AS agg, typeof(timestamp) AS ty FROM raw.events WHERE id = 'AwAAAZ000000000005'");
    assert.deepEqual(e, { title: '[Triggered] High latency 5', status: 'warning', monitor_id: 1000005, monitor_name: 'High latency 5', source_type_name: 'Monitor Alert', evt_id: '7000000000000000005', agg: 'agg-5', ty: 'TIMESTAMP WITH TIME ZONE' });
    assert.equal(await n('SELECT count(*) AS n FROM raw.audit_logs'), 2140);
    const [a] = await warehouse("SELECT evt_name, action, asset_type, usr_email, network_client_ip FROM raw.audit_logs WHERE id = 'AQAAAY00000000002399'");
    assert.deepEqual(a, { evt_name: 'Dashboard', action: 'modified', asset_type: 'dashboard', usr_email: 'user19@example.com', network_client_ip: '198.51.100.149' });

    const monitors = requests.filter((r) => r.path === '/api/v1/monitor');
    assert.deepEqual(monitors.slice(0, 3).map((r) => [r.query.get('page'), r.query.get('page_size')]), [['0', '100'], ['1', '100'], ['2', '100']], 'monitors paged from page 0');
    const tests = requests.filter((r) => r.path === '/api/v1/synthetics/tests');
    assert.deepEqual(tests.slice(0, 4).map((r) => r.query.get('page_number')), ['0', '1', '2', '3'], 'a short page does not stop the tests; an empty one does');
    const users = requests.filter((r) => r.path === '/api/v2/users');
    assert.deepEqual(users.slice(0, 3).map((r) => [r.query.get('page[number]'), r.query.get('page[size]')]), [['0', '100'], ['1', '100'], ['2', '100']]);
    const hosts = requests.filter((r) => r.path === '/api/v1/hosts');
    assert.deepEqual(hosts.slice(0, 2).map((r) => [r.query.get('start'), r.query.get('count'), r.query.get('sort_field')]), [['0', '1000', 'name'], ['1000', '1000', 'name']]);
    assert.ok(Math.abs(Number(hosts[0].query.get('from')) * 1000 - (Date.now() - 7 * 86400000)) < 10 * 60000, 'hosts that reported in the last 7 days');
    const events = requests.filter((r) => r.path === '/api/v2/events');
    assert.equal(events[0].query.get('filter[from]'), String(Date.parse('2025-01-01T00:00:00Z')), 'events from the start date, in milliseconds');
    assert.ok(events.every((r) => r.query.get('sort') === 'timestamp' && r.query.get('page[limit]') === '1000' && r.query.get('filter[query]') === '*' && /^\d+$/.test(r.query.get('filter[to]'))));
    assert.ok(events.filter((r) => r.query.get('page[cursor]')).length >= 1, 'events were paged with the cursor');
    const audit = requests.filter((r) => r.path === '/api/v2/audit/events');
    assert.ok(Math.abs(Date.parse(audit[0].query.get('filter[from]')) - (Date.now() - 89 * 86400000)) < 10 * 60000, 'a start date older than Datadog keeps Audit Trail events becomes 89 days back');
    assert.ok(audit.filter((r) => r.query.get('page[cursor]')).length >= 2, 'Audit Trail events were paged');
    assert.match(audit[audit.length - 1].query.get('filter[to]'), /^\d{4}-\d\d-\d\dT/, 'Audit Trail times in ISO');
  },
});
