'use strict';
// End to end against recorded lemlist responses (tests/recorded/lemlistApi.js,
// sample data written by hand in the shape of lemlist's API reference, not
// captured from a real team): check, discover, a first sync of every stream
// into a DuckDB warehouse (with one rate limit answer on the way), then new
// data and an incremental sync. Needs INLET_DUCKDB_NODE_API (see
// ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createLemlistApi } = require('./recorded/lemlistApi');
const connector = require('../main');

const api = createLemlistApi();
const config = { api_key: ` ${api.key} `, start_date: '2025-01-01' };

runRecordedApiSuite({
  name: 'lemlist',
  type: 'source-lemlist',
  connector,
  api: { origins: { [api.origin]: api.handler }, advance: api.advance },
  config,
  badConfig: { ...config, api_key: 'wrong' },
  badMessage: /lemlist refused the API key \(Unauthorized\)/,
  streams: ['campaigns', 'activities', 'unsubscribes'],
  // 760 of 1,000 activities are on or after the start date.
  first: { campaigns: 7, activities: 760, unsubscribes: 30 },
  // Activities: the one at the saved createdAt, read again, and the six new.
  second: { campaigns: 8, activities: 7, unsubscribes: 31 },
  after: async ({ n, warehouse, requests }) => {
    assert.equal(await n('SELECT count(*) AS n FROM raw.activities'), 766);
    assert.equal(await n("SELECT count(*) AS n FROM raw.activities WHERE created_at < TIMESTAMPTZ '2025-01-01 00:00:00+00'"), 0);
    const [a] = await warehouse("SELECT type, campaign_name, lead_email, sequence_step::INTEGER AS step, is_first, url FROM raw.activities WHERE _id = 'act_00000000000000302'");
    assert.deepEqual(a, { type: 'emailsClicked', campaign_name: 'Outbound 1', lead_email: 'lead2@example.com', step: 2, is_first: false, url: 'https://shop.example.com/pricing' });
    const [c] = await warehouse("SELECT status, labels::VARCHAR AS labels FROM raw.campaigns WHERE name = 'Outbound 3'");
    assert.deepEqual(c, { status: 'ended', labels: '["q1"]' });
    assert.equal(await n("SELECT count(*) AS n FROM raw.unsubscribes WHERE source = 'api'"), 10);
    const acts = requests.filter((r) => r.path === '/api/activities');
    // First sync: pages at offsets 0..700, stopped once a page ended before
    // the start date; the incremental sync stops after its first page.
    assert.deepEqual(acts.map((r) => r.query.get('offset')).filter((o, i, all) => all.indexOf(o) === i), ['0', '100', '200', '300', '400', '500', '600', '700']);
    assert.equal(acts.filter((r) => r.query.get('offset') === '0').length, 2);
    assert.ok(acts.every((r) => r.query.get('limit') === '100' && r.query.get('version') === 'v2'));
  },
});
