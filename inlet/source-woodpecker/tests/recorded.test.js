'use strict';
// End to end against recorded Woodpecker responses (tests/recorded/woodpeckerApi.js,
// sample data written by hand in the shape of Woodpecker's v1 API docs, not
// captured from a real account): check, discover, a first sync of every stream
// into a DuckDB warehouse (with one rate limit answer on the way), then a new
// prospect and a second sync.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createWoodpeckerApi, ORIGIN } = require('./recorded/woodpeckerApi');
const connector = require('../main');

const api = createWoodpeckerApi();

runRecordedApiSuite({
  name: 'Woodpecker',
  type: 'source-woodpecker',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config: { api_key: ` ${api.key} ` },
  badConfig: { api_key: 'wrong' },
  badMessage: /Woodpecker refused the API key \(Invalid API key\)/,
  streams: ['campaigns', 'prospects', 'campaign_prospects'],
  first: { campaigns: 3, prospects: 1100, campaign_prospects: 1100 },
  // No changed-since filter, so every stream is read whole again.
  second: { campaigns: 3, prospects: 1101, campaign_prospects: 1101 },
  after: async ({ n, warehouse, requests }) => {
    assert.ok(requests.some((r) => r.path === '/rest/v1/prospects' && r.query.get('page') === '3' && !r.query.get('campaigns_id')));
    assert.equal(await n('SELECT count(*) AS n FROM raw.campaign_prospects WHERE campaign_id = 42'), 367);
    const [p] = await warehouse('SELECT tags AS t, status AS s, last_replied IS NOT NULL AS r FROM raw.prospects WHERE id = 7044');
    assert.deepEqual(p, { t: '#vip, #q3', s: 'REPLIED', r: true });
  },
});
