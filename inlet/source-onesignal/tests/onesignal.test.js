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
const { createOnesignalApi, ORIGIN } = require('./recorded/onesignalApi');

const source = () => loadConfigSource(path.join(__dirname, '..', 'connector.json'));
const config = { app_id: '5eb5a37e-b458-11e3-ac11-000c2940e62c', api_key: 'k', start_date: '2025-01-01' };
const STREAMS = ['notifications', 'templates', 'segments'];
const varsOf = (cfg) => {
  const scope = { config: cfg, vars: {} };
  for (const [name, template] of Object.entries(definition.vars)) scope.vars[name] = expr.render(template, scope);
  return scope.vars;
};

test('the connector config has no problems', () => {
  assert.deepEqual(validateDefinition(definition), []);
});

test('sign-in: Key for os_v2_ keys, Basic for older ones; the app ID trimmed and lowercased', () => {
  assert.deepEqual(definition.requester.auth, { type: 'header', name: 'authorization', value: '{{ vars.scheme }} {{ vars.key }}' });
  assert.equal(definition.spec.properties.api_key.secret, true);
  assert.deepEqual(varsOf({ app_id: ' ABC ', api_key: ' os_v2_app_x ' }), { app_id: 'abc', key: 'os_v2_app_x', scheme: 'Key' });
  assert.equal(varsOf({ api_key: 'NGEwMGZmMjItY2NkNy0xMWUzLTk5ZDUtMDAwYzI5NDBlNjJj' }).scheme, 'Basic');
});

test('notifications: incremental on queued_at, newest first, stop past the start', async () => {
  const streams = await source().streams(config);
  assert.deepEqual(streams.map((s) => s.name), STREAMS);
  assert.deepEqual(streams.filter((s) => s.def.incremental).map((s) => s.name), ['notifications']);
  const nt = streams[0].def;
  const at = (s) => Math.floor(Date.parse(s) / 1000);
  const stop = (start, q) => expr.truthy(expr.render(nt.paginate.stop, { start, page: { lastRecord: q === undefined ? null : { queued_at: q } } }));
  assert.equal(stop('2025-01-01', at('2024-12-31T21:00:00Z')), true);
  assert.equal(stop('2025-01-01', at('2025-01-01T00:00:00Z')), false);
  assert.equal(stop(null, 1), false);
  assert.equal(stop('2025-01-01'), false);
  assert.deepEqual(nt.paginate.size, 50);
  assert.equal(streams[2].def.request.path, '/apps/{{ vars.app_id }}/segments');
});

test('rows: times in seconds, the English heading and content', async () => {
  const by = Object.fromEntries((await source().streams(config)).map((s) => [s.name, s]));
  const r = by.notifications.toRow({ id: 'n', queued_at: 1735689600, completed_at: null, headings: { en: 'H' }, contents: { en: 'C', fr: 'F' } }, {});
  assert.deepEqual([r.queued_at, r.completed_at, r.heading, r.content, r.contents], ['2025-01-01T00:00:00.000Z', null, 'H', 'C', { en: 'C', fr: 'F' }]);
});

test('Test source: signed in, refused key, a wrong app ID and missing settings', async () => {
  const api = createOnesignalApi();
  const server = await startApi(api.handler);
  redirect({ [ORIGIN]: server });
  try {
    const ok = await source().check({ app_id: api.appId, api_key: api.key });
    assert.equal(ok.connectionStatus.message, 'Signed in to the OneSignal app; it lists 400 notifications.');
    assert.equal(server.requests[0].headers.authorization, `Key ${api.key}`);
    assert.match((await source().check({ app_id: api.appId, api_key: 'os_v2_app_nope' })).connectionStatus.message, /OneSignal refused the App API key/);
    assert.match((await source().check({ app_id: 'not-an-app', api_key: api.key })).connectionStatus.message, /OneSignal did not accept the app ID/);
    assert.match((await source().check({ api_key: api.key })).connectionStatus.message, /Paste the OneSignal app ID/);
  } finally {
    await server.close();
    delete process.env.INLET_HTTP_REDIRECT;
  }
});

test('the recorded API answers like OneSignal: 50 at most, newest first', () => {
  const api = createOnesignalApi();
  const req = (p, q = {}) => ({ method: 'GET', path: p, query: new URLSearchParams(q), headers: { authorization: `Key ${api.key}` } });
  assert.equal(api.handler(req('/notifications', { app_id: api.appId, limit: '51' })).status, 400);
  const page = api.handler(req('/notifications', { app_id: api.appId, limit: '50' })).json;
  assert.equal(page.notifications.length, 50);
  assert.ok(page.notifications[0].queued_at > page.notifications[1].queued_at);
  assert.equal(api.handler(req(`/apps/${api.appId}/segments`)).json.segments.length, 8);
  assert.equal(api.handler(req('/templates', { app_id: api.appId })).status, 429, 'the fourth request is rate limited');
});

test('the connector registers with the core and lists its streams', async () => {
  const coreApi = fakeApi();
  const inlet = core.activate(coreApi);
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', inlet);
  connector.activate(api);
  const catalog = await coreApi.invoke('inlet:discover', 'source-onesignal', config);
  assert.deepEqual(catalog.streams.map((s) => s.name), STREAMS);
  assert.deepEqual(catalog.streams.filter((s) => s.sourceDefinedCursor).map((s) => s.name), ['notifications']);
  api.dispose();
  coreApi.dispose();
});

test('without core 0.2.0 the connector says what to install', () => {
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', { apiVersion: 1, registerSource() {} });
  assert.throws(() => connector.activate(api), /0\.2\.0 or later/);
});
