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
const { createChartmogulApi, ORIGIN } = require('./recorded/chartmogulApi');

const source = () => loadConfigSource(path.join(__dirname, '..', 'connector.json'));
const config = { api_key: 'k', start_date: '2025-01-01' };
const STREAMS = ['customers', 'activities', 'plans', 'data_sources'];

test('the connector config has no problems', () => {
  assert.deepEqual(validateDefinition(definition), []);
});

test('sign-in: basic with the API key as the user name and an empty password', () => {
  assert.deepEqual(definition.requester.auth, { type: 'basic', username: '{{ vars.key }}', password: '' });
  assert.equal(definition.spec.properties.api_key.secret, true);
  assert.equal(expr.render(definition.vars.key, { config: { api_key: ' k\n' } }), 'k');
});

test('streams: activities incremental on date from start-date; cursors until has_more is false', async () => {
  const streams = await source().streams(config);
  assert.deepEqual(streams.map((s) => s.name), STREAMS);
  assert.deepEqual(streams.filter((s) => s.def.incremental).map((s) => s.name), ['activities']);
  const by = Object.fromEntries(streams.map((s) => [s.name, s]));
  for (const name of ['customers', 'activities', 'plans']) assert.deepEqual(by[name].def.paginate, { type: 'token', token: '{{ response.cursor }}', stop: '{{ not response.has_more }}' }, name);
  assert.equal(expr.render(by.activities.def.request.query['start-date'], { start: '2025-01-01' }), '2025-01-01T00:00:00.000Z');
  assert.equal(expr.render(by.activities.def.request.query['start-date'], { start: null }), null);
});

test('rows: dashed field names as snake_case columns', async () => {
  const by = Object.fromEntries((await source().streams(config)).map((s) => [s.name, s]));
  const c = by.customers.toRow({ uuid: 'c', 'customer-since': '2025-01-01T00:00:00Z', 'billing-system-type': 'Stripe', mrr: 100 }, {});
  assert.deepEqual([c.customer_since, c.billing_system_type, c.mrr], ['2025-01-01T00:00:00.000Z', 'Stripe', 100]);
  const a = by.activities.toRow({ uuid: 'a', date: '2025-01-01T00:00:00Z', 'activity-mrr-movement': -500, 'customer-uuid': 'c' }, {});
  assert.deepEqual([a.activity_mrr_movement, a.customer_uuid], [-500, 'c']);
});

test('Test source: signed in, refused key and an empty one', async () => {
  const api = createChartmogulApi();
  const server = await startApi(api.handler);
  redirect({ [ORIGIN]: server });
  try {
    assert.equal((await source().check({ api_key: api.key })).connectionStatus.message, 'Signed in to ChartMogul account Acme SaaS (EUR).');
    assert.equal(server.requests[0].headers.authorization, `Basic ${Buffer.from(`${api.key}:`).toString('base64')}`);
    assert.match((await source().check({ api_key: 'nope' })).connectionStatus.message, /ChartMogul refused the API key/);
    assert.match((await source().check({})).connectionStatus.message, /Paste a ChartMogul API key/);
  } finally {
    await server.close();
    delete process.env.INLET_HTTP_REDIRECT;
  }
});

test('the recorded API answers like ChartMogul: 200 at most, cursor and has_more, oldest first', () => {
  const api = createChartmogulApi();
  const req = (p, q = {}) => ({ method: 'GET', path: p, query: new URLSearchParams(q), headers: { authorization: `Basic ${Buffer.from(`${api.key}:`).toString('base64')}` } });
  assert.equal(api.handler(req('/v1/customers', { per_page: '201' })).status, 400);
  const first = api.handler(req('/v1/activities', { per_page: '200', 'start-date': '2025-01-01' })).json;
  assert.deepEqual([first.entries.length, first.has_more], [200, true]);
  assert.ok(first.entries[0].date < first.entries[1].date);
  assert.equal(api.handler(req('/v1/plans')).json.has_more, false);
  assert.equal(api.handler(req('/v1/plans')).status, 429, 'the fourth request is rate limited');
});

test('the connector registers with the core and lists its streams', async () => {
  const coreApi = fakeApi();
  const inlet = core.activate(coreApi);
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', inlet);
  connector.activate(api);
  const catalog = await coreApi.invoke('inlet:discover', 'source-chartmogul', config);
  assert.deepEqual(catalog.streams.map((s) => s.name), STREAMS);
  assert.deepEqual(catalog.streams.filter((s) => s.sourceDefinedCursor).map((s) => s.name), ['activities']);
  api.dispose();
  coreApi.dispose();
});

test('without core 0.2.0 the connector says what to install', () => {
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', { apiVersion: 1, registerSource() {} });
  assert.throws(() => connector.activate(api), /0\.2\.0 or later/);
});
