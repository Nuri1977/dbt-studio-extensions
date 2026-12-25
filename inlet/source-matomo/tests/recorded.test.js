'use strict';
// End to end against recorded Matomo responses (tests/recorded/matomoApi.js,
// sample data written by hand in the shape of Matomo's Reporting API
// reference, not captured from a real instance): check, discover, a first
// sync of two of three websites into a DuckDB warehouse (with one rate limit
// answer on the way), then more visits and an incremental sync.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createMatomoApi, ORIGIN } = require('./recorded/matomoApi');
const connector = require('../main');

const api = createMatomoApi();
const DAY = 86400000;

runRecordedApiSuite({
  name: 'Matomo',
  type: 'source-matomo',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  // The address pasted with index.php, two websites picked, 30 days.
  config: { base_url: 'https://analytics.example.com/index.php', token_auth: ` ${api.token} `, site_ids: '1, 3', start_date: api.day(api.today - 29 * DAY), lookback_days: 2 },
  badConfig: { base_url: 'https://analytics.example.com', token_auth: 'wrong' },
  badMessage: /Matomo refused the request \(Unable to authenticate with the provided token/,
  streams: ['sites', 'goals', 'daily_visits', 'daily_page_urls', 'daily_referrers', 'visits'],
  first: { sites: 2, goals: 3, daily_visits: 57, daily_page_urls: 114, daily_referrers: 114, visits: 300 },
  // Today and the two days before it again; the last visit of each website
  // again (an hour of lookback) and the two new ones.
  second: { sites: 2, goals: 3, daily_visits: 6, daily_page_urls: 12, daily_referrers: 12, visits: 4 },
  after: async ({ n, warehouse, requests }) => {
    assert.ok(requests.every((r) => r.method === 'POST' && !r.query.get('token_auth')));
    assert.equal(await n('SELECT count(*) AS n FROM raw.sites'), 2);
    assert.equal(await n('SELECT count(*) AS n FROM raw.goals WHERE idsite = 1'), 2);
    const [d] = await warehouse(`SELECT nb_visits::INTEGER AS v, bounce_rate AS b FROM raw.daily_visits WHERE idsite = 1 AND date = DATE '${api.day(api.today)}'`);
    assert.deepEqual(d, { v: 30 + ((api.today / DAY) % 11) + 1 + 40, b: '30%' });
    assert.equal(await n('SELECT count(*) AS n FROM raw.visits WHERE idsite = 1'), 152);
    const [x] = await warehouse('SELECT country_code AS c, action_details AS a FROM raw.visits WHERE id_visit = 300007');
    assert.equal(x.c, 'mk');
    assert.equal(JSON.parse(x.a)[0].url, 'https://site3.example/p3');
  },
});
