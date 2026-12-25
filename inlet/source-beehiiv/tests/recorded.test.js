'use strict';
// End to end against recorded beehiiv responses (tests/recorded/beehiivApi.js,
// sample data written by hand in the shape of beehiiv's API v2 reference, not
// captured from a real publication): check, discover, a first sync of every
// stream into a DuckDB warehouse (with one rate limit answer on the way), then
// a new subscription and a second sync.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createBeehiivApi, ORIGIN } = require('./recorded/beehiivApi');
const connector = require('../main');

const api = createBeehiivApi();
const config = { api_key: ` ${api.key} `, publication_id: ` ${api.pub} ` };

runRecordedApiSuite({
  name: 'beehiiv',
  type: 'source-beehiiv',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config,
  badConfig: { ...config, api_key: 'wrong' },
  badMessage: /beehiiv refused the API key or publication \(Your API key is invalid\.\)/,
  streams: ['subscriptions', 'posts', 'segments', 'custom_fields'],
  first: { subscriptions: 210, posts: 12, segments: 2, custom_fields: 1 },
  // beehiiv has no changed-since filter, so every stream is read whole again.
  second: { subscriptions: 211, posts: 12, segments: 2, custom_fields: 1 },
  after: async ({ n, warehouse, requests }) => {
    assert.ok(requests.some((r) => r.path.endsWith('/subscriptions') && r.query.get('cursor') === '200'));
    assert.equal(await n('SELECT count(*) AS n FROM raw.subscriptions'), 211);
    const [r] = await warehouse("SELECT subscription_tier AS t, strftime(created, '%Y-%m-%d %H') AS c FROM raw.subscriptions WHERE id = 'sub_30'");
    assert.deepEqual(r, { t: 'premium', c: '2026-04-02 06' });
    const [p] = await warehouse("SELECT publish_date IS NULL AS d, stats->'email'->>'opens' AS o FROM raw.posts WHERE id = 'post_11'");
    assert.deepEqual(p, { d: true, o: '90' });
  },
});
