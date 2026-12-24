'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { fakeApi } = require('../../core/tests/support/studio');
const { startApi, redirect } = require('../../core/tests/support/apiServer');
const core = require('../../core/main');
const { validateDefinition, loadConfigSource } = require('../../core/lib/declarative');
const expr = require('../../core/lib/expr');
const connector = require('../main');
const definition = require('../connector.json');
const hooks = require('../hooks');
const { createHubstaffApi, API, ACCOUNT } = require('./recorded/hubstaffApi');

const DAY = 86400000;
const source = () => loadConfigSource(path.join(__dirname, '..', 'connector.json'), { hooks });
const config = { personal_access_token: 'p', organization_ids: '', start_date: '2025-01-01', lookback_days: 3 };
const STREAMS = ['organizations', 'members', 'users', 'projects', 'tasks', 'clients', 'teams', 'activities', 'daily_activities'];
const withApi = async (fn) => {
  const api = createHubstaffApi();
  const s1 = await startApi(api.apiHandler);
  const s2 = await startApi(api.accountHandler);
  redirect({ [API]: s1, [ACCOUNT]: s2 });
  try { await fn(api, s1, s2); } finally { await s1.close(); await s2.close(); delete process.env.INLET_HTTP_REDIRECT; hooks.forgetAccessTokens(); }
};

test('the connector config has no problems', () => {
  assert.deepEqual(validateDefinition(definition, { hooks }), []);
});

test('sign-in by hook; the personal access token a secret; organization IDs checked', () => {
  assert.deepEqual(definition.requester.auth, { type: 'hook', name: 'hubstaffAuth' });
  assert.equal(definition.spec.properties.personal_access_token.secret, true);
  const ids = definition.assert[1].when;
  const vars = (v) => ({ org_ids: expr.render(definition.vars.org_ids, { config: { organization_ids: v } }) });
  assert.deepEqual(vars('1, 2').org_ids, ['1', '2']);
  assert.equal(Boolean(expr.render(ids, { vars: vars('12,34') })), false);
  assert.equal(Boolean(expr.render(ids, { vars: vars('x') })), true);
});

test('windows: 7 days for activities, 31 for daily activities, ending now', () => {
  const a = Date.parse('2025-01-01T00:00:00Z');
  const w = hooks.windows(a, a + 20 * DAY, 7);
  assert.equal(w.length, 3);
  assert.deepEqual(w[2], [a + 14 * DAY, a + 20 * DAY]);
  assert.deepEqual(hooks.windows(a, a, 7), []);
});

test('streams: page_start_id paging; activities and daily activities read in windows, incremental', async () => {
  const streams = await source().streams(config);
  assert.deepEqual(streams.map((s) => s.name), STREAMS);
  const by = Object.fromEntries(streams.map((s) => [s.name, s.def]));
  assert.equal(expr.render(definition.defaults.paginate.token, { response: { pagination: { next_page_start_id: 77 } } }), 77);
  assert.equal(expr.render(definition.defaults.paginate.token, { response: {} }), null);
  for (const name of ['members', 'projects', 'tasks', 'clients', 'teams']) assert.deepEqual([by[name].request.query.page_limit, by[name].request.query.page_start_id], [500, '{{ page.token }}'], name);
  assert.deepEqual(streams.filter((s) => s.def.incremental).map((s) => s.name), ['activities', 'daily_activities']);
  assert.equal(by.activities.read, 'readWindows');
  assert.equal(by.activities.incremental.cursor, 'starts_at');
  assert.equal(by.daily_activities.incremental.cursor, 'date');
  assert.equal(expr.render(by.activities.incremental.lookback, { config }), '3d');
});

test('Test source: signed in (keeping the replaced refresh token), refused, bad settings', async () => {
  await withApi(async (api, apiServer, accountServer) => {
    const ok = await source().check({ ...config, personal_access_token: api.pat });
    assert.equal(ok.connectionStatus.status, 'SUCCEEDED', ok.connectionStatus.message);
    assert.equal(ok.connectionStatus.message, 'Signed in to Hubstaff as Member 0 (member0@example.com).');
    assert.deepEqual(accountServer.requests[0].body, { grant_type: 'refresh_token', refresh_token: api.pat });
    assert.equal(apiServer.requests[0].headers.authorization, 'Bearer access-1');
    hooks.forgetAccessTokens();
    const again = await source().check({ ...config, personal_access_token: api.pat });
    assert.equal(again.connectionStatus.status, 'SUCCEEDED', 'the pasted token no longer works, the kept one does');
    assert.equal(accountServer.requests[1].body.refresh_token, `${api.pat}-r1`);
    const refused = await source().check({ ...config, personal_access_token: 'nope' });
    assert.equal(refused.connectionStatus.status, 'FAILED');
    assert.match(refused.connectionStatus.message, /Hubstaff refused the personal access token \(The provided authorization grant is invalid, expired, or revoked\)/);
    assert.match((await source().check({ ...config, personal_access_token: ' ' })).connectionStatus.message, /Paste a Hubstaff personal access token/);
  });
});

test('the connector registers with the core and lists its streams', async () => {
  const coreApi = fakeApi();
  const inlet = core.activate(coreApi);
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', inlet);
  connector.activate(api);
  assert.ok(inlet.listConnectors().some((c) => c.type === 'source-hubstaff'));
  const catalog = await coreApi.invoke('inlet:discover', 'source-hubstaff', config);
  assert.deepEqual(catalog.streams.map((s) => s.name), STREAMS);
  api.dispose();
  coreApi.dispose();
});

test('without core 0.2.0 the connector says what to install', () => {
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', { apiVersion: 1, registerSource() {} });
  assert.throws(() => connector.activate(api), /0\.2\.0 or later/);
});
