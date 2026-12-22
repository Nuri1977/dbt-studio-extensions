'use strict';
// End to end against recorded Klaviyo responses
// (tests/recorded/klaviyoApi.js): check, discover, a first sync of every
// stream into a DuckDB warehouse (with one rate limit answer on the way),
// then new and changed profiles and new events, and an incremental sync.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createKlaviyoApi } = require('./recorded/klaviyoApi');
const connector = require('../main');

const api = createKlaviyoApi();
const config = { api_key: api.key, start_date: '2025-01-01' };

runRecordedApiSuite({
  name: 'Klaviyo',
  type: 'source-klaviyo',
  connector,
  api: { origins: { 'https://a.klaviyo.com': api.handler }, advance: api.advance },
  config,
  badConfig: { api_key: 'pk_wrong' },
  badMessage: /Klaviyo refused the API key: Missing or invalid private key\.$/,
  streams: ['profiles', 'events', 'lists', 'segments', 'campaigns', 'flows', 'metrics'],
  first: { profiles: 800, events: 1500, lists: 14, segments: 6, campaigns: 30, flows: 9, metrics: 20 },
  // The filters start a second before the saved cursor (greater-than is
  // strict), so the newest profile and event of the last sync come again.
  second: { profiles: 9, events: 11, lists: 14, segments: 6, campaigns: 30, flows: 9, metrics: 20 },
  after: async ({ n, warehouse, requests }) => {
    assert.equal(await n('SELECT count(*) AS n FROM raw.profiles'), 805);
    assert.equal(await n("SELECT count(*) AS n FROM raw.profiles WHERE first_name = 'Returning'"), 3);
    const [e] = await warehouse("SELECT metric_id, profile_id, CAST(json_extract(event_properties, '$.value') AS INTEGER) AS v, typeof(datetime) AS ty FROM raw.events WHERE uuid = '00000000-0000-4000-8000-000000000012'");
    assert.deepEqual(e, { metric_id: 'MET2', profile_id: '01JPROF0000000000000000013', v: 84, ty: 'TIMESTAMP WITH TIME ZONE' });
    assert.equal(await n("SELECT count(*) AS n FROM raw.campaigns WHERE status = 'Draft' AND send_time IS NULL"), 6);
    assert.equal(await n("SELECT count(*) AS n FROM raw.metrics WHERE integration = 'Shopify'"), 10);
    const profilePages = requests.filter((r) => r.path === '/api/profiles');
    assert.ok(profilePages.some((r) => r.query.get('page[cursor]')), 'links.next was followed');
    assert.ok(profilePages.every((r) => /^greater-than\(updated,\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z\)$/.test(r.query.get('filter'))));
  },
});
