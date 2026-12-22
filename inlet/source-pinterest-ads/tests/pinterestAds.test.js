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

const tokenConfig = { credentials: { auth_type: 'access_token', access_token: 'pina.recorded-token' } };
const day = (n) => new Date(Math.floor(Date.now() / 86400000) * 86400000 + n * 86400000).toISOString().slice(0, 10);
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

test('the connector config has no problems', () => {
  assert.deepEqual(validateDefinition(definition, { hooks }), []);
});

test('hooks: micro-units as amounts, and the ad accounts not found', () => {
  assert.equal(hooks.micros(12345678), 12.345678);
  assert.equal(hooks.micros('2500000'), 2.5);
  assert.equal(hooks.micros(null), null);
  assert.equal(hooks.micros(''), null);
  assert.equal(hooks.missingAccounts([{ id: '1' }, { id: '2' }], ['1', '3']), '3');
  assert.equal(hooks.missingAccounts([{ id: '1' }], []), null);
});

test('rows: analytics take the day, the ID and the amounts from upper-case columns; campaigns their caps from micro-units', async () => {
  const source = loadConfigSource(path.join(__dirname, '..', 'connector.json'));
  const streams = await source.streams(tokenConfig);
  const ads = streams.find((s) => s.name === 'ad_analytics_daily');
  const row = ads.toRow({ AD_ID: '687627000000010001', DATE: '2026-11-30', ad_group_id: '6270000000010', campaign_id: '626000000001', SPEND_IN_MICRO_DOLLAR: 19910000, TOTAL_IMPRESSION: 1210, CTR: 0.0123, CPC_IN_MICRO_DOLLAR: 610000.5, TOTAL_CONVERSIONS: 2 }, { slice: { parent: { id: '549755885175', currency: 'USD' } } });
  assert.deepEqual([row.ad_id, row.date, row.ad_account_id, row.currency, row.spend, row.impressions, row.ctr, row.cpc, row.conversions, row.video_3s_views], ['687627000000010001', '2026-11-30', '549755885175', 'USD', 19.91, 1210, 0.0123, 0.610001, 2, null]);
  const campaigns = streams.find((s) => s.name === 'campaigns');
  const c = campaigns.toRow({ id: '626000000001', ad_account_id: '549755885175', status: 'ACTIVE', daily_spend_cap: 25000000, lifetime_spend_cap: null, created_time: 1700000000, summary_status: 'RUNNING' }, {});
  assert.deepEqual([c.id, c.daily_spend_cap, c.lifetime_spend_cap, c.created_time, c.summary_status], ['626000000001', 25, null, '2023-11-14T22:13:20.000Z', 'RUNNING']);
});

test('sign-in: a refresh token through the hook (Pinterest replaces it), or an access token', () => {
  const auth = definition.requester.auth;
  assert.equal(auth.type, 'switch');
  assert.deepEqual(auth.cases.oauth, { type: 'hook', name: 'pinterestAuth' });
  assert.equal(auth.cases.access_token.type, 'bearer');
  const [oauth, token] = definition.spec.properties.credentials.oneOf;
  assert.equal(oauth.properties.client_secret.secret, true);
  assert.equal(oauth.properties.refresh_token.secret, true);
  assert.equal(token.properties.access_token.secret, true);
});

test('sign-in hook: Basic auth at the token endpoint, the new refresh token kept and used next time', async () => {
  const sent = [];
  const kept = new Map();
  hooks.useKeystore({ getCredential: async (k) => kept.get(k), setCredential: async (k, v) => kept.set(k, v) });
  let n = 0;
  const http = {
    request: async (options) => {
      sent.push(options);
      n += 1;
      return { status: 200, body: { access_token: `pina-${n}`, refresh_token: `pinr-${n}`, expires_in: 2592000, refresh_token_expires_in: 5184000 } };
    },
  };
  const config = { credentials: { auth_type: 'oauth', client_id: 'app', client_secret: 'recorded-pinterest-secret', refresh_token: 'pinr-0' } };
  try {
    const a = await hooks.pinterestAuth({ config }, { http });
    assert.equal(a.headers.authorization, 'Bearer pina-1');
    assert.equal(sent[0].url, 'https://api.pinterest.com/v5/oauth/token');
    assert.equal(sent[0].headers.authorization, `Basic ${Buffer.from('app:recorded-pinterest-secret').toString('base64')}`);
    assert.deepEqual(sent[0].form, { grant_type: 'refresh_token', refresh_token: 'pinr-0' });
    assert.deepEqual([...kept.values()], ['pinr-1'], 'the new refresh token went to the keystore');
    await hooks.pinterestAuth({ config }, { http });
    assert.equal(sent.length, 1, 'the access token is reused');
    hooks.forgetAccessTokens();
    await hooks.pinterestAuth({ config }, { http });
    assert.equal(sent[1].form.refresh_token, 'pinr-1', 'the kept refresh token is used');
    assert.deepEqual([...kept.values()], ['pinr-2']);
  } finally {
    hooks.useKeystore(null);
    hooks.forgetAccessTokens();
  }
});

test('requests: analytics within 90 days, 250 IDs at a time as repeated parameters, columns as one list', async (t) => {
  const sent = [];
  const realFetch = global.fetch;
  const campaigns = Array.from({ length: 260 }, (_, i) => ({ id: String(626000000001 + i), status: 'ACTIVE' }));
  global.fetch = async (url) => {
    const u = new URL(String(url));
    sent.push(u);
    if (u.pathname.endsWith('/campaigns')) {
      const offset = Number(u.searchParams.get('bookmark') || 0);
      return json({ items: campaigns.slice(offset, offset + 250), bookmark: offset + 250 < campaigns.length ? String(offset + 250) : null });
    }
    return json([]);
  };
  t.after(() => { global.fetch = realFetch; });
  const source = loadConfigSource(path.join(__dirname, '..', 'connector.json'));
  const stream = (await source.streams({ ...tokenConfig, start_date: day(-200) })).find((s) => s.name === 'campaign_analytics_daily');
  for await (const row of stream.readRecords({ syncMode: 'full_refresh', streamSlice: { parent: { id: '549755885175', currency: 'USD' } }, streamState: null })) assert.fail(`no rows expected, got ${JSON.stringify(row)}`);
  const lists = sent.filter((u) => u.pathname === '/v5/ad_accounts/549755885175/campaigns');
  assert.equal(lists.length, 2);
  assert.deepEqual(lists[0].searchParams.getAll('entity_statuses'), ['ACTIVE', 'PAUSED', 'ARCHIVED']);
  const reports = sent.filter((u) => u.pathname === '/v5/ad_accounts/549755885175/campaigns/analytics');
  assert.deepEqual(reports.map((u) => u.searchParams.getAll('campaign_ids').length), [250, 10]);
  for (const u of reports) {
    assert.equal(u.searchParams.get('start_date'), day(-89), 'an earlier start date is brought within 90 days');
    assert.equal(u.searchParams.get('end_date'), day(0));
    assert.equal(u.searchParams.get('granularity'), 'DAY');
    assert.equal(u.searchParams.getAll('columns').length, 1);
    assert.equal(u.searchParams.get('columns').split(',').length, 27);
    assert.deepEqual(['click_window_days', 'engagement_window_days', 'view_window_days', 'conversion_report_time'].map((k) => u.searchParams.get(k)), ['30', '30', '1', 'TIME_OF_AD_ACTION']);
  }
});

test('the connector registers with the core and lists its streams', async () => {
  const coreApi = fakeApi();
  const inlet = core.activate(coreApi);
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', inlet);
  connector.activate(api);
  const catalog = await coreApi.invoke('inlet:discover', 'source-pinterest-ads', tokenConfig);
  assert.deepEqual(catalog.streams.map((s) => s.name), ['ad_accounts', 'campaigns', 'ad_groups', 'ads', 'ad_account_analytics_daily', 'campaign_analytics_daily', 'ad_group_analytics_daily', 'ad_analytics_daily']);
  assert.deepEqual(catalog.streams.filter((s) => s.sourceDefinedCursor).map((s) => s.name), ['ad_account_analytics_daily', 'campaign_analytics_daily', 'ad_group_analytics_daily', 'ad_analytics_daily']);
  api.dispose();
  coreApi.dispose();
});

test('without core 0.2.0 the connector says what to install', () => {
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', { apiVersion: 1, registerSource() {} });
  assert.throws(() => connector.activate(api), /0\.2\.0 or later/);
});
