'use strict';
// End to end against recorded Google Ads responses (tests/recorded/googleAdsApi.js):
// OAuth, check, discover (with a custom GAQL query typed through the field
// service), a first sync of the last 14 days into a DuckDB warehouse, then
// late conversions and a new campaign, and an incremental sync of the last
// days again. Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createGoogleAdsApi, CLIENT } = require('./recorded/googleAdsApi');
const connector = require('../main');

const DAY = 86400000;
const iso = (t) => new Date(t).toISOString().slice(0, 10);
const today = iso(Date.now());
const start = iso(Date.now() - 13 * DAY);
const again = iso(Date.now() - 3 * DAY);
const api = createGoogleAdsApi();
const config = {
  developer_token: CLIENT.devToken,
  client_id: CLIENT.id,
  client_secret: CLIENT.secret,
  refresh_token: CLIENT.refresh,
  start_date: start,
  lookback_days: 3,
  window_days: 7,
  custom_queries: [
    { name: 'search_terms_daily', query: 'SELECT search_term_view.search_term, search_term_view.status, campaign.id, ad_group.id, segments.date, metrics.clicks, metrics.cost_micros FROM search_term_view', primary_key: 'customer_id, ad_group_id, search_term_view_search_term, date' },
  ],
};
const streams = ['accounts', 'campaigns', 'ad_groups', 'ads', 'keywords', 'campaign_stats_daily', 'ad_group_stats_daily', 'ad_stats_daily', 'keyword_stats_daily', 'search_terms_daily'];
const counts = (from, to) => ({
  accounts: 2,
  campaigns: api.count('campaign'),
  ad_groups: api.count('ad_group'),
  ads: api.count('ad_group_ad'),
  keywords: api.count('ad_group_criterion'),
  campaign_stats_daily: api.count('campaign', from, to),
  ad_group_stats_daily: api.count('ad_group', from, to),
  ad_stats_daily: api.count('ad_group_ad', from, to),
  keyword_stats_daily: api.count('keyword_view', from, to),
  search_terms_daily: api.count('search_term_view', from, to),
});
const first = counts(start, today);
api.advance();
const second = counts(again, today);
api.reset();

runRecordedApiSuite({
  name: 'Google Ads',
  type: 'source-google-ads',
  connector,
  api: { origins: api.origins, advance: api.advance },
  config,
  badConfig: { ...config, refresh_token: '1//revoked' },
  badMessage: /sign-in was refused: Token has been expired or revoked/,
  streams,
  first,
  second,
  after: async ({ warehouse, n, requests }) => {
    assert.equal(await n('SELECT count(*) AS n FROM raw.campaign_stats_daily'), first.campaign_stats_daily + 1, 'one new campaign-day; the days read again are kept once');
    assert.equal(await n('SELECT count(*) AS n FROM raw.search_terms_daily'), first.search_terms_daily + 6);
    const yesterday = iso(Date.now() - DAY);
    const [row] = await warehouse(`SELECT conversions, typeof(date) AS t, typeof(cost_micros) AS c, campaign_name FROM raw.campaign_stats_daily WHERE campaign_id = 111001 AND date = DATE '${yesterday}'`);
    assert.equal(row.t, 'DATE');
    assert.equal(row.c, 'BIGINT');
    assert.ok(Number(row.conversions) >= 2, 'late conversions updated the row');
    const [ad] = await warehouse("SELECT json_extract_string(ad_group_ad_ad_final_urls, '$[0]') AS url FROM raw.ads WHERE ad_group_ad_ad_id = 11100111");
    assert.equal(ad.url, 'https://shop.example.com/p/11100111');
    const searches = requests.filter((r) => /googleAds:search$/.test(r.path));
    assert.ok(searches.every((r) => r.headers['developer-token'] === CLIENT.devToken));
    assert.ok(!searches.some((r) => r.path.includes('9990001111') && /metrics\./.test(r.body.query)), 'no metrics asked of the manager account');
    assert.ok(searches.some((r) => r.body.query.includes(`segments.date BETWEEN '${again}' AND '${today}'`)), 'the incremental sync starts 3 days back');
  },
});
