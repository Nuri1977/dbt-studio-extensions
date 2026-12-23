'use strict';
// End to end against recorded Calendly responses (tests/recorded/calendlyApi.js,
// sample data written from Calendly's API reference, not captured from a real
// account): check, discover, a first sync of every stream into a DuckDB
// warehouse (with one rate limit answer on the way), then new and changed
// data and a second sync, incremental for the activity log. Needs
// INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createCalendlyApi } = require('./recorded/calendlyApi');
const connector = require('../main');

const api = createCalendlyApi();
const config = { access_token: api.token, scope: 'organization', start_date: '2025-01-01', activity_log: true, lookback_minutes: 10 };

runRecordedApiSuite({
  name: 'Calendly',
  type: 'source-calendly',
  connector,
  api: { origins: { 'https://api.calendly.com': api.handler }, advance: api.advance },
  config,
  badConfig: { ...config, access_token: 'wrong' },
  badMessage: /Calendly refused the personal access token: The access token is invalid/,
  streams: ['current_user', 'organization_memberships', 'groups', 'event_types', 'scheduled_events', 'scheduled_event_invitees', 'routing_forms', 'routing_form_submissions', 'activity_log_entries'],
  // Events: the 240 that start on or after the start date (20 in December
  // 2024 are not asked for); 24 of them group events with three invitees.
  first: { current_user: 1, organization_memberships: 12, groups: 3, event_types: 15, scheduled_events: 240, scheduled_event_invitees: 288, routing_forms: 3, routing_form_submissions: 35, activity_log_entries: 300 },
  // Full refresh streams read everything again (with one new member, one new
  // event type, four new events with six invitees and two new submissions);
  // the activity log reads its six new entries and the one at the saved
  // cursor, read again by the look-back.
  second: { current_user: 1, organization_memberships: 13, groups: 3, event_types: 16, scheduled_events: 244, scheduled_event_invitees: 294, routing_forms: 3, routing_form_submissions: 37, activity_log_entries: 7 },
  after: async ({ n, warehouse, requests }) => {
    assert.equal(api.limited(), 1, 'one 429 answer, waited out and retried');
    assert.equal(await n('SELECT count(*) AS n FROM raw.scheduled_events'), 244, 'overwritten, not appended');
    assert.equal(await n('SELECT count(*) AS n FROM raw.activity_log_entries'), 306);
    const [e] = await warehouse("SELECT status, uuid, typeof(start_time) AS ty, start_time = TIMESTAMPTZ '2025-01-05T13:00:00Z' AS at, invitees_total::INTEGER AS total, invitees_active::INTEGER AS active, json_extract_string(cancellation, '$.canceler_type') AS who FROM raw.scheduled_events WHERE uri = 'https://api.calendly.com/scheduled_events/EVREC0000000010'");
    assert.deepEqual(e, { status: 'canceled', uuid: 'EVREC0000000010', ty: 'TIMESTAMP WITH TIME ZONE', at: true, total: 1, active: 0, who: 'host' });
    assert.equal(await n("SELECT count(*) AS n FROM raw.scheduled_event_invitees WHERE event = 'https://api.calendly.com/scheduled_events/EVREC0000000010' AND status = 'canceled'"), 1);
    assert.equal(await n('SELECT count(*) AS n FROM raw.scheduled_event_invitees WHERE no_show'), 15, 'no-shows marked by hosts (one a new three-invitee event)');
    assert.equal(await n("SELECT count(*) AS n FROM raw.scheduled_event_invitees WHERE utm_source = 'newsletter'"), 85);
    const [m] = await warehouse("SELECT role, user_email, typeof(user_created_at) AS ty FROM raw.organization_memberships WHERE uri LIKE '%MEMREC000000000'");
    assert.deepEqual(m, { role: 'owner', user_email: 'admin@example.com', ty: 'TIMESTAMP WITH TIME ZONE' });
    const [t] = await warehouse("SELECT duration::INTEGER AS duration, kind, profile_owner, json_array_length(custom_questions)::INTEGER AS q FROM raw.event_types WHERE slug = 'event-4'");
    assert.deepEqual(t, { duration: 15, kind: 'group', profile_owner: 'https://api.calendly.com/users/USRREC000000004', q: 1 });
    assert.equal(await n("SELECT count(*) AS n FROM raw.routing_form_submissions WHERE result_type = 'custom_message'"), 8);
    assert.equal((await warehouse('SELECT member_count::INTEGER AS c FROM raw.groups ORDER BY name LIMIT 1'))[0].c, 2);
    const [c] = await warehouse('SELECT uuid, current_organization FROM raw.current_user');
    assert.deepEqual(c, { uuid: 'USRREC000000000', current_organization: api.org });

    const list = (path) => requests.filter((r) => r.path === path);
    const events = list('/scheduled_events');
    assert.ok(events.every((r) => r.query.get('organization') === api.org && !r.query.has('user') && r.query.get('sort') === 'start_time:asc'), 'organization-wide, by start time');
    assert.ok(events.filter((r) => !r.query.has('page_token')).every((r) => r.query.get('min_start_time') === '2025-01-01T00:00:00.000Z'));
    assert.ok(events.some((r) => r.query.has('page_token')), 'events were paged with next_page');
    assert.ok(requests.filter((r) => r.path !== '/users/me' && r.path !== '/activity_log_entries').every((r) => r.query.get('count') === '100'), 'pages of 100');
    assert.equal(requests.filter((r) => /^\/scheduled_events\/EVREC\d+\/invitees$/.test(r.path)).length, 240 + 244, 'one invitee list per event');
    const log = list('/activity_log_entries');
    assert.ok(log.every((r) => r.query.get('count') === '1000' && r.query.get('sort') === 'occurred_at:asc'));
    assert.equal(log[0].query.get('min_occurred_at'), '2025-01-01T00:00:00.000Z');
    const last = log[log.length - 1];
    assert.equal(last.query.get('min_occurred_at'), new Date(Date.parse('2025-01-01T00:30:00Z') + 299 * 6 * 3600 * 1000 - 10 * 60 * 1000).toISOString(), 'the saved cursor less ten minutes');
    assert.ok(list('/routing_form_submissions').every((r) => r.query.get('form').startsWith('https://api.calendly.com/routing_forms/')));
  },
});
