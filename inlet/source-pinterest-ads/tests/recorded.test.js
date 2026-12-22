'use strict';
// End to end against recorded Pinterest API v5 responses
// (tests/recorded/pinterestAdsApi.js): check (with a refresh token, which
// Pinterest replaces), a refused refresh token, discover, a first sync of two
// of the three ad accounts into a DuckDB warehouse (with one rate limit answer
// on the way), then a new ad and late conversions and an incremental sync
// that signs in with the newest refresh token. Needs INLET_DUCKDB_NODE_API
// (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createPinterestAdsApi } = require('./recorded/pinterestAdsApi');
const hooks = require('../hooks');
const connector = require('../main');

const api = createPinterestAdsApi();
const [first, second] = api.accountIds();
const credentials = { auth_type: 'oauth', client_id: api.clientId, client_secret: api.clientSecret, refresh_token: api.refreshToken };
const config = { credentials, account_ids: `${first}, ${second}`, start_date: api.day(-59), lookback_days: 30 };

runRecordedApiSuite({
  name: 'Pinterest Ads',
  type: 'source-pinterest-ads',
  connector,
  api: {
    origins: { 'https://api.pinterest.com': api.handler },
    advance: () => {
      api.advance();
      hooks.forgetAccessTokens(); // the next sync signs in again
    },
  },
  config,
  badConfig: { ...config, credentials: { ...credentials, refresh_token: 'pinr.wrong' } },
  badMessage: /Pinterest refused the sign-in: The refresh token is invalid, expired or was already used/,
  streams: ['ad_accounts', 'campaigns', 'ad_groups', 'ads', 'ad_account_analytics_daily', 'campaign_analytics_daily', 'ad_group_analytics_daily', 'ad_analytics_daily'],
  // Two accounts (the shared one is not asked for); campaigns 6 + 2, ad groups
  // 12 + 2, ads 270 (two pages of 250; 220 of them in the archived campaign) +
  // 6; analytics for 60 days: the account rows every day, the active
  // campaigns, ad groups and ads every day, the paused ones up to 20 days ago,
  // the archived ones none (they stopped 70 days ago), drafts never asked for.
  // The first account's ad analytics go out as 250 + 10 IDs.
  first: { ad_accounts: 2, campaigns: 8, ad_groups: 14, ads: 276, ad_account_analytics_daily: 120, campaign_analytics_daily: 320, ad_group_analytics_daily: 540, ad_analytics_daily: 2500 },
  // 31 days again (30 days of lookback and today), paused ones 11 of them, and
  // the new ad today.
  second: { ad_accounts: 2, campaigns: 8, ad_groups: 14, ads: 277, ad_account_analytics_daily: 62, campaign_analytics_daily: 146, ad_group_analytics_daily: 250, ad_analytics_daily: 1167 },
  after: async ({ n, warehouse, requests }) => {
    assert.equal(await n('SELECT count(*) AS n FROM raw.ad_analytics_daily'), 2501);
    assert.equal(await n('SELECT count(*) AS n FROM raw.campaign_analytics_daily'), 320);
    const cols = 'SPEND_IN_MICRO_DOLLAR,TOTAL_CONVERSIONS,TOTAL_IMPRESSION'.split(',');
    const yesterday = api.metricsOf(api.firstCampaignId(), -1, cols);
    const [late] = await warehouse(`SELECT conversions::INTEGER AS conversions, impressions::INTEGER AS impressions, round(spend, 6)::DOUBLE AS spend, currency FROM raw.campaign_analytics_daily WHERE campaign_id = '${api.firstCampaignId()}' AND date = '${api.day(-1)}'`);
    assert.deepEqual(late, { conversions: yesterday.TOTAL_CONVERSIONS, impressions: yesterday.TOTAL_IMPRESSION, spend: yesterday.SPEND_IN_MICRO_DOLLAR / 1e6, currency: 'USD' });
    assert.ok(yesterday.TOTAL_CONVERSIONS >= 3, 'the late conversions are in');
    assert.equal(await n("SELECT count(*) AS n FROM raw.campaign_analytics_daily WHERE currency = 'EUR'"), 100);
    assert.equal(await n('SELECT count(*) AS n FROM raw.ad_analytics_daily WHERE campaign_id IS NULL OR ad_group_id IS NULL'), 0);
    assert.equal(await n('SELECT count(*) AS n FROM raw.ad_analytics_daily WHERE video_3s_views IS NOT NULL'), await n("SELECT count(*) AS n FROM raw.ad_analytics_daily d JOIN raw.ads a ON a.id = d.ad_id WHERE a.creative_type = 'VIDEO'"));
    assert.ok(await n('SELECT count(*) AS n FROM raw.ad_analytics_daily WHERE video_3s_views IS NULL') > 0, 'video metrics only for video ads');
    const [c] = await warehouse(`SELECT name, status, summary_status, daily_spend_cap::DOUBLE AS cap, created_time IS NOT NULL AS has_time FROM raw.campaigns WHERE id = '${api.firstCampaignId()}'`);
    assert.deepEqual(c, { name: 'Rosetta Demo Shop campaign 1', status: 'ACTIVE', summary_status: 'RUNNING', cap: 25, has_time: true });
    assert.equal(await n("SELECT count(*) AS n FROM raw.ads WHERE status = 'ARCHIVED'"), 220);
    // Pinterest replaced the refresh token on each refresh; the pasted one is spent.
    assert.ok(!api.validRefreshTokens().includes(api.refreshToken), 'the pasted refresh token was replaced');
    assert.equal(api.issued(), 2, 'one refresh per sign-in: check, then the second sync with the kept token');
    const adPages = requests.filter((r) => r.path === `/v5/ad_accounts/${first}/ads`);
    assert.ok(adPages.some((r) => r.query.get('bookmark')), 'ads were paged with bookmark');
    const adAnalytics = requests.filter((r) => r.path === `/v5/ad_accounts/${first}/ads/analytics`);
    assert.deepEqual(adAnalytics.slice(0, 2).map((r) => r.query.getAll('ad_ids').length), [250, 10]);
    const all = requests.filter((r) => /\/analytics$/.test(r.path));
    assert.ok(all.every((r) => r.query.get('start_date') >= api.day(-89) && r.query.get('end_date') === api.today), 'within 90 days, up to today');
    assert.ok(all.every((r) => r.query.get('granularity') === 'DAY' && r.query.get('click_window_days') === '30' && r.query.get('conversion_report_time') === 'TIME_OF_AD_ACTION'));
    assert.ok(!requests.some((r) => r.path.includes(api.accountIds()[2])), 'the account not asked for is not read');
  },
});
