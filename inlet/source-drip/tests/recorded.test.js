'use strict';
// End to end against recorded Drip responses (tests/recorded/dripApi.js, sample
// data written by hand in the shape of Drip's API documentation, not captured
// from a real account): check, discover, a first sync of every stream into a
// DuckDB warehouse (with one rate limit answer on the way), then new data and
// an incremental sync. Needs INLET_DUCKDB_NODE_API (see
// ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createDripApi, ORIGIN } = require('./recorded/dripApi');
const connector = require('../main');

const api = createDripApi();
const config = { api_token: `${api.token} `, account_id: ` ${api.account}`, start_date: '2025-01-01' };

runRecordedApiSuite({
  name: 'Drip',
  type: 'source-drip',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config,
  badConfig: { ...config, api_token: 'wrong' },
  badMessage: /Drip refused the API token \(The API token is invalid\)/,
  streams: ['subscribers', 'campaigns', 'broadcasts', 'workflows'],
  // 2,040 of 2,100 subscribers joined on or after the start date, over three pages.
  first: { subscribers: 2040, campaigns: 7, broadcasts: 130, workflows: 4 },
  // The newest one read again, and the four new ones.
  second: { subscribers: 5, campaigns: 7, broadcasts: 131, workflows: 4 },
  after: async ({ n, warehouse, requests }) => {
    assert.equal(await n('SELECT count(*) AS n FROM raw.subscribers'), 2044);
    assert.equal(await n("SELECT count(*) AS n FROM raw.subscribers WHERE status = 'unsubscribed'"), 227);
    const [s] = await warehouse("SELECT email, lifetime_value AS v, custom_fields->>'plan' AS plan, tags::VARCHAR AS t FROM raw.subscribers WHERE id = 'z1togz2hcjrkpp5treip63'");
    assert.deepEqual(s, { email: 'buyer63@example.com', v: 49.5, plan: 'pro', t: '["Customer"]' });
    assert.equal(await n("SELECT count(*) AS n FROM raw.broadcasts WHERE status = 'draft'"), 6);
    const subs = requests.filter((r) => r.path === `/v2/${api.account}/subscribers`);
    assert.ok(subs.every((r) => r.query.get('status') === 'all' && r.query.get('per_page') === '1000'));
    assert.equal(subs[0].query.get('subscribed_after'), '2025-01-01T00:00:00.000Z');
    assert.deepEqual(requests.filter((r) => r.path === `/v2/${api.account}/broadcasts`).map((r) => r.query.get('page')).slice(0, 2), ['1', '2']);
  },
});
