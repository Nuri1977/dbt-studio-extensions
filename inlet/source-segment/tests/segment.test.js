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
const { createSegmentApi, ORIGIN } = require('./recorded/segmentApi');

const source = () => loadConfigSource(path.join(__dirname, '..', 'connector.json'));
const config = { token: 't' };
const STREAMS = ['sources', 'destinations', 'warehouses', 'tracking_plans', 'users'];

test('the connector config has no problems', () => {
  assert.deepEqual(validateDefinition(definition), []);
});

test('sign-in: a bearer Public API token; the EU host when picked', () => {
  assert.deepEqual(definition.requester.auth, { type: 'bearer', token: '{{ vars.token }}' });
  assert.equal(definition.spec.properties.token.secret, true);
  const host = (region) => expr.render(definition.vars.host, { config: { region } });
  assert.deepEqual([host('us'), host('eu'), host(undefined)], ['api.segmentapis.com', 'eu1.api.segmentapis.com', 'api.segmentapis.com']);
});

test('streams: the audit trail only when asked for, incremental on timestamp; cursors of 200', async () => {
  assert.deepEqual((await source().streams(config)).map((s) => s.name), STREAMS);
  const streams = await source().streams({ ...config, audit_events: true });
  assert.deepEqual(streams.map((s) => s.name), [...STREAMS, 'audit_events']);
  assert.deepEqual(streams.filter((s) => s.def.incremental).map((s) => s.name), ['audit_events']);
  for (const s of streams) {
    assert.deepEqual(s.def.paginate, { type: 'token', token: '{{ response.data.pagination.next }}' }, s.name);
    assert.equal(s.def.request.query['pagination.count'], 200, s.name);
  }
});

test('rows: no settings or write keys; catalog names', async () => {
  const by = Object.fromEntries((await source().streams(config)).map((s) => [s.name, s]));
  const src = by.sources.toRow({ id: 's', writeKeys: ['k'], settings: { a: 1 }, metadata: { name: 'Javascript' } }, {});
  assert.equal(src.catalog_name, 'Javascript');
  assert.ok(!('settings' in src) && !('write_keys' in src) && !('writeKeys' in src));
  const wh = by.warehouses.toRow({ id: 'w', settings: { name: 'Main', password: 'p' } }, {});
  assert.deepEqual(Object.values(wh).includes('p'), false);
  assert.equal(wh.name, 'Main');
});

test('Test source: signed in, refused token and an empty one', async () => {
  const api = createSegmentApi();
  const server = await startApi(api.handler);
  redirect({ [ORIGIN]: server });
  try {
    const ok = await source().check({ token: api.token });
    assert.equal(ok.connectionStatus.message, 'Signed in to Segment workspace Acme.');
    assert.match((await source().check({ token: 'nope' })).connectionStatus.message, /Segment refused the Public API token \(Unauthorized\)/);
    assert.match((await source().check({ token: ' ' })).connectionStatus.message, /Paste a Segment Public API token/);
  } finally {
    await server.close();
    delete process.env.INLET_HTTP_REDIRECT;
  }
});

test('the recorded API answers like Segment: 200 at most, cursors, no audit trail on smaller plans', () => {
  const api = createSegmentApi({ auditTrail: false });
  const req = (p, q = {}) => ({ method: 'GET', path: p, query: new URLSearchParams(q), headers: { authorization: `Bearer ${api.token}` } });
  assert.equal(api.handler(req('/users', { 'pagination.count': '201' })).status, 400);
  const first = api.handler(req('/users', { 'pagination.count': '200' })).json.data;
  assert.equal(first.users.length, 200);
  assert.equal(api.handler(req('/users', { 'pagination.count': '200', 'pagination.cursor': first.pagination.next })).json.data.users.length, 60);
  assert.equal(api.handler(req('/audit-events')).status, 429, 'the fourth request is rate limited');
  assert.equal(api.handler(req('/audit-events')).status, 403);
});

test('the connector registers with the core and lists its streams', async () => {
  const coreApi = fakeApi();
  const inlet = core.activate(coreApi);
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', inlet);
  connector.activate(api);
  const catalog = await coreApi.invoke('inlet:discover', 'source-segment', config);
  assert.deepEqual(catalog.streams.map((s) => s.name), STREAMS);
  api.dispose();
  coreApi.dispose();
});

test('without core 0.2.0 the connector says what to install', () => {
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', { apiVersion: 1, registerSource() {} });
  assert.throws(() => connector.activate(api), /0\.2\.0 or later/);
});
