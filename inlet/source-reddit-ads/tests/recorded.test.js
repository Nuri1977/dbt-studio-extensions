'use strict';
// End to end against recorded Reddit Ads responses (tests/recorded/redditAdsApi.js,
// sample data written by hand in the shape of Reddit's Ads API reference, not
// captured from a real account): check, discover, a first sync of every
// stream into a DuckDB warehouse (with one rate limit answer on the way), then
// more clicks today and an incremental sync of the report.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createRedditAdsApi } = require('./recorded/redditAdsApi');
const connector = require('../main');

const DAY = 86400000;
const api = createRedditAdsApi();
const day = (t) => new Date(t).toISOString().slice(0, 10);
const config = { client_id: api.clientId, client_secret: ` ${api.clientSecret} `, refresh_token: api.refreshToken, ad_account_id: ` ${api.account} `, start_date: day(Date.now() - 90 * DAY) };

runRecordedApiSuite({
  name: 'Reddit Ads',
  type: 'source-reddit-ads',
  connector,
  api: { origins: api.handlers, advance: api.advance },
  config,
  badConfig: { ...config, client_secret: 'wrong' },
  badMessage: /The sign-in was refused \(401\)/,
  streams: ['campaigns', 'ad_groups', 'ads', 'campaign_report_daily'],
  // The report: three campaigns on each of the last 60 days and today.
  first: { campaigns: 6, ad_groups: 12, ads: 24, campaign_report_daily: 183 },
  // From three days before the newest day read (the look-back): four days.
  second: { campaigns: 6, ad_groups: 12, ads: 24, campaign_report_daily: 12 },
  after: async ({ n, warehouse, requests }) => {
    const r = requests.filter((q) => q.path.endsWith('/reports'));
    assert.ok(r.some((q) => q.body.data.starts_at === `${config.start_date}T00:00:00Z`));
    assert.ok(requests.some((q) => q.query.get('page.token') === '100') === false);
    assert.equal(await n('SELECT count(*) AS n FROM raw.campaign_report_daily'), 183);
    const [row] = await warehouse(`SELECT CAST(clicks AS INTEGER) AS c FROM raw.campaign_report_daily WHERE campaign_id = 'c1' AND date = DATE '${day(Date.now())}'`);
    assert.deepEqual(row, { c: 26 });
  },
});
