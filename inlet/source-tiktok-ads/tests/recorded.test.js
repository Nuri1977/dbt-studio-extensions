'use strict';
// End to end against recorded TikTok API for Business responses
// (tests/recorded/tiktokAdsApi.js): check, a refused token, discover, a first
// sync of two advertisers into a DuckDB warehouse (with one throttled answer
// on the way, waited out), then a new campaign and late conversions and an
// incremental sync. Needs INLET_DUCKDB_NODE_API (see
// ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createTikTokAdsApi } = require('./recorded/tiktokAdsApi');
const hooks = require('../hooks');
const connector = require('../main');

hooks.setRetryWaits([0.05, 0.05, 0.05]);
const api = createTikTokAdsApi();
const config = { access_token: api.token, advertiser_ids: api.advertiserIds().join(', '), start_date: api.day(-59), lookback_days: 7 };

runRecordedApiSuite({
  name: 'TikTok Ads',
  type: 'source-tiktok-ads',
  connector,
  api: { origins: { 'https://business-api.tiktok.com': api.handler }, advance: api.advance },
  config,
  badConfig: { ...config, access_token: 'wrong' },
  badMessage: /TikTok refused the request: Access token is incorrect or has been revoked. \(code 40105\)/,
  streams: ['advertisers', 'campaigns', 'ad_groups', 'ads', 'campaign_report_daily', 'ad_report_daily'],
  // Campaigns 25 + 8, ad groups 60 + 15, ads 150 + 30; reports for 60 days
  // (two windows of 30) of the 10 + 4 delivering campaigns and 40 + 10
  // delivering ads (the first advertiser's ad windows are two pages of 1,000).
  first: { advertisers: 2, campaigns: 33, ad_groups: 75, ads: 180, campaign_report_daily: 840, ad_report_daily: 3000 },
  // 8 days again (7 days of lookback and today), and the new campaign and its
  // two ads today.
  second: { advertisers: 2, campaigns: 34, ad_groups: 76, ads: 182, campaign_report_daily: 113, ad_report_daily: 402 },
  after: async ({ n, warehouse, requests }) => {
    assert.equal(await n('SELECT count(*) AS n FROM raw.campaign_report_daily'), 841);
    assert.equal(await n('SELECT count(*) AS n FROM raw.ad_report_daily'), 3002);
    const expected = api.metricsOf(api.firstAdId(), -1, true);
    const [late] = await warehouse(`SELECT conversions::INTEGER AS conversions, impressions::INTEGER AS impressions, spend::DOUBLE AS spend, campaign_id FROM raw.ad_report_daily WHERE ad_id = '${api.firstAdId()}' AND stat_date = '${api.day(-1)}'`);
    assert.deepEqual(late, { conversions: Number(expected.conversion), impressions: Number(expected.impressions), spend: Number(expected.spend), campaign_id: '1800000000000000001' });
    assert.ok(Number(expected.conversion) >= 4, 'the late conversions are in');
    const [adv] = await warehouse("SELECT name, currency, create_time IS NOT NULL AS created FROM raw.advertisers WHERE advertiser_id = '7300000000000000002'");
    assert.deepEqual(adv, { name: 'Rosetta Shop EU', currency: 'EUR', created: true });
    assert.equal(await n("SELECT count(*) AS n FROM raw.ads WHERE operation_status = 'ENABLE'"), 52);
    const [c] = await warehouse("SELECT campaign_name, budget::DOUBLE AS budget, strftime(modify_time, '%H:%M:%S') AS t FROM raw.campaigns WHERE campaign_id = '1800000000000000001'");
    assert.deepEqual(c, { campaign_name: 'Rosetta Shop US campaign 1', budget: 500, t: '00:00:00' });
    const reports = requests.filter((r) => r.path === '/open_api/v1.3/report/integrated/get/');
    assert.ok(reports.some((r) => r.query.get('page') === '2'), 'reports were paged');
    assert.ok(reports.every((r) => (Date.parse(r.query.get('end_date')) - Date.parse(r.query.get('start_date'))) / 86400000 + 1 <= 30), 'windows of at most 30 days');
    assert.ok(!requests.some((r) => r.query.get('advertiser_id') === '7300000000000000003'), 'advertisers not asked for are not read');
  },
});
