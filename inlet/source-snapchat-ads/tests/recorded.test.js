'use strict';
// End to end against recorded Snapchat Marketing API responses
// (tests/recorded/snapchatAdsApi.js): check, a refused refresh token,
// discover, a first sync of two of the three ad accounts (one in Los Angeles
// time, one in Berlin time) into a DuckDB warehouse (with one rate-limit
// answer on the way), then a new campaign and late purchases and an
// incremental sync. Needs INLET_DUCKDB_NODE_API (see
// ../../core/tests/support/studio.js).
//
// Stats are read in whole days of each account's own time zone up to its
// today, so the number of days can differ by one between the two accounts
// for a few hours a day; the expected counts are worked out from the
// accounts' days below (59 and 59, or 59 and 60, on the first sync).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createSnapchatAdsApi } = require('./recorded/snapchatAdsApi');
const connector = require('../main');

const api = createSnapchatAdsApi();
const [us, eu] = api.accountIds();
const start = api.addDays(api.localToday(0), -59);
const config = { client_id: api.clientId, client_secret: api.clientSecret, refresh_token: api.refreshToken, ad_account_ids: ` ${us}, ${eu} `, start_date: start, lookback_days: 28, swipe_up_attribution_window: '28_DAY', view_attribution_window: '1_DAY' };

// Days read per account: from `from` up to (not including) the account's today.
const days = (from, i) => api.daysBetween(from, api.localToday(i));
const d0 = days(start, 0);
const d1 = days(start, 1);
// The saved cursor is the newest day read (the Berlin account's yesterday),
// and the incremental sync starts 28 days before it.
const again = api.addDays(api.addDays(api.localToday(1), -1), -28);
const e0 = days(again, 0);
const e1 = days(again, 1);

runRecordedApiSuite({
  name: 'Snapchat Ads',
  type: 'source-snapchat-ads',
  connector,
  api: { origins: { 'https://adsapi.snapchat.com': api.handler, 'https://accounts.snapchat.com': api.token }, advance: api.advance },
  config,
  badConfig: { ...config, refresh_token: 'recorded-snap-refresh-revoked' },
  badMessage: /The sign-in was refused: Invalid refresh token/,
  streams: ['organizations', 'ad_accounts', 'campaigns', 'ad_squads', 'ads', 'creatives', 'campaign_stats_daily', 'ad_stats_daily'],
  // Campaigns 30 + 8, ad squads 80 + 16, ads 1,050 (two pages of 1,000) + 40,
  // creatives 400 + 20; stats of the 12 + 4 delivering campaigns and 210 + 12
  // delivering ads (the first account's ad windows are two pages of 200).
  first: { organizations: 1, ad_accounts: 2, campaigns: 38, ad_squads: 96, ads: 1090, creatives: 420, campaign_stats_daily: 12 * d0 + 4 * d1, ad_stats_daily: 210 * d0 + 12 * d1 },
  // 28 days of lookback again, and the new campaign's and its two ads'
  // yesterday.
  second: { organizations: 1, ad_accounts: 2, campaigns: 39, ad_squads: 97, ads: 1092, creatives: 421, campaign_stats_daily: 12 * e0 + 4 * e1 + 1, ad_stats_daily: 210 * e0 + 12 * e1 + 2 },
  after: async ({ n, warehouse, requests }) => {
    assert.ok(d0 === 59 && (d1 === 59 || d1 === 60), `days read: ${d0} and ${d1}`);
    assert.equal(await n('SELECT count(*) AS n FROM raw.campaign_stats_daily'), 12 * d0 + 4 * d1 + 1);
    assert.equal(await n('SELECT count(*) AS n FROM raw.ad_stats_daily'), 210 * d0 + 12 * d1 + 2);
    // The late purchases are in, and money is in the account's currency.
    const ad1 = api.account(0).ads[0].id;
    const yesterday = api.addDays(api.localToday(0), -1);
    const expected = api.metricsOf(ad1, yesterday, 4);
    const [late] = await warehouse(`SELECT conversion_purchases::INTEGER AS purchases, conversion_purchases_value::DOUBLE AS value, spend::DOUBLE AS spend, impressions::INTEGER AS impressions, ad_account_id FROM raw.ad_stats_daily WHERE ad_id = '${ad1}' AND date = '${yesterday}'`);
    assert.deepEqual(late, { purchases: expected.conversion_purchases, value: expected.conversion_purchases_value / 1e6, spend: expected.spend / 1e6, impressions: expected.impressions, ad_account_id: us });
    assert.ok(expected.conversion_purchases >= 4, 'the late purchases are in');
    // The day boundaries are the account's own: Los Angeles midnights.
    const [slot] = await warehouse(`SELECT strftime(start_time AT TIME ZONE 'UTC', '%H:%M') AS t FROM raw.campaign_stats_daily WHERE ad_account_id = '${us}' AND date = '${yesterday}' LIMIT 1`);
    assert.ok(['07:00', '08:00'].includes(slot.t), `a Los Angeles midnight in UTC, got ${slot.t}`);
    const [acc] = await warehouse(`SELECT name, currency, timezone, organization_id FROM raw.ad_accounts WHERE id = '${eu}'`);
    assert.deepEqual(acc, { name: 'Rosetta Shop EU', currency: 'EUR', timezone: 'Europe/Berlin', organization_id: api.account(1).organization_id });
    const [c] = await warehouse(`SELECT name, status, ad_account_id, daily_budget_micro::INTEGER AS budget FROM raw.campaigns WHERE id = '${api.account(0).campaigns[0].id}'`);
    assert.deepEqual(c, { name: 'Rosetta Shop US campaign 1', status: 'ACTIVE', ad_account_id: us, budget: 50000000 });
    assert.equal(await n(`SELECT count(*) AS n FROM raw.ads WHERE ad_account_id = '${us}' AND status = 'ACTIVE'`), 210);
    assert.equal(await n("SELECT count(*) AS n FROM raw.creatives WHERE web_view_url LIKE 'https://shop.example.com/p/%'"), 315);
    const stats = requests.filter((r) => /\/stats$/.test(r.path));
    assert.ok(stats.some((r) => r.query.get('cursor')), 'stats were paged');
    assert.ok(requests.some((r) => /\/ads$/.test(r.path) && r.query.get('cursor')), 'ads were paged');
    assert.ok(stats.every((r) => api.daysBetween(r.query.get('start_time').slice(0, 10), r.query.get('end_time').slice(0, 10)) <= 31), 'windows of at most 31 days');
    assert.ok(!requests.some((r) => r.path.includes(api.account(2).id)), 'ad accounts not asked for are not read');
  },
});
