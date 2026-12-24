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
const { createClockifyApi, ORIGIN } = require('./recorded/clockifyApi');

const source = () => loadConfigSource(path.join(__dirname, '..', 'connector.json'));
const config = { api_key: 'k', region: 'global', workspace_ids: '', start_date: '2025-01-01', lookback_days: 7 };
const STREAMS = ['user', 'workspaces', 'users', 'user_groups', 'clients', 'projects', 'tasks', 'tags', 'time_entries'];
const varsOf = (cfg) => {
  const scope = { config: cfg, vars: {}, now: '2026-12-24T10:00:00.000Z' };
  for (const [name, template] of Object.entries(definition.vars)) scope.vars[name] = expr.render(template, scope);
  return scope.vars;
};
const withApi = async (fn) => {
  const api = createClockifyApi();
  const server = await startApi(api.handler);
  redirect({ [ORIGIN]: server });
  try { await fn(api, server); } finally { await server.close(); delete process.env.INLET_HTTP_REDIRECT; }
};

test('the connector config has no problems', () => {
  assert.deepEqual(validateDefinition(definition), []);
});

test('sign-in: the X-Api-Key header, trimmed; the region picks the host', () => {
  assert.deepEqual(definition.requester.auth, { type: 'header', name: 'X-Api-Key', value: '{{ vars.key }}' });
  assert.equal(definition.requester.base, 'https://{{ vars.host }}/api/v1');
  assert.equal(varsOf({ api_key: ' abc ' }).key, 'abc');
  assert.equal(varsOf({}).host, 'api.clockify.me');
  assert.equal(varsOf({ region: 'euc1' }).host, 'euc1.clockify.me');
  assert.deepEqual(definition.spec.properties.region.enum, ['global', 'euc1', 'use2', 'euw2', 'apse2']);
  assert.equal(definition.spec.properties.api_key.secret, true);
  assert.equal(varsOf({}).entries_start, '2025-12-24', 'the last 365 days without a start date');
});

test('streams: page and page-size paging; time entries per user, incremental on start', async () => {
  const streams = await source().streams(config);
  assert.deepEqual(streams.map((s) => s.name), STREAMS);
  const by = Object.fromEntries(streams.map((s) => [s.name, s.def]));
  for (const name of ['users', 'user_groups', 'clients', 'projects', 'tasks', 'tags', 'time_entries']) {
    assert.deepEqual(by[name].paginate, { type: 'page_number', size: 200 }, name);
    assert.equal(by[name].request.query['page-size'], 200, name);
  }
  assert.equal(by.user.paginate, undefined);
  assert.deepEqual(streams.filter((s) => s.def.incremental).map((s) => s.name), ['time_entries']);
  const te = by.time_entries;
  assert.equal(te.incremental.cursor, 'start');
  assert.equal(expr.render(te.incremental.lookback, { config }), '7d');
  assert.equal(expr.render(te.request.query.start, { start: '2025-01-01' }), '2025-01-01T00:00:00Z');
  assert.equal(expr.render(te.request.query.start, { start: '2025-03-04T10:20:30.123Z' }), '2025-03-04T10:20:30Z');
  assert.equal(expr.render(te.request.query.start, { start: null }), null);
  assert.equal(expr.render(te.slices.where, { record: { status: 'DELETED' } }), false);
});

test('rows: money in major units, nested times', async () => {
  const by = Object.fromEntries((await source().streams(config)).map((s) => [s.name, s]));
  const e = by.time_entries.toRow({ id: 'e', userId: 'u', timeInterval: { start: '2025-01-01T10:00:00Z', end: null, duration: null }, hourlyRate: { amount: 2550, currency: 'USD' } }, {});
  assert.deepEqual([e.user_id, e.start, e.end, e.hourly_rate, e.currency], ['u', '2025-01-01T10:00:00.000Z', null, 25.5, 'USD']);
});

test('Test source: signed in, refused key, bad settings', async () => {
  await withApi(async (api, server) => {
    const ok = await source().check({ ...config, api_key: api.key, region: 'euc1' });
    assert.equal(ok.connectionStatus.status, 'SUCCEEDED', ok.connectionStatus.message);
    assert.equal(ok.connectionStatus.message, 'Signed in to Clockify (euc1.clockify.me) as Worker 0 (worker0@example.com).');
    assert.equal(server.requests[0].path, '/api/v1/user');
    const refused = await source().check({ ...config, api_key: 'nope', region: 'euc1' });
    assert.equal(refused.connectionStatus.status, 'FAILED');
    assert.match(refused.connectionStatus.message, /Clockify \(euc1\.clockify\.me\) refused the API key/);
    assert.match((await source().check({ ...config, api_key: '' })).connectionStatus.message, /Paste your Clockify API key/);
    assert.match((await source().check({ ...config, api_key: api.key, region: 'mars1' })).connectionStatus.message, /Pick the data region/);
  });
});

test('the connector registers with the core and lists its streams', async () => {
  const coreApi = fakeApi();
  const inlet = core.activate(coreApi);
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', inlet);
  connector.activate(api);
  assert.ok(inlet.listConnectors().some((c) => c.type === 'source-clockify'));
  const catalog = await coreApi.invoke('inlet:discover', 'source-clockify', config);
  assert.deepEqual(catalog.streams.map((s) => s.name), STREAMS);
  api.dispose();
  coreApi.dispose();
});

test('without core 0.2.0 the connector says what to install', () => {
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', { apiVersion: 1, registerSource() {} });
  assert.throws(() => connector.activate(api), /0\.2\.0 or later/);
});
