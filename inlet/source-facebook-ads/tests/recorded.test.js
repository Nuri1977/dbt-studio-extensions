'use strict';
// End to end against recorded Meta Marketing API responses
// (tests/recorded/facebookAdsApi.js): check, discover, a first sync of the
// last 14 days into a DuckDB warehouse, then a campaign renamed, a new
// campaign and late purchases, and an incremental sync. Needs
// INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createFacebookAdsApi, TOKEN } = require('./recorded/facebookAdsApi');
const connector = require('../main');

const DAY = 86400000;
const iso = (t) => new Date(t).toISOString().slice(0, 10);
const today = iso(Date.now());
const start = iso(Date.now() - 13 * DAY);
const again = iso(Date.now() - 3 * DAY);
const api = createFacebookAdsApi();
const config = {
  access_token: TOKEN,
  account_ids: ['101', 'act_202'],
  start_date: start,
  lookback_days: 3,
  window_days: 14,
  custom_insights: [{ name: 'adsets_insights_by_platform', level: 'adset', fields: ['impressions', 'clicks', 'spend', 'actions'], breakdowns: ['publisher_platform'] }],
};
const insights = (from) => ({
  ads_insights: api.count('ad', from, today),
  campaigns_insights: api.count('campaign', from, today),
  ads_insights_by_country: api.count('ad', from, today, ['country']),
  ads_insights_by_age_gender: api.count('ad', from, today, ['age', 'gender']),
  adsets_insights_by_platform: api.count('adset', from, today, ['publisher_platform']),
});
const first = { ad_accounts: 2, campaigns: 6, ad_sets: 12, ads: 24, ad_creatives: 24, ...insights(start) };
api.advance();
// Entities changed at the saved updated_time are read again (campaign 3 of each account and its children), plus what changed.
const second = { ad_accounts: 2, campaigns: 4, ad_sets: 6, ads: 12, ad_creatives: 28, ...insights(again) };
api.reset();

runRecordedApiSuite({
  name: 'Facebook Ads',
  type: 'source-facebook-ads',
  connector,
  api: { origins: { 'https://graph.facebook.com': api.handler }, advance: api.advance },
  config,
  badConfig: { ...config, access_token: 'EAAexpired' },
  badMessage: /Meta refused the access token: Error validating access token: Session has expired.*code 190/,
  streams: ['ad_accounts', 'campaigns', 'ad_sets', 'ads', 'ad_creatives', 'ads_insights', 'campaigns_insights', 'ads_insights_by_country', 'ads_insights_by_age_gender', 'adsets_insights_by_platform'],
  first,
  second,
  after: async ({ warehouse, n, requests }) => {
    assert.equal(await n('SELECT count(*) AS n FROM raw.campaigns'), 7);
    const [c] = await warehouse("SELECT name, typeof(updated_time) AS t, CAST(daily_budget AS INTEGER) AS daily_budget FROM raw.campaigns WHERE id = '10101'");
    assert.deepEqual(c, { name: 'Campaign 1 (winter)', t: 'TIMESTAMP WITH TIME ZONE', daily_budget: 5000 });
    assert.equal(await n('SELECT count(*) AS n FROM raw.ads_insights'), first.ads_insights + 4, 'four new ad-days; the days read again are kept once');
    const yesterday = iso(Date.now() - DAY);
    const [p] = await warehouse(`SELECT (SELECT json_extract_string(x, '$.value') FROM (SELECT unnest(from_json(actions, '["json"]')) AS x) WHERE json_extract_string(x, '$.action_type') = 'purchase') AS purchases, typeof(spend) AS s, typeof(date_start) AS d FROM raw.ads_insights WHERE ad_id = '101010101' AND date_start = DATE '${yesterday}'`);
    assert.ok(Number(p.purchases) >= 3, 'late purchases replaced the row');
    assert.equal(p.s, 'DOUBLE');
    assert.equal(p.d, 'DATE');
    assert.equal(await n("SELECT count(DISTINCT gender) AS n FROM raw.ads_insights_by_age_gender"), 2);
    const ins = requests.filter((r) => /\/insights$/.test(r.path));
    assert.ok(ins.some((r) => r.query.get('time_range') === JSON.stringify({ since: again, until: today })), 'incremental insights start 3 days back');
    assert.ok(requests.some((r) => r.query.get('after')), 'paging.next was followed');
    assert.ok(requests.every((r) => !r.query.get('access_token') || r.query.get('access_token') === TOKEN));
  },
});
