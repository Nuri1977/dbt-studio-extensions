'use strict';
// End to end against recorded Simple Analytics responses (tests/recorded/simpleApi.js,
// sample data written by hand in the shape of the Stats API docs, not captured
// from a real website): check, discover, a first sync of 30 days into a DuckDB
// warehouse (with one rate limit answer on the way), then more pageviews today
// and an incremental sync that reads the last days again.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createSimpleApi, ORIGIN } = require('./recorded/simpleApi');
const connector = require('../main');

const api = createSimpleApi();
const DAY = 86400000;

runRecordedApiSuite({
  name: 'Simple Analytics',
  type: 'source-simple-analytics',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  // The website typed as an address.
  config: { api_key: ` ${api.key} `, user_id: api.user, hostname: 'https://Shop.example/', start_date: api.day(api.today - 29 * DAY), lookback_days: 2 },
  badConfig: { api_key: 'wrong', user_id: api.user, hostname: 'shop.example' },
  badMessage: /Simple Analytics refused the key or user ID \(Invalid API key or user ID\)/,
  streams: ['daily_stats', 'daily_pages', 'daily_referrers', 'daily_countries'],
  first: { daily_stats: 30, daily_pages: 90, daily_referrers: 60, daily_countries: 90 },
  // Today and the two days before it again.
  second: { daily_stats: 3, daily_pages: 9, daily_referrers: 6, daily_countries: 9 },
  after: async ({ n, warehouse, requests }) => {
    assert.ok(requests.every((r) => r.query.get('version') === '6'));
    assert.equal(await n('SELECT count(*) AS n FROM raw.daily_pages'), 90);
    const t = api.day(api.today);
    const [s] = await warehouse(`SELECT pageviews::INTEGER AS p, hostname AS h FROM raw.daily_stats WHERE date = DATE '${t}'`);
    assert.deepEqual(s, { p: 20 + ((api.today / DAY) % 13) + 50, h: 'shop.example' });
    const [p] = await warehouse(`SELECT pageviews::INTEGER AS p FROM raw.daily_pages WHERE date = DATE '${t}' AND value = '/pricing'`);
    assert.equal(p.p, 20 + ((api.today / DAY) % 13) + 2 + 50);
  },
});
