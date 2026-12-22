'use strict';
// End to end against recorded Microsoft Advertising responses
// (tests/recorded/microsoftAdsApi.js): the Microsoft identity platform's token
// endpoint, Customer Management, Campaign Management, Reporting and the report
// downloads. Check, a refused developer token, discover, a first sync of two
// of the customer's three accounts into a DuckDB warehouse (with one rate-limit
// answer on the way), then a new campaign and late conversions and an
// incremental sync. Between the syncs the access token is forgotten and the
// refresh token the user pasted no longer works (Microsoft replaced it), so
// the second sync only signs in with the newest refresh token the hook kept.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createMicrosoftAdsApi } = require('./recorded/microsoftAdsApi');
const hooks = require('../hooks');
const connector = require('../main');

hooks.setPollWaits([0.02, 0.02, 0.02, 0.02]);
const api = createMicrosoftAdsApi();
const [us, eu] = api.accountIds();
const config = { client_id: api.clientId, tenant: 'common', refresh_token: api.refreshToken, developer_token: api.developerToken, customer_id: ` ${api.customerId} `, account_ids: `${us}, ${eu}`, start_date: api.addDays(api.today, -59), lookback_days: 30 };

runRecordedApiSuite({
  name: 'Microsoft Advertising',
  type: 'source-microsoft-ads',
  connector,
  api: {
    origins: {
      'https://login.microsoftonline.com': api.token,
      'https://clientcenter.api.bingads.microsoft.com': api.clientcenter,
      'https://campaign.api.bingads.microsoft.com': api.campaign,
      'https://reporting.api.bingads.microsoft.com': api.reporting,
      'https://download.api.bingads.microsoft.com': api.downloads,
    },
    advance: () => {
      api.advance();
      hooks.forgetAccessTokens();
      assert.ok(!api.validRefreshTokens().includes(api.refreshToken), 'the pasted refresh token was replaced');
    },
  },
  config,
  badConfig: { ...config, developer_token: 'recorded-msads-wrong-token' },
  badMessage: /Microsoft Advertising refused the request: Authentication failed\. Either supplied credentials are invalid or the account is inactive \(InvalidCredentials 105\)/,
  streams: ['accounts', 'campaigns', 'ad_groups', 'ads', 'keywords', 'campaign_performance_daily', 'ad_group_performance_daily', 'ad_performance_daily', 'keyword_performance_daily'],
  // Campaigns 10 + 4 (one Performance Max, without ad groups), ad groups 27 +
  // 12, ads 54 + 24, keywords 90 + 45 (Search ad groups only); reports for 60
  // days (windows of 31 and 29, today included) of the 6 + 3 delivering
  // campaigns, their 15 + 9 ad groups, 30 + 18 ads and 60 + 30 keywords.
  first: { accounts: 2, campaigns: 14, ad_groups: 39, ads: 78, keywords: 135, campaign_performance_daily: 540, ad_group_performance_daily: 1440, ad_performance_daily: 2880, keyword_performance_daily: 5400 },
  // 31 days again (30 days of lookback and today), and the new campaign's
  // ad group, two ads and five keywords today.
  second: { accounts: 2, campaigns: 15, ad_groups: 40, ads: 80, keywords: 140, campaign_performance_daily: 280, ad_group_performance_daily: 745, ad_performance_daily: 1490, keyword_performance_daily: 2795 },
  after: async ({ n, warehouse, requests }) => {
    assert.ok(api.callsMade() > 6, 'the rate-limit answer (call 6) was waited out');
    assert.equal(await n('SELECT count(*) AS n FROM raw.keyword_performance_daily'), 5405);
    assert.equal(await n('SELECT count(*) AS n FROM raw.campaign_performance_daily'), 541);
    // The late conversions are in.
    const k = api.account(0).campaigns[0].groups[0].keywords[0];
    const yesterday = api.addDays(api.today, -1);
    const m = api.metricsOf(k.Id, yesterday, 3);
    const [late] = await warehouse(`SELECT conversions::DOUBLE AS conversions, clicks::INTEGER AS clicks, spend::DOUBLE AS spend, ctr::DOUBLE AS ctr, keyword, account_id, currency_code FROM raw.keyword_performance_daily WHERE keyword_id = '${k.Id}' AND date = '${yesterday}'`);
    assert.deepEqual(late, { conversions: Number(m.ConversionsQualified), clicks: Number(m.Clicks), spend: Number(m.Spend), ctr: Number(m.Ctr.replace('%', '')), keyword: k.Text, account_id: us, currency_code: 'USD' });
    assert.ok(Number(m.ConversionsQualified) >= 3, 'the late conversions are in');
    const [acc] = await warehouse(`SELECT name, number, currency_code, time_zone, strftime(last_modified_time, '%H:%M:%S') AS t FROM raw.accounts WHERE id = '${eu}'`);
    assert.deepEqual(acc, { name: 'Rosetta Shop EU', number: 'F1100002', currency_code: 'EUR', time_zone: 'AmsterdamBerlinBernRomeStockholmVienna', t: '10:15:30' });
    assert.equal(await n("SELECT count(*) AS n FROM raw.campaigns WHERE campaign_type = 'PerformanceMax'"), 1);
    assert.equal(await n("SELECT count(*) AS n FROM raw.ads WHERE type = 'ResponsiveSearch' AND json_array_length(headlines) = 3"), 56);
    const [c] = await warehouse(`SELECT name, daily_budget::DOUBLE AS budget, bidding_scheme_type, end_date::VARCHAR AS end_date, account_id FROM raw.campaigns WHERE id = '${api.account(0).campaigns[1].Id}'`);
    assert.deepEqual(c, { name: 'Rosetta Shop US Search campaign 2', budget: 45, bidding_scheme_type: 'EnhancedCpc', end_date: api.addDays(api.today, 90), account_id: us });
    const [g] = await warehouse(`SELECT cpc_bid::DOUBLE AS bid, ad_group_type, campaign_id FROM raw.ad_groups WHERE id = '${api.account(0).campaigns[0].groups[1].Id}'`);
    assert.deepEqual(g, { bid: 0.75, ad_group_type: 'SearchStandard', campaign_id: api.account(0).campaigns[0].Id });
    const submits = requests.filter((r) => r.path === '/Reporting/v13/GenerateReport/Submit');
    assert.equal(submits.length, 2 * 4 * 2 + 4 * 2, 'two windows per report and account, then one');
    assert.ok(submits.every((r) => r.body.ReportRequest.FormatVersion === '2.0' && r.body.ReportRequest.Columns.includes('ConversionsQualified')));
    assert.ok(requests.filter((r) => r.path === '/Reporting/v13/GenerateReport/Poll').length > submits.length, 'reports were polled until done');
    const types = requests.filter((r) => r.path === '/CampaignManagement/v13/Campaigns/QueryByAccountId').map((r) => r.body.CampaignType);
    assert.deepEqual([...new Set(types)], hooks.CAMPAIGN_TYPES, 'one call per campaign type');
    assert.ok(!requests.some((r) => r.headers.customeraccountid === api.account(2).Id || (r.body && r.body.AccountId === api.account(2).Id)), 'accounts not asked for are not read');
    assert.ok(requests.filter((r) => r.headers.customeraccountid).every((r) => r.headers.developertoken === api.developerToken && r.headers.customerid === api.customerId));
  },
});
