'use strict';
// End to end against recorded Iterable API responses
// (tests/recorded/iterableApi.js, written by hand from Iterable's API
// reference, not captured from a real project): check, a key refused by
// the other data center, discover, a first sync of every stream into a
// DuckDB warehouse (with one rate limit answer on the way), then new and
// late events and updated users, and an incremental sync. Needs
// INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createIterableApi } = require('./recorded/iterableApi');
const connector = require('../main');

const DAY = 86400000;
const api = createIterableApi();
// A US project; events and users of the last 30 days, 7 days an export
// request, one day read again.
const config = { api_key: `${api.apiKey} `, region: 'us', start_date: new Date(api.today - 30 * DAY).toISOString().slice(0, 10), window_days: 7, lookback_days: 1 };
const EXPORTS = ['email_sends', 'email_opens', 'email_clicks', 'email_bounces', 'email_unsubscribes', 'push_sends', 'sms_sends', 'purchases', 'custom_events', 'users'];

runRecordedApiSuite({
  name: 'Iterable',
  type: 'source-iterable',
  connector,
  api: { origins: api.origins, advance: api.advance },
  config,
  badConfig: { ...config, region: 'eu' },
  badMessage: /Iterable refused the API key \(Invalid API key \(BadApiKey\)\)\. Use a server-side or read-only key of this project, and the project's data center: a key of a US project is refused by the EU servers\./,
  streams: ['campaigns', 'lists', 'templates', 'channels', 'message_types', 'journeys', ...EXPORTS],
  // The exports: the last 30 days in five windows (four of 7 days and the
  // last two days to now); an event type made every N hours gives 720 / N.
  first: { campaigns: 2350, lists: 12, templates: 100, channels: 4, message_types: 6, journeys: 130, email_sends: 720, email_opens: 360, email_clicks: 180, email_bounces: 30, email_unsubscribes: 15, push_sends: 240, sms_sends: 120, purchases: 90, custom_events: 360, users: 180 },
  // The exports: the day before the newest record, read again (1 + 24 / N
  // records), two new events of each type, the late open and three updated
  // users. The rest is read whole (one new campaign).
  second: { campaigns: 2351, lists: 12, templates: 100, channels: 4, message_types: 6, journeys: 130, email_sends: 27, email_opens: 16, email_clicks: 9, email_bounces: 4, email_unsubscribes: 3, push_sends: 11, sms_sends: 7, purchases: 6, custom_events: 15, users: 10 },
  after: async ({ n, warehouse, requests }) => {
    assert.equal(await n('SELECT count(*) AS n FROM raw.email_sends'), 722);
    assert.equal(await n('SELECT count(*) AS n FROM raw.email_opens'), 363, 'the late open arrived');
    assert.equal(await n('SELECT count(*) AS n FROM raw.users'), 180, 'updated users replace their rows');
    assert.equal(await n(`SELECT count(*) AS n FROM raw.email_sends WHERE created_at < TIMESTAMPTZ '${config.start_date} 00:00:00+00'`), 0, 'nothing before the start date');
    assert.equal(await n('SELECT count(*) AS n FROM raw.email_sends WHERE length(event_key) = 40'), 722, 'every event has a key');
    const [s] = await warehouse("SELECT typeof(created_at) AS ty, campaign_id::INTEGER AS c, json_extract_string(data, '$.messageId') = message_id AS same FROM raw.email_sends ORDER BY created_at DESC LIMIT 1");
    assert.deepEqual(s, { ty: 'TIMESTAMP WITH TIME ZONE', c: 111, same: true }, 'the newest send, made since the first sync');
    const [c] = await warehouse("SELECT url, user_agent FROM raw.email_clicks WHERE url = 'https://example.com/p/1' LIMIT 1");
    assert.deepEqual(c, { url: 'https://example.com/p/1', user_agent: 'Mozilla/5.0' });
    const [p] = await warehouse("SELECT total::DOUBLE AS total, json_array_length(items)::INTEGER AS items, purchase_id LIKE 'order-%' AS id FROM raw.purchases WHERE purchase_id LIKE 'order-3-%'");
    assert.deepEqual(p, { total: 49.5, items: 1, id: true });
    const [e] = await warehouse("SELECT event_name, json_extract_string(data_fields, '$.page') AS page FROM raw.custom_events WHERE event_name = 'searched' LIMIT 1");
    assert.equal(e.event_name, 'searched');
    assert.match(e.page, /^\/p\/\d+$/);
    assert.equal(await n('SELECT count(*) AS n FROM raw.users WHERE user_id IS NULL AND user_key = email'), 36, 'email-only users are keyed by email');
    assert.equal(await n("SELECT count(*) AS n FROM raw.users WHERE profile_updated_at > now() - INTERVAL 10 MINUTE"), 3);
    const [u] = await warehouse("SELECT json_extract_string(data, '$.plan') AS plan, signup_date IS NOT NULL AS s FROM raw.users WHERE user_key = 'user-1'");
    assert.deepEqual(u, { plan: 'team', s: true });
    assert.equal(await n("SELECT count(*) AS n FROM raw.templates WHERE template_type = 'Workflow'"), 30);
    const [t] = await warehouse("SELECT typeof(created_at) AS ty FROM raw.templates LIMIT 1");
    assert.equal(t.ty, 'TIMESTAMP WITH TIME ZONE');
    assert.equal(await n("SELECT count(*) AS n FROM raw.campaigns WHERE campaign_state = 'Recurring'"), 470);
    assert.ok(requests.every((r) => r.headers['api-key'] === api.apiKey), 'the key in the Api-Key header, trimmed, on every request');
    assert.ok(requests.every((r) => !r.query.has('api_key')), 'never in the address');
    const campaigns = requests.filter((r) => r.path === '/api/campaigns');
    assert.deepEqual(campaigns.slice(0, 3).map((r) => r.query.get('page')), ['1', '2', '3'], 'campaigns paged with nextPageUrl');
    assert.ok(campaigns.every((r) => r.query.get('pageSize') === '1000'));
    assert.equal(requests.filter((r) => r.path === '/api/journeys').length, 4, 'journeys: two pages of 100, on each sync');
    assert.deepEqual(requests.filter((r) => r.path === '/api/templates').slice(0, 4).map((r) => r.query.get('templateType')), ['Base', 'Blast', 'Triggered', 'Workflow']);
    const sends = requests.filter((r) => r.path === '/api/export/data.json' && r.query.get('dataTypeName') === 'emailSend');
    assert.equal(sends.length, 5 + 1, 'five windows, then one');
    assert.equal(sends[0].query.get('startDateTime'), `${config.start_date} 00:00:00 +00:00`);
    assert.equal(sends[0].query.get('endDateTime'), `${new Date(api.today - 23 * DAY).toISOString().slice(0, 10)} 00:00:00 +00:00`);
    assert.match(sends[5].query.get('startDateTime'), /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2} \+00:00$/);
    assert.equal(requests.filter((r) => r.query.get('dataTypeName') === 'emailClick').length, 5 + 1 + 1, 'the rate-limited click export was asked again');
    assert.equal(requests.filter((r) => r.query.get('dataTypeName') === 'user').length, 6);
  },
});
