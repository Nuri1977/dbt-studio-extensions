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
const { createPendoApi, ORIGIN } = require('./recorded/pendoApi');

const source = () => loadConfigSource(path.join(__dirname, '..', 'connector.json'));
const STREAMS = ['pages', 'features', 'guides', 'track_types', 'visitors', 'accounts', 'visitor_activity', 'guide_events'];
const host = (region) => expr.render(definition.vars.host, { config: { region } });

const withApi = async (fn) => {
  const api = createPendoApi();
  const server = await startApi(api.handler);
  redirect({ [ORIGIN]: server });
  try {
    await fn(api, server);
  } finally {
    await server.close();
    delete process.env.INLET_HTTP_REDIRECT;
  }
};

test('the connector config has no problems', () => {
  assert.deepEqual(validateDefinition(definition), []);
});

test('regions and sign-in: the integration key in its header, a secret', () => {
  assert.equal(host('us'), 'app.pendo.io');
  assert.equal(host(undefined), 'app.pendo.io');
  assert.equal(host('us1'), 'us1.app.pendo.io');
  assert.equal(host('eu'), 'app.eu.pendo.io');
  assert.equal(host('jp'), 'app.jpn.pendo.io');
  assert.equal(host('au'), 'app.au.pendo.io');
  assert.deepEqual(definition.requester.auth, { type: 'header', name: 'x-pendo-integration-key', value: '{{ vars.key }}' });
  assert.equal(expr.render(definition.vars.key, { config: { integration_key: ' k ' } }), 'k');
  assert.equal(definition.spec.properties.integration_key.secret, true);
});

test('error text: a JSON message or Pendo\'s plain text', () => {
  const [message, , plain] = definition.requester.error;
  assert.equal(expr.render(message, { response: { message: 'bad pipeline' } }), 'bad pipeline');
  assert.equal(expr.render(plain, { response: { text: ' Forbidden \n' } }), 'Forbidden');
});

test('daily streams: a dayRange time series per window, from the start day; the default start is 30 days back', async () => {
  const streams = await source().streams({ integration_key: 'k' });
  assert.deepEqual(streams.map((s) => s.name), STREAMS);
  for (const name of ['visitor_activity', 'guide_events']) {
    const s = streams.find((x) => x.name === name).def;
    const ts = s.request.json.request.pipeline[0].source.timeSeries;
    const slice = { start: '2025-03-01T00:00:00.000Z', end: '2025-03-08T00:00:00.000Z' };
    assert.equal(expr.render(ts.first, { slice }), Date.parse('2025-03-01T00:00:00Z'));
    assert.equal(expr.render(ts.count, { slice }), 7);
    assert.equal(expr.render(ts.count, { slice: { start: '2025-03-01T00:00:00.000Z', end: '2025-03-02T10:00:00.000Z' } }), 2, 'a part of a day counts as a day');
    assert.equal(expr.render(s.slices.from, { start: '2025-03-01T15:00:00Z' }), '2025-03-01', 'the cursor\'s day is read again');
    assert.equal(expr.render(s.incremental.start, { config: { start_date: '2025-01-01' }, now: '2025-06-01T00:00:00Z' }), '2025-01-01');
    assert.equal(expr.render(s.incremental.start, { config: {}, now: '2025-06-01T12:00:00Z' }), '2025-05-02');
  }
  assert.ok(streams.filter((s) => !['visitor_activity', 'guide_events'].includes(s.name)).every((s) => !s.def.incremental));
});

test('rows: a visitor with no account gets an empty key part; times in milliseconds', async () => {
  const streams = await source().streams({ integration_key: 'k' });
  const cols = streams.find((x) => x.name === 'visitor_activity').def.columns;
  assert.equal(expr.render(cols.account_id.value, { record: { accountId: null } }), '');
  assert.equal(expr.render(cols.app_id.value, { record: { appId: -323232 } }), '-323232');
  assert.equal(expr.render(streams.find((x) => x.name === 'guides').def.columns.step_count.value, { record: { steps: [{}, {}] } }), 2);
});

test('Test source: signed in, a refused key, an empty key, a wrong region', async () => {
  await withApi(async (api, server) => {
    const ok = await source().check({ region: 'us', integration_key: api.key });
    assert.equal(ok.connectionStatus.status, 'SUCCEEDED', ok.connectionStatus.message);
    assert.equal(ok.connectionStatus.message, 'Signed in to Pendo (app.pendo.io); the integration key can read the subscription.');
    assert.equal(server.requests[0].path, '/api/v1/tracktype');
    const refused = await source().check({ integration_key: 'nope' });
    assert.match(refused.connectionStatus.message, /Pendo refused the integration key \(Forbidden: invalid integration key\)/);
    const empty = await source().check({ integration_key: ' ' });
    assert.match(empty.connectionStatus.message, /Paste a Pendo integration key/);
    const region = await source().check({ region: 'mars', integration_key: api.key });
    assert.match(region.connectionStatus.message, /The region is one of/);
  });
});

test('the connector registers with the core and lists its streams', async () => {
  const coreApi = fakeApi();
  const inlet = core.activate(coreApi);
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', inlet);
  connector.activate(api);
  assert.ok(inlet.listConnectors().some((c) => c.type === 'source-pendo'));
  const catalog = await coreApi.invoke('inlet:discover', 'source-pendo', { integration_key: 'k' });
  assert.deepEqual(catalog.streams.map((s) => s.name), STREAMS);
  assert.deepEqual(catalog.streams.filter((s) => s.sourceDefinedCursor).map((s) => s.name), ['visitor_activity', 'guide_events']);
  api.dispose();
  coreApi.dispose();
});

test('without core 0.2.0 the connector says what to install', () => {
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', { apiVersion: 1, registerSource() {} });
  assert.throws(() => connector.activate(api), /0\.2\.0 or later/);
});
