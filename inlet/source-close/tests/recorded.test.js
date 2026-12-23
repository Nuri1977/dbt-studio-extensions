'use strict';
// End to end against recorded Close REST API responses
// (tests/recorded/closeApi.js, written by hand from Close's API reference,
// not captured from a real account): check, discover, a first sync of every
// stream into a DuckDB warehouse (with one rate limit answer on the way),
// then new and changed data and an incremental sync. Needs
// INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createCloseApi, ORIGIN } = require('./recorded/closeApi');
const connector = require('../main');

const api = createCloseApi();
const config = { api_key: ` ${api.apiKey} `, start_date: '2025-01-01', lookback_hours: 24 };

runRecordedApiSuite({
  name: 'Close',
  type: 'source-close',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config,
  badConfig: { ...config, api_key: 'wrong' },
  badMessage: /Close refused the API key \(The API key or OAuth token is not valid\.\)\. Copy it again/,
  streams: ['leads', 'contacts', 'opportunities', 'activities', 'tasks', 'users', 'pipelines', 'lead_statuses', 'opportunity_statuses'],
  // Leads, opportunities and tasks changed since the start date (20, 10 and
  // 10 are older), activities made since then (30 are older); tasks of
  // every kind, not only lead tasks; the rest whole.
  first: { leads: 210, contacts: 345, opportunities: 140, activities: 390, tasks: 120, users: 9, pipelines: 2, lead_statuses: 5, opportunity_statuses: 7 },
  // In each incremental stream, the records within 24 hours before the
  // saved cursor, read again, and the new and changed ones: a new lead and
  // one changed (leads 12 hours apart); a new opportunity and one won
  // (a day apart); three new activities (9 hours apart); a new task and
  // one completed (two days apart). Contacts are read whole (one new).
  second: { leads: 5, contacts: 346, opportunities: 4, activities: 6, tasks: 3, users: 10, pipelines: 2, lead_statuses: 5, opportunity_statuses: 7 },
  after: async ({ n, warehouse, requests }) => {
    assert.equal(await n('SELECT count(*) AS n FROM raw.leads'), 211);
    assert.equal(await n("SELECT count(*) AS n FROM raw.leads WHERE date_updated < TIMESTAMPTZ '2025-01-01 00:00:00+00'"), 0, 'nothing changed before the start date');
    const [l] = await warehouse("SELECT status_label, typeof(date_updated) AS ty, contact_count::INTEGER AS contacts, custom_fields->>'cf_industry' AS industry, (custom_fields->>'cf_seats')::INTEGER AS seats FROM raw.leads WHERE id = 'lead_00027'");
    assert.deepEqual(l, { status_label: 'Qualified', ty: 'TIMESTAMP WITH TIME ZONE', contacts: 2, industry: 'Software', seats: 32 });
    assert.equal((await warehouse("SELECT status_label FROM raw.leads WHERE id = 'lead_00025'"))[0].status_label, 'Customer');
    assert.equal(await n("SELECT count(*) AS n FROM raw.leads WHERE id = 'lead_00028' AND custom_fields IS NULL"), 1, 'no custom fields, no JSON');
    const [c] = await warehouse("SELECT email, phone, json_array_length(emails)::INTEGER AS emails, custom_fields->>'cf_birthday' AS birthday FROM raw.contacts WHERE id = 'cont_10_0'");
    assert.deepEqual(c, { email: 'p10.0@company10.example.com', phone: '+38970000010', emails: 1, birthday: '1990-01-01' });
    assert.equal(await n('SELECT count(*) AS n FROM raw.opportunities'), 141);
    const [o] = await warehouse("SELECT status_type, confidence::INTEGER AS confidence, date_won IS NOT NULL AS won, value::INTEGER AS value, pipeline_name FROM raw.opportunities WHERE id = 'oppo_00050'");
    assert.deepEqual(o, { status_type: 'won', confidence: 100, won: true, value: 51000, pipeline_name: 'Sales' });
    assert.equal(await n('SELECT count(*) AS n FROM raw.activities'), 393);
    const [a] = await warehouse("SELECT type, direction, duration::INTEGER AS duration, details->>'disposition' AS disposition FROM raw.activities WHERE id = 'acti_00031'");
    assert.deepEqual(a, { type: 'Call', direction: 'outbound', duration: 91, disposition: 'answered' });
    assert.equal(await n("SELECT count(*) AS n FROM raw.tasks WHERE type <> 'lead'"), 73, 'every kind of task');
    assert.equal((await warehouse("SELECT is_complete FROM raw.tasks WHERE id = 'task_00040'"))[0].is_complete, true);
    assert.equal((await warehouse("SELECT json_array_length(statuses)::INTEGER AS n FROM raw.pipelines WHERE id = 'pipe_sales'"))[0].n, 4);
    // Requests: Basic sign-in with the key and no password; paging with
    // _skip; filters on the changed time, oldest first.
    const basic = `Basic ${Buffer.from(`${api.apiKey}:`).toString('base64')}`;
    assert.deepEqual(requests.filter((r) => r.headers.authorization !== basic).map((r) => r.headers.authorization), [`Basic ${Buffer.from('wrong:').toString('base64')}`]);
    const leads = requests.filter((r) => r.path === '/api/v1/lead/');
    assert.deepEqual(leads.map((r) => r.query.get('_skip')), ['0', '100', '200', '0'], 'the first sync reads three pages; the incremental one stops at the first page older than its start');
    assert.ok(leads.every((r) => r.query.get('_limit') === '100' && ![...r.query.keys()].some((k) => k.startsWith('date_'))));
    const opps = requests.filter((r) => r.path === '/api/v1/opportunity/');
    assert.ok(opps.every((r) => r.query.get('_order_by') === 'date_updated'));
    assert.equal(opps[0].query.get('date_updated__gte'), '2025-01-01T00:00:00.000Z');
    assert.equal(opps[opps.length - 1].query.get('date_updated__gte'), '2025-05-19T07:00:00.000Z', 'the saved cursor less 24 hours');
    const tasks = requests.filter((r) => r.path === '/api/v1/task/');
    assert.ok(tasks.every((r) => r.query.get('_type') === 'all' && r.query.get('_order_by') === 'date_updated'));
    const acts = requests.filter((r) => r.path === '/api/v1/activity/');
    assert.equal(acts[0].query.get('date_created__gte'), '2025-01-01T00:00:00.000Z');
    assert.ok(acts.every((r) => r.query.has('date_created__lt') && !r.query.has('_order_by')));
    assert.ok(acts.some((r) => r.query.get('_skip') === '300'), 'activities were paged');
    assert.ok(!requests.some((r) => ['/api/v1/pipeline/', '/api/v1/status/lead/', '/api/v1/status/opportunity/'].includes(r.path) && r.query.has('_skip')), 'whole lists are not paged');
  },
});
