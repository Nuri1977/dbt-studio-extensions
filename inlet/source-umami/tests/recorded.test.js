'use strict';
// End to end against recorded Umami Cloud responses (tests/recorded/umamiApi.js,
// sample data written by hand in the shape of Umami's API docs, not captured
// from a real account): check, discover, a first sync of 30 days into a DuckDB
// warehouse (with one rate limit answer on the way), then more pageviews, a
// new session and new events, and an incremental sync.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createUmamiApi, ORIGIN } = require('./recorded/umamiApi');
const connector = require('../main');

const api = createUmamiApi();
const DAY = 86400000;

runRecordedApiSuite({
  name: 'Umami',
  type: 'source-umami',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config: { api_key: ` ${api.key} `, start_date: api.day(api.today - 29 * DAY), lookback_days: 2 },
  badConfig: { api_key: 'wrong' },
  badMessage: /Umami refused the API key \(Unauthorized\)/,
  streams: ['websites', 'daily_pageviews', 'daily_sessions', 'sessions', 'events'],
  first: { websites: 2, daily_pageviews: 60, daily_sessions: 60, sessions: 240, events: 460 },
  // Today and the two days before it again; the last session and event of each
  // website again (an hour of lookback) and the new ones.
  second: { websites: 2, daily_pageviews: 6, daily_sessions: 6, sessions: 3, events: 4 },
  after: async ({ n, warehouse }) => {
    assert.equal(await n('SELECT count(*) AS n FROM raw.events'), 462);
    const [d] = await warehouse(`SELECT pageviews::INTEGER AS p FROM raw.daily_pageviews WHERE website_id = '0f6ca1-site' AND date = DATE '${api.day(api.today)}'`);
    assert.equal(d.p, 50 + ((api.today / DAY) % 9) + 20 + 30);
    const [s] = await warehouse("SELECT city AS c, views::INTEGER AS v FROM raw.sessions WHERE id = '0f6ca1-site-s7'");
    assert.deepEqual(s, { c: 'Skopje', v: 4 });
  },
});
