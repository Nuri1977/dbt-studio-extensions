'use strict';
// End to end against recorded Customer.io App API responses
// (tests/recorded/customerioApi.js, written by hand from Customer.io's App
// API reference, not captured from a real account): check, a refused key,
// discover, a first sync of every stream into a DuckDB warehouse (with one
// rate limit answer on the way), then new deliveries and activities, a
// delivery opened since, and an incremental sync. Needs
// INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createCustomerioApi } = require('./recorded/customerioApi');
const connector = require('../main');

const DAY = 86400000;
const api = createCustomerioApi();
// An EU workspace; deliveries and activities of the last 60 days, deliveries
// 45 days a request.
const config = { api_key: ` ${api.apiKey} `, region: 'eu', start_date: new Date(api.today - 60 * DAY).toISOString().slice(0, 10), window_days: 45, lookback_days: 3 };

runRecordedApiSuite({
  name: 'Customer.io',
  type: 'source-customerio',
  connector,
  api: { origins: api.origins, advance: api.advance },
  config,
  badConfig: { ...config, region: 'us' },
  badMessage: /Customer\.io refused the App API key \(Unauthorized request\)\. Check that it is an App API key, not a Track API key, and that the account region is right: a key of an EU account is refused by the US servers\./,
  streams: ['campaigns', 'campaign_actions', 'newsletters', 'broadcasts', 'segments', 'segment_members', 'transactional_messages', 'sender_identities', 'snippets', 'messages', 'activities'],
  // Deliveries: one an hour, 1,440 in the last 60 days, in a 45-day window
  // (1,080, two pages of 1,000) and a 15-day one (360); activities: one
  // every 2 hours, 720 in 60 days, newest first, the read stopping at the
  // page that reaches past the start (8 pages of 100).
  first: { campaigns: 4, campaign_actions: 40, newsletters: 230, broadcasts: 3, segments: 5, segment_members: 3747, transactional_messages: 4, sender_identities: 6, snippets: 5, messages: 1440, activities: 720 },
  // Deliveries and activities: those within 3 days before the saved cursor
  // (73 deliveries, 37 activities), and the new ones (5 and 4). The other
  // streams are read whole (a new newsletter and a new segment member).
  second: { campaigns: 4, campaign_actions: 40, newsletters: 231, broadcasts: 3, segments: 5, segment_members: 3748, transactional_messages: 4, sender_identities: 6, snippets: 5, messages: 78, activities: 41 },
  after: async ({ n, warehouse, requests }) => {
    assert.equal(await n('SELECT count(*) AS n FROM raw.messages'), 1445);
    assert.equal(await n('SELECT count(*) AS n FROM raw.activities'), 724);
    assert.equal(await n(`SELECT count(*) AS n FROM raw.messages WHERE created < TIMESTAMPTZ '${config.start_date} 00:00:00+00'`), 0, 'no delivery before the start date');
    assert.equal(await n(`SELECT count(*) AS n FROM raw.activities WHERE "timestamp" < TIMESTAMPTZ '${config.start_date} 00:00:00+00'`), 0, 'no activity before the start date');
    const [m] = await warehouse("SELECT opened_at IS NOT NULL AS opened, clicked_at IS NOT NULL AS clicked, json_extract(metrics, '$.clicked') IS NOT NULL AS j, typeof(created) AS ty FROM raw.messages WHERE id = 'dlv000010='");
    assert.deepEqual(m, { opened: true, clicked: true, j: true, ty: 'TIMESTAMP WITH TIME ZONE' }, 'the delivery opened since was read again');
    const [f] = await warehouse("SELECT failure_message, delivered_at IS NULL AS undelivered, customer_id IS NULL AS anon, customer_cio_id FROM raw.messages WHERE id = 'dlv000028='");
    assert.deepEqual(f, { failure_message: 'Mailbox does not exist', undelivered: true, anon: true, customer_cio_id: 'c100001c' });
    assert.equal(await n('SELECT count(*) AS n FROM raw.segment_members WHERE segment_id = 1'), 2500);
    assert.equal(await n('SELECT count(*) AS n FROM raw.segment_members WHERE customer_id IS NULL'), 375, 'people without an ID of the workspace keep their cio_id');
    const [a] = await warehouse('SELECT count(*)::INTEGER AS n, max(id)::INTEGER AS last FROM raw.campaign_actions WHERE campaign_id = 1');
    assert.deepEqual(a, { n: 25, last: 124 });
    const [act] = await warehouse("SELECT type, delivery_type, json_extract_string(data, '$.delivery_id') AS d FROM raw.activities WHERE id = '01J00000000000000000000003'");
    assert.deepEqual(act, { type: 'sent_email', delivery_type: 'email', d: 'dlv3=' });
    assert.ok(requests.every((r) => r.headers.authorization === `Bearer ${api.apiKey}`), 'the App API key as a Bearer token, trimmed');
    assert.ok(requests.every((r) => r.path.startsWith('/v1/')));
    const msgs = requests.filter((r) => r.path === '/v1/messages' && r.query.get('limit'));
    assert.ok(msgs.every((r) => r.query.get('limit') === '1000' && /^\d+$/.test(r.query.get('start_ts')) && /^\d+$/.test(r.query.get('end_ts'))));
    assert.equal(Number(msgs[0].query.get('start_ts')), (api.today - 60 * DAY) / 1000, 'the first window starts at the start date');
    assert.equal(Number(msgs[0].query.get('end_ts')) - Number(msgs[0].query.get('start_ts')), 45 * 86400, 'windows of 45 days');
    assert.ok(msgs.some((r) => r.query.get('start')), 'deliveries were paged with next/start');
    const acts = requests.filter((r) => r.path === '/v1/activities');
    assert.ok(acts.every((r) => r.query.get('limit') === '100'));
    assert.equal(acts.length, 8 + 1, 'activities stop at the page that reaches past the start (8 pages, then 1)');
    const members = requests.filter((r) => r.path === '/v1/segments/1/membership');
    assert.equal(members.length, 6, 'segment 1 in three pages of 1,000, on each sync');
    assert.ok(members.every((r) => r.query.get('limit') === '1000'));
    const news = requests.filter((r) => r.path === '/v1/newsletters');
    assert.ok(news.every((r) => r.query.get('limit') === '100' && r.query.get('sort') === 'asc'));
    assert.equal(requests.filter((r) => r.path === '/v1/campaigns/1/actions').length, 7, '25 actions, 10 a page, on each sync, and the third page once more after the 429');
    assert.equal(requests.filter((r) => r.path === '/v1/campaigns/1/actions' && r.query.get('start')).length, 5, 'pages after the first ask with start');
  },
});
