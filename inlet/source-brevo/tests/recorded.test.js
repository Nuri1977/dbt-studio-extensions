'use strict';
// End to end against recorded Brevo responses (tests/recorded/brevoApi.js,
// written by hand from Brevo's API reference, not captured from a real
// account): check, discover, a first sync of every stream into a DuckDB
// warehouse (with one rate limit answer on the way), then new and changed
// data and an incremental sync. Needs INLET_DUCKDB_NODE_API (see
// ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createBrevoApi, ORIGIN } = require('./recorded/brevoApi');
const connector = require('../main');

const api = createBrevoApi();
const config = { api_key: ` ${api.apiKey} `, start_date: '2025-01-01', event_days: 30 };
const DAY = 86400000;
const day = (t) => new Date(t).toISOString().slice(0, 10);

runRecordedApiSuite({
  name: 'Brevo',
  type: 'source-brevo',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config,
  badConfig: { ...config, api_key: 'xkeysib-wrong' },
  badMessage: /Brevo refused the API key \(Key not found\)\. Check that it is an API key/,
  streams: ['contacts', 'lists', 'folders', 'email_campaigns', 'sms_campaigns', 'email_templates', 'senders', 'email_events', 'deals', 'companies'],
  // Contacts, deals and companies modified since the start date (50, 5 and
  // 10 were last modified in 2024); email events of the 30 days before
  // today (100 a day; 15 older days are not asked for).
  first: { contacts: 1200, lists: 60, folders: 4, email_campaigns: 120, sms_campaigns: 8, email_templates: 15, senders: 3, email_events: 3000, deals: 70, companies: 50 },
  // Four new contacts and two changed; yesterday's last event again (its
  // time is the saved cursor) and five new; a new deal and company and one
  // of each changed. Full refresh streams: a new list.
  second: { contacts: 6, lists: 61, folders: 4, email_campaigns: 120, sms_campaigns: 8, email_templates: 15, senders: 3, email_events: 6, deals: 2, companies: 2 },
  after: async ({ n, warehouse, requests }) => {
    assert.equal(await n('SELECT count(*) AS n FROM raw.contacts'), 1205, 'contact 10 was last modified in 2024 and arrives when it changes');
    assert.equal(await n('SELECT count(*) AS n FROM raw.contacts WHERE id IN (10, 600) AND email_blacklisted'), 2);
    const [c] = await warehouse("SELECT attributes->>'FIRSTNAME' AS first, json_array_length(list_ids)::INTEGER AS lists, typeof(modified_at) AS ty FROM raw.contacts WHERE id = 60");
    assert.deepEqual(c, { first: 'First60', lists: 2, ty: 'TIMESTAMP WITH TIME ZONE' });
    assert.equal(await n('SELECT count(*) AS n FROM raw.contacts WHERE email IS NULL'), 30, 'contacts with only a phone number have no email');
    assert.equal(await n('SELECT count(*) AS n FROM raw.email_events'), 3005);
    assert.equal(await n("SELECT count(*) AS n FROM raw.email_events WHERE event = 'clicks' AND link <> ''"), 301);
    assert.equal(await n("SELECT count(*) AS n FROM raw.email_events WHERE event <> 'clicks' AND link = ''"), 2704);
    const [s] = await warehouse("SELECT sent::INTEGER AS sent, sender_email, scheduled_at IS NULL AS unscheduled FROM raw.email_campaigns WHERE id = 115");
    assert.deepEqual(s, { sent: 0, sender_email: 'news@example.com', unscheduled: true });
    assert.equal((await warehouse("SELECT deal_stage FROM raw.deals WHERE deal_name = 'Deal 3'"))[0].deal_stage, 'stage-won');
    assert.equal(await n('SELECT count(*) AS n FROM raw.deals'), 72, 'deal 3 was last changed in 2024 and arrives when it changes');
    assert.equal(Number((await warehouse("SELECT revenue FROM raw.companies WHERE id = 'c21'"))[0].revenue), 99999);
    assert.ok(requests.filter((r) => r.headers['api-key'] !== api.apiKey).every((r) => r.headers['api-key'] === 'xkeysib-wrong'), 'every request signed with the trimmed key');
    const contacts = requests.filter((r) => r.path === '/v3/contacts');
    assert.ok(contacts.every((r) => r.query.get('limit') === '1000' && r.query.get('sort') === 'asc'));
    assert.equal(contacts[0].query.get('modifiedSince'), '2025-01-01T00:00:00.000Z');
    assert.ok(contacts.some((r) => r.query.get('offset') === '1000'), 'contacts were paged');
    const events = requests.filter((r) => r.path === '/v3/smtp/statistics/events');
    assert.equal(events[0].query.get('startDate'), day(api.today - 30 * DAY));
    assert.equal(events[0].query.get('endDate'), day(Date.now()));
    assert.ok(events.some((r) => r.query.get('offset') === '2500'), 'events were paged');
    assert.equal(events[events.length - 1].query.get('startDate'), day(api.today - DAY), 'the second sync starts on the day of the saved cursor');
    const companies = requests.filter((r) => r.path === '/v3/companies');
    assert.ok(companies.every((r) => !r.query.has('offset') && r.query.get('limit') === '50'));
    assert.ok(companies.some((r) => r.query.get('page') === '2'));
    assert.ok(requests.filter((r) => r.path === '/v3/contacts/lists').some((r) => r.query.get('offset') === '50'), 'lists were paged 50 at a time');
    assert.ok(requests.filter((r) => r.path === '/v3/senders').every((r) => [...r.query.keys()].length === 0));
  },
});
