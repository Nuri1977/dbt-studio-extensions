'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { fakeApi } = require('../../core/tests/support/studio');
const { startApi, redirect } = require('../../core/tests/support/apiServer');
const core = require('../../core/main');
const { validateDefinition, loadConfigSource } = require('../../core/lib/declarative');
const hooks = require('../hooks');
const connector = require('../main');
const definition = require('../connector.json');
const { createSearchConsoleApi } = require('./recorded/searchConsoleApi');

const api = createSearchConsoleApi();
const oauthConfig = { credentials: { auth_type: 'oauth', client_id: api.client.id, client_secret: api.client.secret, refresh_token: api.client.refresh } };
const day = (n) => new Date(Math.floor(Date.now() / 86400000) * 86400000 + n * 86400000).toISOString().slice(0, 10);
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

test('the connector config has no problems', () => {
  assert.deepEqual(validateDefinition(definition, { hooks }), []);
});

test('hooks: verified properties and the configured ones the account cannot read', () => {
  const entries = [{ siteUrl: 'https://a.example/', permissionLevel: 'siteOwner' }, { siteUrl: 'sc-domain:b.example', permissionLevel: 'siteRestrictedUser' }, { siteUrl: 'https://c.example/', permissionLevel: 'siteUnverifiedUser' }];
  assert.deepEqual(hooks.verifiedSites(entries), ['https://a.example/', 'sc-domain:b.example']);
  assert.equal(hooks.missingSites(entries, ['sc-domain:b.example', 'https://c.example/']), 'https://c.example/');
  assert.equal(hooks.missingSites(entries, []), null);
});

test('rows: a report record keeps its dimensions and metrics; sitemaps their counts as numbers', async () => {
  const source = loadConfigSource(path.join(__dirname, '..', 'connector.json'));
  const streams = await source.streams(oauthConfig);
  const byPageQuery = streams.find((s) => s.name === 'search_analytics_by_page_query');
  const row = byPageQuery.toRow({ site_url: 'sc-domain:b.example', search_type: 'discover', date: '2026-12-01', page: 'https://b.example/p/1', query: 'rosetta inlet', clicks: 12, impressions: 340, ctr: 0.0352941, position: null }, {});
  assert.deepEqual(row, { site_url: 'sc-domain:b.example', search_type: 'discover', date: '2026-12-01', page: 'https://b.example/p/1', query: 'rosetta inlet', clicks: 12, impressions: 340, ctr: 0.0352941, position: null });
  const sitemaps = streams.find((s) => s.name === 'sitemaps');
  const sm = sitemaps.toRow({ path: 'https://b.example/sitemap.xml', isPending: false, isSitemapsIndex: true, lastSubmitted: '2026-11-01T10:00:00.000Z', warnings: '3', errors: '0', contents: [{ type: 'web', submitted: '12' }] }, { slice: { parent: { site_url: 'sc-domain:b.example' } } });
  assert.deepEqual([sm.site_url, sm.is_sitemaps_index, sm.warnings, sm.errors, sm.last_submitted], ['sc-domain:b.example', true, 3, 0, '2026-11-01T10:00:00.000Z']);
});

test('sign-in: a service account key or an OAuth refresh token at Google, with the read-only scope', () => {
  const auth = definition.requester.auth;
  assert.equal(auth.type, 'switch');
  assert.equal(auth.cases.service_account.type, 'google_service_account');
  assert.deepEqual(auth.cases.service_account.scopes, ['https://www.googleapis.com/auth/webmasters.readonly']);
  assert.deepEqual([auth.cases.oauth.type, auth.cases.oauth.tokenUrl], ['oauth_refresh', 'https://oauth2.googleapis.com/token']);
  const [sa, oauth] = definition.spec.properties.credentials.oneOf;
  assert.equal(sa.properties.service_account_key.secret, true);
  assert.equal(oauth.properties.client_secret.secret, true);
  assert.equal(oauth.properties.refresh_token.secret, true);
});

test('check with an OAuth refresh token, and a refused one', async (t) => {
  const server = await startApi(api.handler);
  const tokens = await startApi(api.tokenHandler);
  redirect({ 'https://www.googleapis.com': server, 'https://oauth2.googleapis.com': tokens });
  t.after(async () => {
    await server.close();
    await tokens.close();
    delete process.env.INLET_HTTP_REDIRECT;
  });
  const source = loadConfigSource(path.join(__dirname, '..', 'connector.json'));
  const [ok, message] = await source.checkConnection(oauthConfig);
  assert.equal(ok, true, message);
  assert.match(message, /sc-domain:rosetta-demo\.example/);
  const [bad, why] = await source.checkConnection({ credentials: { ...oauthConfig.credentials, refresh_token: 'wrong' } });
  assert.equal(bad, false);
  assert.match(why, /Token has been expired or revoked/);
  const [missing, which] = await source.checkConnection({ ...oauthConfig, site_urls: 'https://old.rosetta-demo.example/, sc-domain:rosetta-demo.example' });
  assert.equal(missing, false);
  assert.match(which, /cannot read these properties: https:\/\/old\.rosetta-demo\.example\//);
  assert.equal(tokens.requests[0].body.grant_type, 'refresh_token');
});

test('requests: query reports one day at a time for each search type, the property encoded, startRow paging', async (t) => {
  const sent = [];
  const realFetch = global.fetch;
  global.fetch = async (url, options) => {
    if (String(url).startsWith('https://oauth2.googleapis.com')) return json({ access_token: 'recorded-gsc-access', expires_in: 3599 });
    const body = JSON.parse(options.body);
    sent.push({ url: String(url), body });
    // A full first page on the first day of web search, so a second is asked for.
    const full = body.type === 'web' && body.startDate === day(-2) && body.startRow === 0;
    return json(full ? { rows: Array.from({ length: 25000 }, (_, i) => ({ keys: [day(-2), `q${i}`], clicks: 1, impressions: 2, ctr: 0.5, position: 3 })) } : {});
  };
  t.after(() => { global.fetch = realFetch; });
  const source = loadConfigSource(path.join(__dirname, '..', 'connector.json'));
  const stream = (await source.streams({ ...oauthConfig, search_types: ['web', 'discover'], start_date: day(-2) })).find((s) => s.name === 'search_analytics_by_query');
  let rows = 0;
  for await (const row of stream.readRecords({ syncMode: 'full_refresh', streamSlice: { parent: { site_url: 'https://www.rosetta-demo.example/' } }, streamState: null })) {
    rows += 1;
    if (rows === 1) assert.deepEqual([row.site_url, row.search_type, row.date, row.query], ['https://www.rosetta-demo.example/', 'web', day(-2), 'q0']);
  }
  assert.equal(rows, 25000);
  assert.ok(sent.every((s) => s.url === 'https://www.googleapis.com/webmasters/v3/sites/https%3A%2F%2Fwww.rosetta-demo.example%2F/searchAnalytics/query'));
  assert.deepEqual(sent.map((s) => [s.body.type, s.body.startDate, s.body.endDate, s.body.startRow]), [
    ['web', day(-2), day(-2), 0], ['web', day(-2), day(-2), 25000], ['web', day(-1), day(-1), 0], ['web', day(0), day(0), 0],
    ['discover', day(-2), day(-2), 0], ['discover', day(-1), day(-1), 0], ['discover', day(0), day(0), 0],
  ]);
  assert.ok(sent.every((s) => s.body.rowLimit === 25000 && s.body.dataState === 'final' && s.body.dimensions.join() === 'date,query'));
});

test('an earlier start date than 16 months is brought to 16 months ago', async () => {
  const source = loadConfigSource(path.join(__dirname, '..', 'connector.json'));
  const stream = (await source.streams({ ...oauthConfig, start_date: '2020-01-01' })).find((s) => s.name === 'search_analytics_by_date');
  assert.equal(stream.startOf('full_refresh', null), day(-486));
  assert.equal(stream.startOf('incremental', { date: day(-5) }), new Date(`${day(-8)}T00:00:00Z`).toISOString());
});

test('the connector registers with the core and lists its streams', async () => {
  const coreApi = fakeApi();
  const inlet = core.activate(coreApi);
  const studio = fakeApi();
  studio.exportsById.set('rosetta-studio.inlet', inlet);
  connector.activate(studio);
  const catalog = await coreApi.invoke('inlet:discover', 'source-google-search-console', oauthConfig);
  const reports = ['search_analytics_by_date', 'search_analytics_by_query', 'search_analytics_by_page', 'search_analytics_by_page_query', 'search_analytics_by_country', 'search_analytics_by_device'];
  assert.deepEqual(catalog.streams.map((s) => s.name), ['sites', 'sitemaps', ...reports]);
  assert.deepEqual(catalog.streams.filter((s) => s.sourceDefinedCursor).map((s) => s.name), reports);
  studio.dispose();
  coreApi.dispose();
});

test('without core 0.2.0 the connector says what to install', () => {
  const studio = fakeApi();
  studio.exportsById.set('rosetta-studio.inlet', { apiVersion: 1, registerSource() {} });
  assert.throws(() => connector.activate(studio), /0\.2\.0 or later/);
});
