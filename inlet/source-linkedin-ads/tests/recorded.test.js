'use strict';
// End to end against recorded LinkedIn Marketing API responses
// (tests/recorded/linkedinAdsApi.js): check (with a refresh token), a refused
// refresh token, discover, a first sync of two of the three ad accounts into a
// DuckDB warehouse (with one rate limit answer on the way), then a new
// campaign and late conversions and an incremental sync. Needs
// INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createLinkedInAdsApi } = require('./recorded/linkedinAdsApi');
const connector = require('../main');

const api = createLinkedInAdsApi();
const credentials = { auth_type: 'oauth', client_id: api.clientId, client_secret: api.clientSecret, refresh_token: api.refreshToken };
const config = { credentials, account_ids: '508000001, 508000002', start_date: api.day(-59), lookback_days: 30 };

runRecordedApiSuite({
  name: 'LinkedIn Ads',
  type: 'source-linkedin-ads',
  connector,
  api: { origins: { 'https://api.linkedin.com': api.handler, 'https://www.linkedin.com': api.tokenHandler }, advance: api.advance },
  config,
  badConfig: { ...config, credentials: { ...credentials, refresh_token: 'wrong' } },
  badMessage: /The sign-in was refused: The provided authorization grant or refresh token is invalid, expired or revoked/,
  streams: ['ad_accounts', 'campaign_groups', 'campaigns', 'creatives', 'ad_analytics_by_campaign', 'ad_analytics_by_creative'],
  // Two accounts (the canceled one is not asked for); groups 3 + 2, campaigns
  // 12 + 5, creatives 230 (three pages of 100) + 20; analytics for 60 days of
  // the 8 + 3 active campaigns and the 40 + 6 serving creatives.
  first: { ad_accounts: 2, campaign_groups: 5, campaigns: 17, creatives: 250, ad_analytics_by_campaign: 660, ad_analytics_by_creative: 2760 },
  // 31 days again (30 days of lookback and today), and the new campaign and
  // its two creatives today.
  second: { ad_accounts: 2, campaign_groups: 5, campaigns: 18, creatives: 252, ad_analytics_by_campaign: 342, ad_analytics_by_creative: 1428 },
  after: async ({ n, warehouse, requests }) => {
    assert.equal(await n('SELECT count(*) AS n FROM raw.ad_analytics_by_campaign'), 661);
    assert.equal(await n('SELECT count(*) AS n FROM raw.ad_analytics_by_creative'), 2762);
    const yesterday = api.metricsOf(0, 140000001, -1);
    const [late] = await warehouse(`SELECT conversions::INTEGER AS conversions, impressions::INTEGER AS impressions, round(cost_in_local_currency, 5)::DOUBLE AS cost, currency FROM raw.ad_analytics_by_campaign WHERE campaign_id = 140000001 AND date = '${api.day(-1)}'`);
    assert.deepEqual(late, { conversions: yesterday.externalWebsiteConversions, impressions: yesterday.impressions, cost: Number(yesterday.costInLocalCurrency), currency: 'USD' });
    assert.ok(yesterday.externalWebsiteConversions >= 3, 'the late conversions are in');
    assert.equal(await n("SELECT count(*) AS n FROM raw.ad_analytics_by_campaign WHERE currency = 'EUR'"), 3 * 60 + 1);
    assert.equal(await n('SELECT count(DISTINCT account_id) AS n FROM raw.campaigns'), 2);
    assert.equal(await n("SELECT count(*) AS n FROM raw.creatives WHERE intended_status = 'DRAFT' AND review_status IS NULL"), 45);
    const [c] = await warehouse("SELECT name, campaign_group_id::INTEGER AS grp, daily_budget_amount::DOUBLE AS budget, currency, json_extract_string(serving_statuses, '$[0]') AS serving FROM raw.campaigns WHERE id = 140000102");
    assert.deepEqual(c, { name: 'Rosetta EU campaign 2', grp: 610000012, budget: 60, currency: 'EUR', serving: 'RUNNABLE' });
    const pages = requests.filter((r) => r.path === '/rest/adAccounts/508000001/creatives');
    assert.ok(pages.filter((r) => r.query.get('pageToken')).length >= 2, 'creatives were paged with pageToken');
    const windows = requests.filter((r) => r.path === '/rest/adAnalytics');
    assert.ok(windows.every((r) => r.query.get('accounts') === 'List(urn:li:sponsoredAccount:508000001)' || r.query.get('accounts') === 'List(urn:li:sponsoredAccount:508000002)'), 'one account per request');
    assert.ok(!requests.some((r) => /508000003/.test(r.path) || (r.query.get('accounts') || '').includes('508000003')), 'the account not asked for is not read');
  },
});
