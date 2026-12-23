'use strict';
// End to end against recorded Marketo responses (tests/recorded/marketoApi.js,
// written by hand from Adobe's Marketo REST API documentation, not captured
// from a real instance): check, discover, a first sync of every stream into
// a DuckDB warehouse (with a rate limit answer, an expired token and a full
// bulk export queue on the way), then new and changed data and an
// incremental sync. Needs INLET_DUCKDB_NODE_API (see
// ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createMarketoApi, ORIGIN, TYPE_IDS } = require('./recorded/marketoApi');
const connector = require('../main');
const hooks = require('../hooks');

// Marketo asks to wait 20 seconds after a rate limit and to poll a bulk
// export once a minute; the recorded API needs no waiting.
hooks.setWaits({ retry: [0.01, 0.01, 0.01, 0.01], poll: 0.01 });

const api = createMarketoApi();
// The REST API endpoint, pasted as Admin → Web Services shows it.
const config = { endpoint: 'https://123-ABC-456.mktorest.com/rest', client_id: api.clientId, client_secret: api.clientSecret, start_date: '2025-01-01', lead_fields: 'customerTier', lookback_minutes: 10 };

runRecordedApiSuite({
  name: 'Marketo',
  type: 'source-marketo',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config,
  badConfig: { ...config, client_secret: 'wrong' },
  badMessage: /Marketo refused the client ID and secret \(Bad client credentials\)/,
  streams: ['leads', 'activity_types', 'activities', 'programs', 'smart_campaigns', 'static_lists', 'static_list_members', 'emails', 'email_templates'],
  // Leads changed after the start date (100 were last changed in 2024), one
  // bulk export per 31 days; activities after the start date (50 were in
  // 2024) for all 12 types, in two groups of at most ten; the Asset API
  // streams whole on the first sync (programs over two pages of 200); the
  // members of every static list (650 in list 1001, over three pages).
  first: { leads: 1500, activity_types: 12, activities: 3000, programs: 250, smart_campaigns: 230, static_lists: 12, static_list_members: 848, emails: 210, email_templates: 15 },
  // Leads: the one at the saved cursor (within the 10 minutes read again),
  // three new and two changed; 25 new activities and the one at the cursor;
  // programs, smart campaigns and emails changed since the cursor (with the
  // one at it); the full refresh streams again.
  second: { leads: 6, activity_types: 12, activities: 26, programs: 3, smart_campaigns: 2, static_lists: 13, static_list_members: 851, emails: 2, email_templates: 16 },
  after: async ({ n, warehouse, requests }) => {
    assert.equal(await n('SELECT count(*) AS n FROM raw.leads'), 1504, 'lead 1010 was last changed in 2024 and arrives when changed');
    assert.equal((await warehouse('SELECT first_name FROM raw.leads WHERE id = 1010'))[0].first_name, 'Changed');
    const [l] = await warehouse("SELECT company, title, address, annual_revenue, lead_score::INTEGER AS lead_score, unsubscribed, extra_fields->>'customerTier' AS tier, typeof(updated_at) AS ty FROM raw.leads WHERE id = 1550");
    assert.deepEqual(l, { company: 'Acme, Inc.', title: 'Title 1', address: '1 Main St\nSuite 2', annual_revenue: 125550.5, lead_score: 50, unsubscribed: false, tier: 'silver', ty: 'TIMESTAMP WITH TIME ZONE' });
    assert.equal((await warehouse('SELECT title FROM raw.leads WHERE id = 1117'))[0].title, 'VP "Growth"', 'quotes inside a CSV field');
    assert.equal((await warehouse("SELECT extra_fields->>'customerTier' AS tier FROM raw.leads WHERE id = 1900"))[0].tier, 'gold');
    const [q] = await warehouse('SELECT lead_status, lead_score::INTEGER AS lead_score FROM raw.leads WHERE id = 1900');
    assert.deepEqual(q, { lead_status: 'Qualified', lead_score: 99 });
    assert.equal(await n('SELECT count(*) AS n FROM raw.leads WHERE middle_name IS NOT NULL'), 0, 'fields the instance does not have stay empty');

    assert.equal(await n('SELECT count(*) AS n FROM raw.activities'), 3025);
    const [a] = await warehouse("SELECT activity_type_name, lead_id::INTEGER AS lead_id, attributes->>'Webpage URL' AS url, typeof(activity_date) AS ty FROM raw.activities WHERE marketo_guid = '500060'");
    assert.deepEqual(a, { activity_type_name: 'Visit Webpage', lead_id: 1420, url: '/pricing', ty: 'TIMESTAMP WITH TIME ZONE' });
    assert.equal((await warehouse("SELECT activity_date::VARCHAR AS d FROM raw.activities WHERE marketo_guid = '500050'"))[0].d.slice(0, 19), '2025-01-01 00:11:00');
    assert.equal(await n("SELECT count(DISTINCT activity_type_id) AS n FROM raw.activities"), 12);
    const [t] = await warehouse("SELECT primary_attribute_name, json_array_length(attributes)::INTEGER AS n FROM raw.activity_types WHERE id = 13");
    assert.deepEqual(t, { primary_attribute_name: 'Attribute Name', n: 3 });

    assert.equal((await warehouse('SELECT name FROM raw.programs WHERE id = 1005'))[0].name, 'Program 5 renamed');
    const [p] = await warehouse('SELECT folder_id::INTEGER AS folder_id, folder_type, folder_name, updated_at::VARCHAR AS updated_at FROM raw.programs WHERE id = 1001');
    assert.deepEqual({ ...p, updated_at: p.updated_at.slice(0, 19) }, { folder_id: 11, folder_type: 'Folder', folder_name: 'Folder 1', updated_at: '2025-01-02 12:05:00' });
    const [c] = await warehouse("SELECT folder_id::INTEGER AS folder_id, folder_type, recurrence->>'weekdayOnly' AS weekday FROM raw.smart_campaigns WHERE id = 2004");
    assert.deepEqual(c, { folder_id: 1004, folder_type: 'Program', weekday: 'true' });
    assert.equal((await warehouse('SELECT subject FROM raw.emails WHERE id = 3007'))[0].subject, 'Newsletter 7, corrected');
    assert.equal((await warehouse('SELECT from_email, template::INTEGER AS template FROM raw.emails WHERE id = 3001'))[0].from_email, 'news@example.com');
    assert.equal(await n('SELECT count(*) AS n FROM raw.static_list_members WHERE list_id = 1001'), 650);
    assert.equal(await n('SELECT count(*) AS n FROM raw.static_list_members WHERE list_id = 1002'), 4);

    const rest = requests.filter((r) => r.path.startsWith('/rest/') || r.path.startsWith('/bulk/'));
    assert.ok(rest.every((r) => r.headers.authorization === `Bearer ${api.token}`), 'the token as a Bearer header, never in the address');
    assert.ok(rest.every((r) => !r.query.has('access_token')));
    const identity = requests.filter((r) => r.path === '/identity/oauth/token' && r.query.get('client_secret') === api.clientSecret);
    assert.equal(identity.length, 2, 'one token, and a new one after Marketo said it expired');
    const creates = requests.filter((r) => r.path === '/bulk/v1/leads/export/create.json');
    assert.ok(creates.every((r) => r.body.format === 'CSV' && r.body.fields.includes('customerTier') && !r.body.fields.includes('middleName')));
    assert.equal(creates[0].body.filter.updatedAt.startAt, '2025-01-01T00:00:00Z');
    assert.equal(creates[0].body.filter.updatedAt.endAt, '2025-02-01T00:00:00Z');
    assert.ok(creates.length >= 24, 'one export per 31 days');
    assert.equal(requests.filter((r) => r.path.endsWith('/enqueue.json')).length, creates.length + 1, 'enqueued again after the queue was full');
    const tokens = requests.filter((r) => r.path === '/rest/v1/activities/pagingtoken.json');
    assert.equal(tokens[0].query.get('sinceDatetime'), '2025-01-01T00:00:00Z');
    const groups = new Set(requests.filter((r) => r.path === '/rest/v1/activities.json').map((r) => r.query.get('activityTypeIds')));
    assert.deepEqual([...groups], [TYPE_IDS.slice(0, 10).join(','), TYPE_IDS.slice(10).join(',')]);
    const programs = requests.filter((r) => r.path === '/rest/asset/v1/programs.json');
    assert.equal(programs[0].query.has('earliestUpdatedAt'), false, 'the first sync reads every program');
    assert.ok(programs.at(-1).query.get('earliestUpdatedAt'), 'the incremental sync asks for changed programs');
    assert.equal(requests.filter((r) => r.path === '/rest/asset/v1/smartCampaigns.json' && r.query.get('offset') === '0').length, 3, 'asked again after the rate limit');
    assert.ok(requests.filter((r) => r.path.startsWith('/rest/asset/')).every((r) => r.query.get('maxReturn') === '200'));
  },
});
