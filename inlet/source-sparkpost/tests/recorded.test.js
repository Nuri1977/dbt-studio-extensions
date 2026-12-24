'use strict';
// End to end against recorded SparkPost responses (tests/recorded/sparkpostApi.js,
// sample data written by hand in the shape of SparkPost's API reference, not
// captured from a real account): check, discover, a first sync of every
// stream into a DuckDB warehouse (with one rate limit answer on the way),
// then new data and an incremental sync. Needs INLET_DUCKDB_NODE_API (see
// ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createSparkpostApi } = require('./recorded/sparkpostApi');
const connector = require('../main');

const api = createSparkpostApi();
// A start date long ago: the read starts 10 days back, as far as SparkPost goes.
const config = { api_key: ` ${api.key} `, region: 'us', start_date: '2025-01-01' };

runRecordedApiSuite({
  name: 'SparkPost',
  type: 'source-sparkpost',
  connector,
  api: { origins: { [api.origin]: api.handler }, advance: api.advance },
  config,
  badConfig: { ...config, api_key: 'wrong' },
  badMessage: /SparkPost refused the API key \(Unauthorized\.\)/,
  streams: ['message_events', 'templates', 'sending_domains', 'recipient_lists', 'suppression_list'],
  // The 1,412 events of the last 10 days (288 of 1,700 are older).
  first: { message_events: 1412, templates: 5, sending_domains: 3, recipient_lists: 3, suppression_list: 12500 },
  // Events: the one at the saved timestamp, read again, and the four new.
  second: { message_events: 5, templates: 6, sending_domains: 3, recipient_lists: 3, suppression_list: 12501 },
  after: async ({ n, warehouse, requests }) => {
    for (const r of requests) assert.ok([api.key, 'wrong'].includes(r.headers.authorization), r.path);
    assert.equal(await n('SELECT count(*) AS n FROM raw.message_events'), 1416);
    const [b] = await warehouse("SELECT type, bounce_class, reason, campaign_id, subaccount_id::INTEGER AS sub, rcpt_meta->>'order' AS ord FROM raw.message_events WHERE event_id = '92356927693810300'");
    assert.deepEqual(b, { type: 'bounce', bounce_class: '10', reason: '550 5.1.1 user unknown', campaign_id: 'receipts', sub: 7, ord: '300' });
    const [c] = await warehouse("SELECT target_link_url, geo_ip->>'city' AS city, rcpt_tags::VARCHAR AS tags FROM raw.message_events WHERE event_id = '92356927693810299'");
    assert.deepEqual(c, { target_link_url: 'https://shop.example.com/sale', city: 'Skopje', tags: '["web"]' });
    const [d] = await warehouse("SELECT ownership_verified, dkim_status, compliance_status FROM raw.sending_domains WHERE domain = 'news.example.com'");
    assert.deepEqual(d, { ownership_verified: false, dkim_status: 'unverified', compliance_status: 'pending' });
    assert.equal(await n("SELECT count(*) AS n FROM raw.suppression_list WHERE type = 'transactional'"), 6251);
    assert.equal(await n('SELECT count(*) AS n FROM raw.recipient_lists WHERE total_accepted_recipients = 300'), 1);
    const ev = requests.filter((r) => r.path === '/api/v1/events/message' && r.query.get('per_page') === '10000');
    assert.ok(ev.every((r) => /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(r.query.get('from'))), 'from to the minute');
    const sup = requests.filter((r) => r.path === '/api/v1/suppression-list');
    assert.deepEqual(sup.slice(0, 2).map((r) => r.query.get('cursor')), ['initial', '10000'], 'the second page from links.next');
  },
});
