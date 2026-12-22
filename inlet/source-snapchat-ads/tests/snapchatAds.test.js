'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { fakeApi } = require('../../core/tests/support/studio');
const core = require('../../core/main');
const { validateDefinition, loadConfigSource } = require('../../core/lib/declarative');
const hooks = require('../hooks');
const connector = require('../main');
const definition = require('../connector.json');

const config = { client_id: 'c', client_secret: 's', refresh_token: 'r', ad_account_ids: '', swipe_up_attribution_window: '7_DAY', view_attribution_window: 'none' };

test('the connector config has no problems', () => {
  assert.deepEqual(validateDefinition(definition, { hooks }), []);
});

test("day boundaries are midnights of the account's time zone, summer time included", () => {
  assert.equal(hooks.localMidnight('America/Los_Angeles', '2026-01-15'), '2026-01-15T00:00:00.000-08:00');
  assert.equal(hooks.localMidnight('America/Los_Angeles', '2026-07-15'), '2026-07-15T00:00:00.000-07:00');
  assert.equal(hooks.localMidnight('America/Los_Angeles', '2026-03-08'), '2026-03-08T00:00:00.000-08:00', 'the day summer time starts (at 2:00)');
  assert.equal(hooks.localMidnight('Europe/Berlin', '2026-10-25'), '2026-10-25T00:00:00.000+02:00', 'the day summer time ends (at 3:00)');
  assert.equal(hooks.localMidnight('Asia/Kolkata', '2026-05-01'), '2026-05-01T00:00:00.000+05:30');
  assert.equal(hooks.localMidnight('UTC', '2026-05-01'), '2026-05-01T00:00:00.000+00:00');
  assert.equal(hooks.localDay('Pacific/Auckland', Date.parse('2026-06-01T20:00:00Z')), '2026-06-02');
});

test('rows: entities unwrap from their envelopes; stats rows have the day, ids and money in the currency', async () => {
  const source = loadConfigSource(path.join(__dirname, '..', 'connector.json'));
  const streams = await source.streams(config);
  const ads = streams.find((s) => s.name === 'ads');
  const a = ads.toRow({ id: 'ad1', ad_squad_id: 'sq1', creative_id: 'cr1', status: 'ACTIVE', review_status_reasons: ['x'], updated_at: '2026-12-01T10:20:30.774Z', extra: 1 }, { slice: { parent: { id: 'acc1' } } });
  assert.deepEqual([a.id, a.ad_account_id, a.ad_squad_id, a.review_status_reasons, a.updated_at], ['ad1', 'acc1', 'sq1', ['x'], '2026-12-01T10:20:30.774Z']);
  assert.equal('extra' in a, false);
  const creatives = streams.find((s) => s.name === 'creatives');
  assert.equal(creatives.toRow({ id: 'cr1', web_view_properties: { url: 'https://shop.example.com/x' } }, {}).web_view_url, 'https://shop.example.com/x');

  const sent = [];
  const send = async (req) => {
    sent.push(req);
    const second = sent.length % 2 === 0;
    return {
      body: {
        request_status: 'SUCCESS',
        paging: second ? {} : { next_link: 'https://adsapi.snapchat.com/v1/adaccounts/acc1/stats?cursor=abc&limit=200' },
        timeseries_stats: [
          {
            sub_request_status: 'SUCCESS',
            timeseries_stat: {
              id: 'acc1',
              type: 'AD_ACCOUNT',
              breakdown_stats: {
                ad: [
                  {
                    id: second ? 'ad2' : 'ad1',
                    timeseries: [
                      { start_time: '2026-12-01T00:00:00.000-08:00', end_time: '2026-12-02T00:00:00.000-08:00', stats: { impressions: 1200, swipes: 30, spend: 2500000, conversion_purchases: 2, conversion_purchases_value: 69980000 } },
                      { start_time: '2026-12-02T00:00:00.000-08:00', end_time: '2026-12-03T00:00:00.000-08:00', stats: { impressions: 0, swipes: 0, spend: 0 } },
                    ],
                  },
                ],
              },
            },
          },
        ],
      },
    };
  };
  const tz = 'America/Los_Angeles';
  const today = hooks.localDay(tz, Date.now());
  const from = new Date(Date.parse(`${today}T00:00:00Z`) - 40 * 86400000).toISOString().slice(0, 10);
  const rows = [];
  for await (const r of hooks.readAdStats({ config, start: `${from}T00:00:00.000Z`, slice: { parent: { id: 'acc1', timezone: tz } }, send })) rows.push(r);
  assert.equal(sent.length, 4, 'two windows (31 + 9 days), each two pages');
  assert.equal(sent[0].path, '/adaccounts/acc1/stats');
  assert.deepEqual([sent[0].query.granularity, sent[0].query.breakdown, sent[0].query.limit, sent[0].query.omit_empty], ['DAY', 'ad', 200, 'true']);
  assert.deepEqual([sent[0].query.swipe_up_attribution_window, sent[0].query.view_attribution_window], ['7_DAY', 'none']);
  assert.equal(sent[0].query.start_time, hooks.localMidnight(tz, from));
  assert.equal(sent[2].query.end_time, hooks.localMidnight(tz, today), 'up to the start of today in the account time zone');
  assert.deepEqual(sent[1], { url: 'https://adsapi.snapchat.com/v1/adaccounts/acc1/stats?cursor=abc&limit=200' });
  assert.equal(rows.length, 4, 'days without any activity are left out');
  const streamsAds = streams.find((s) => s.name === 'ad_stats_daily');
  const row = streamsAds.toRow(rows[0], {});
  assert.deepEqual([row.ad_id, row.ad_account_id, row.date, row.impressions, row.spend, row.conversion_purchases, row.conversion_purchases_value], ['ad1', 'acc1', '2026-12-01', 1200, 2.5, 2, 69.98]);
  assert.equal(row.start_time, '2026-12-01T08:00:00.000Z');
});

test('a stats error inside an answer is reported, not skipped', async () => {
  const tz = 'UTC';
  const today = hooks.localDay(tz, Date.now());
  const yesterday = new Date(Date.parse(`${today}T00:00:00Z`) - 86400000).toISOString().slice(0, 10);
  const failing = async () => ({ body: { request_status: 'SUCCESS', timeseries_stats: [{ sub_request_status: 'ERROR', sub_request_error_reason: 'Error code: E1002, message: invalid time range' }] } });
  await assert.rejects(async () => {
    for await (const r of hooks.readCampaignStats({ config, start: yesterday, slice: { parent: { id: 'acc1', timezone: tz } }, send: failing })) assert.fail(r);
  }, /could not read the stats of ad account acc1: Error code: E1002/);
});

test('check helpers: the ad accounts of the organizations, and the ones asked for that are missing', () => {
  const body = { organizations: [{ organization: { name: 'A', ad_accounts: [{ id: 'x' }, { id: 'y' }] } }, { organization: { name: 'B' } }] };
  assert.deepEqual(hooks.snapAccountIds(body), ['x', 'y']);
  assert.deepEqual(hooks.missingAccounts(body, ['y', 'z']), ['z']);
  assert.deepEqual(hooks.missingAccounts(body, []), []);
});

test('sign-in: an OAuth refresh token for an access token from accounts.snapchat.com', () => {
  const { auth } = definition.requester;
  assert.deepEqual([auth.type, auth.tokenUrl], ['oauth_refresh', 'https://accounts.snapchat.com/login/oauth2/access_token']);
  for (const k of ['client_secret', 'refresh_token']) assert.equal(definition.spec.properties[k].secret, true);
  assert.deepEqual(definition.spec.required, ['client_id', 'client_secret', 'refresh_token']);
});

test('the connector registers with the core and lists its streams', async () => {
  const coreApi = fakeApi();
  const inlet = core.activate(coreApi);
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', inlet);
  connector.activate(api);
  const catalog = await coreApi.invoke('inlet:discover', 'source-snapchat-ads', config);
  assert.deepEqual(catalog.streams.map((s) => s.name), ['organizations', 'ad_accounts', 'campaigns', 'ad_squads', 'ads', 'creatives', 'campaign_stats_daily', 'ad_stats_daily']);
  assert.deepEqual(catalog.streams.filter((s) => s.sourceDefinedCursor).map((s) => s.name), ['campaign_stats_daily', 'ad_stats_daily']);
  api.dispose();
  coreApi.dispose();
});

test('without core 0.2.0 the connector says what to install', () => {
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', { apiVersion: 1, registerSource() {} });
  assert.throws(() => connector.activate(api), /0\.2\.0 or later/);
});
