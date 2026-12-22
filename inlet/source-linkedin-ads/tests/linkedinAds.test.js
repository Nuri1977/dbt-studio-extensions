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

const tokenConfig = { credentials: { auth_type: 'access_token', access_token: 't' } };
const day = (n) => new Date(Math.floor(Date.now() / 86400000) * 86400000 + n * 86400000).toISOString().slice(0, 10);

test('the connector config has no problems', () => {
  assert.deepEqual(validateDefinition(definition, { hooks }), []);
});

test('hooks: Rest.li dates and the days of analytics answers', () => {
  assert.equal(hooks.restliDate('2025-01-05'), '(year:2025,month:1,day:5)');
  assert.equal(hooks.restliDate('2025-12-31T00:00:00.000Z'), '(year:2025,month:12,day:31)');
  assert.equal(hooks.restliDate(null), null);
  assert.equal(hooks.ymd({ year: 2025, month: 3, day: 9 }), '2025-03-09');
});

test('rows: analytics take the day, the campaign from pivotValues and costs as numbers; creatives their ID from the URN', async () => {
  const source = loadConfigSource(path.join(__dirname, '..', 'connector.json'));
  const streams = await source.streams(tokenConfig);
  const byCampaign = streams.find((s) => s.name === 'ad_analytics_by_campaign');
  const row = byCampaign.toRow({ pivotValues: ['urn:li:sponsoredCampaign:140000001'], dateRange: { start: { year: 2025, month: 5, day: 29 }, end: { year: 2025, month: 5, day: 29 } }, impressions: 165, costInLocalCurrency: '19.91833', externalWebsiteConversions: 2 }, { slice: { parent: { id: 508000001, currency: 'USD' } } });
  assert.deepEqual([row.campaign_id, row.date, row.account_id, row.impressions, row.cost_in_local_currency, row.conversions, row.currency], [140000001, '2025-05-29', 508000001, 165, 19.91833, 2, 'USD']);
  const creatives = streams.find((s) => s.name === 'creatives');
  const c = creatives.toRow({ id: 'urn:li:sponsoredCreative:119962155', account: 'urn:li:sponsoredAccount:520866471', campaign: 'urn:li:sponsoredCampaign:360035215', intendedStatus: 'DRAFT', review: null, createdAt: 1624249280000 }, {});
  assert.deepEqual([c.id, c.urn, c.account_id, c.campaign_id, c.review_status, c.created_at], [119962155, 'urn:li:sponsoredCreative:119962155', 520866471, 360035215, null, '2021-06-21T04:21:20.000Z']);
});

test('sign-in: a refresh token at LinkedIn\'s token endpoint, or an access token; versioned REST headers', () => {
  const auth = definition.requester.auth;
  assert.equal(auth.type, 'switch');
  assert.deepEqual([auth.cases.oauth.type, auth.cases.oauth.tokenUrl], ['oauth_refresh', 'https://www.linkedin.com/oauth/v2/accessToken']);
  assert.equal(auth.cases.access_token.type, 'bearer');
  const [oauth, token] = definition.spec.properties.credentials.oneOf;
  assert.equal(oauth.properties.client_secret.secret, true);
  assert.equal(oauth.properties.refresh_token.secret, true);
  assert.equal(token.properties.access_token.secret, true);
  assert.equal(definition.requester.headers['X-Restli-Protocol-Version'], '2.0.0');
  assert.match(definition.requester.headers['LinkedIn-Version'], /api_version/);
});

test('requests: Rest.li syntax goes out as LinkedIn writes it, in windows of 14 days, with the version header', async (t) => {
  const sent = [];
  const realFetch = global.fetch;
  global.fetch = async (url, options) => {
    sent.push({ url: String(url), headers: options.headers });
    return new Response(JSON.stringify({ paging: { count: 10, links: [], start: 0 }, elements: [] }), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  t.after(() => { global.fetch = realFetch; });
  const source = loadConfigSource(path.join(__dirname, '..', 'connector.json'));
  const stream = (await source.streams({ ...tokenConfig, start_date: day(-20) })).find((s) => s.name === 'ad_analytics_by_creative');
  for await (const row of stream.readRecords({ syncMode: 'full_refresh', streamSlice: { parent: { id: 508000001 } }, streamState: null })) assert.fail(`no rows expected, got ${JSON.stringify(row)}`);
  assert.equal(sent.length, 2);
  const parts = (n) => { const d = new Date(`${day(n)}T00:00:00Z`); return `(year:${d.getUTCFullYear()},month:${d.getUTCMonth() + 1},day:${d.getUTCDate()})`; };
  assert.ok(sent[0].url.includes(`dateRange=(start:${parts(-20)},end:${parts(-7)})`), sent[0].url);
  assert.ok(sent[1].url.includes(`dateRange=(start:${parts(-6)},end:${parts(0)})`), sent[1].url);
  for (const s of sent) {
    assert.ok(s.url.startsWith('https://api.linkedin.com/rest/adAnalytics?q=analytics&pivot=CREATIVE&timeGranularity=DAILY&'), s.url);
    assert.ok(s.url.includes('&accounts=List(urn%3Ali%3AsponsoredAccount%3A508000001)&'), s.url);
    assert.ok(!/%28|%29|%2C/i.test(s.url), `parentheses and commas are not encoded: ${s.url}`);
    assert.equal(s.url.split('&fields=')[1].split(',').length, 20);
    assert.equal(s.headers['LinkedIn-Version'], '202611');
    assert.equal(s.headers.authorization, 'Bearer t');
  }
});

test('the connector registers with the core and lists its streams', async () => {
  const coreApi = fakeApi();
  const inlet = core.activate(coreApi);
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', inlet);
  connector.activate(api);
  const catalog = await coreApi.invoke('inlet:discover', 'source-linkedin-ads', tokenConfig);
  assert.deepEqual(catalog.streams.map((s) => s.name), ['ad_accounts', 'campaign_groups', 'campaigns', 'creatives', 'ad_analytics_by_campaign', 'ad_analytics_by_creative']);
  assert.deepEqual(catalog.streams.filter((s) => s.sourceDefinedCursor).map((s) => s.name), ['ad_analytics_by_campaign', 'ad_analytics_by_creative']);
  api.dispose();
  coreApi.dispose();
});

test('without core 0.2.0 the connector says what to install', () => {
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', { apiVersion: 1, registerSource() {} });
  assert.throws(() => connector.activate(api), /0\.2\.0 or later/);
});
