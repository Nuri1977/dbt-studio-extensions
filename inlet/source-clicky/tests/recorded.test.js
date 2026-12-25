'use strict';
// End to end against recorded Clicky answers (tests/recorded/clickyApi.js,
// sample data written by hand in the shape of Clicky's API documentation, not
// captured from a real site): check, discover, a first sync of every stream
// into a DuckDB warehouse (with one rate limit answer on the way), then a new
// visit and a second sync.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createClickyApi, ORIGIN } = require('./recorded/clickyApi');
const connector = require('../main');

const api = createClickyApi();
const DAY = 86400000;

runRecordedApiSuite({
  name: 'Clicky',
  type: 'source-clicky',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config: { site_id: api.site, site_key: ` ${api.key} `, start_date: api.day(api.today - 29 * DAY), lookback_days: 2 },
  badConfig: { site_id: api.site, site_key: 'wrong' },
  badMessage: /Clicky refused the site key \(Invalid sitekey\)/,
  streams: ['visitors', 'actions', 'daily_visitors', 'daily_actions'],
  first: { visitors: 120, actions: 240, daily_visitors: 30, daily_actions: 30 },
  // Today's list again from the last visit less an hour (the date filter is by
  // day, so older rows of today are dropped), and three days of counts.
  second: { visitors: 3, actions: 4, daily_visitors: 3, daily_actions: 3 },
  after: async ({ n, warehouse }) => {
    assert.equal(await n('SELECT count(*) AS n FROM raw.visitors'), 121);
    const [v] = await warehouse("SELECT referrer_search AS s, actions::INTEGER AS a, custom AS c FROM raw.visitors WHERE session_id = 's100007'");
    assert.deepEqual({ ...v, c: JSON.parse(v.c) }, { s: 'shoes', a: 2, c: { plan: 'gold' } });
    const [d] = await warehouse(`SELECT value::INTEGER AS v FROM raw.daily_visitors WHERE date = DATE '${api.day(api.today)}'`);
    assert.equal(d.v, 5);
  },
});
