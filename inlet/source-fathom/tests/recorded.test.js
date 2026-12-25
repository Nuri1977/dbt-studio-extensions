'use strict';
// End to end against recorded Fathom Analytics responses (tests/recorded/fathomApi.js,
// sample data written by hand in the shape of Fathom's API docs, not captured
// from a real account): check, discover, a first sync of 30 days into a
// DuckDB warehouse (with one rate limit answer on the way), then more visits
// today and an incremental sync that reads the last days again.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createFathomApi, ORIGIN } = require('./recorded/fathomApi');
const connector = require('../main');

const api = createFathomApi();
const DAY = 86400000;

runRecordedApiSuite({
  name: 'Fathom Analytics',
  type: 'source-fathom',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config: { api_key: ` ${api.key} `, start_date: api.day(api.today - 29 * DAY), lookback_days: 3 },
  badConfig: { api_key: 'wrong' },
  badMessage: /Fathom refused the API key \(Unauthenticated\)/,
  streams: ['sites', 'events', 'daily_pageviews', 'daily_pages', 'daily_referrers'],
  first: { sites: 2, events: 6, daily_pageviews: 60, daily_pages: 180, daily_referrers: 120 },
  // Today and the three days before it again, for both sites.
  second: { sites: 2, events: 7, daily_pageviews: 8, daily_pages: 24, daily_referrers: 16 },
  after: async ({ n, warehouse, requests }) => {
    const last = requests.filter((r) => r.path === '/v1/aggregations').pop();
    assert.equal(last.query.get('date_from'), `${api.day(api.today - 3 * DAY)} 00:00:00`);
    assert.equal(await n('SELECT count(*) AS n FROM raw.daily_pageviews'), 60);
    const [r] = await warehouse(`SELECT visits, pageviews, bounce_rate AS b FROM raw.daily_pageviews WHERE site_id = 'ABCDEF' AND date = DATE '${api.day(api.today)}'`);
    assert.equal(Number(r.visits), 10 + ((api.today / DAY) % 17) + 100);
    assert.equal(Number(r.pageviews), Number(r.visits) * 3);
    assert.equal(Number(r.b), 0.4);
    assert.equal(await n("SELECT count(*) AS n FROM raw.daily_pages WHERE pathname = '/pricing'"), 60);
  },
});
