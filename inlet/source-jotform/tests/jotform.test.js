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
const { createJotformApi, ORIGIN } = require('./recorded/jotformApi');

const source = () => loadConfigSource(path.join(__dirname, '..', 'connector.json'), { hooks });
const config = { api_key: 'k', api_host: 'api.jotform.com', start_date: '2025-01-01', read_edits: true, time_zone: 'America/New_York', lookback_minutes: 60 };
const STREAMS = ['user', 'forms', 'questions', 'submissions', 'reports'];
const withApi = async (fn) => {
  const api = createJotformApi();
  const server = await startApi(api.handler);
  redirect({ [ORIGIN]: server });
  try { await fn(api, server); } finally { await server.close(); delete process.env.INLET_HTTP_REDIRECT; }
};

test('the connector config has no problems', () => {
  assert.deepEqual(validateDefinition(definition, { hooks }), []);
});

test('sign-in: the APIKEY header on the chosen region, trimmed; a secret', () => {
  assert.deepEqual(definition.requester.auth, { type: 'header', name: 'APIKEY', value: '{{ vars.key }}' });
  assert.equal(definition.requester.base, 'https://{{ vars.host }}/v1');
  assert.deepEqual(definition.spec.properties.api_host.enum, ['api.jotform.com', 'eu-api.jotform.com', 'hipaa-api.jotform.com']);
  assert.equal(expr.render(definition.vars.key, { config: { api_key: ' abc ' } }), 'abc');
  assert.equal(definition.spec.properties.api_key.secret, true);
});

test('times: Jotform writes US Eastern wall clock without a zone; both ways, across daylight saving', () => {
  assert.equal(hooks.jotformTime('2025-01-15 09:15:00'), '2025-01-15T14:15:00.000Z');
  assert.equal(hooks.jotformTime('2025-07-15 09:15:00'), '2025-07-15T13:15:00.000Z');
  assert.equal(hooks.jotformTime('2025-07-15 09:15:00', 'Europe/Berlin'), '2025-07-15T07:15:00.000Z');
  assert.equal(hooks.jotformTime(''), null);
  assert.equal(hooks.jotformTime('0000-00-00 00:00:00'), null);
  assert.equal(hooks.jotformTime('2025-01-15T09:15:00Z'), '2025-01-15T09:15:00.000Z');
  assert.equal(hooks.jotformLocal('2025-01-15T14:15:00.000Z'), '2025-01-15 09:15:00');
  assert.equal(hooks.jotformLocal('2025-07-15T13:15:00.900Z'), '2025-07-15 09:15:00');
  assert.equal(hooks.validZone('America/New_York'), true);
  assert.equal(hooks.validZone('Mars/Base'), false);
});

test('submissions: created after the cursor, and edited after it when chosen; offset paging', async () => {
  assert.equal(hooks.submissionFilter('created', '2025-01-15T14:15:00Z'), '{"created_at:gt":"2025-01-15 09:15:00"}');
  assert.equal(hooks.submissionFilter('updated', '2025-01-15T14:15:00Z'), '{"updated_at:gt":"2025-01-15 09:15:00"}');
  assert.equal(hooks.submissionFilter('created', null), null);
  const streams = await source().streams(config);
  assert.deepEqual(streams.map((s) => s.name), STREAMS);
  const sub = streams.find((s) => s.name === 'submissions').def;
  assert.deepEqual(sub.paginate, { type: 'offset', size: 1000 });
  assert.deepEqual(sub.request.query.limit, 1000);
  assert.equal(sub.incremental.cursor, 'changed_at');
  assert.deepEqual(expr.render(sub.slices.values, { start: '2025-01-01', config }), ['created', 'updated']);
  assert.deepEqual(expr.render(sub.slices.values, { start: '2025-01-01', config: { ...config, read_edits: false } }), ['created']);
  assert.deepEqual(expr.render(sub.slices.values, { start: null, config }), ['created'], 'a first sync without a start date reads everything once');
  assert.deepEqual(streams.filter((s) => s.def.incremental).map((s) => s.name), ['submissions']);
});

test('Test source: signed in, refused key, bad settings', async () => {
  await withApi(async (api, server) => {
    const cfg = { ...config, api_key: api.key, api_host: 'eu-api.jotform.com' };
    const ok = await source().check(cfg);
    assert.equal(ok.connectionStatus.status, 'SUCCEEDED', ok.connectionStatus.message);
    assert.equal(ok.connectionStatus.message, 'Signed in to Jotform as acmeforms (forms@example.com) at eu-api.jotform.com.');
    assert.equal(server.requests[0].path, '/v1/user');
    const refused = await source().check({ ...cfg, api_key: 'nope' });
    assert.equal(refused.connectionStatus.status, 'FAILED');
    assert.match(refused.connectionStatus.message, /Jotform refused the API key \(You're not authorized to use \(\/user\)\)\. .*eu-api\.jotform\.com/);
    assert.match((await source().check({ ...cfg, api_key: '' })).connectionStatus.message, /Paste a Jotform API key/);
    assert.match((await source().check({ ...cfg, api_host: 'evil.example.com' })).connectionStatus.message, /Pick the region/);
    assert.match((await source().check({ ...cfg, time_zone: 'Nowhere/Land' })).connectionStatus.message, /is not a time zone/);
  });
});

test('the connector registers with the core and lists its streams', async () => {
  const coreApi = fakeApi();
  const inlet = core.activate(coreApi);
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', inlet);
  connector.activate(api);
  assert.ok(inlet.listConnectors().some((c) => c.type === 'source-jotform'));
  const catalog = await coreApi.invoke('inlet:discover', 'source-jotform', config);
  assert.deepEqual(catalog.streams.map((s) => s.name), STREAMS);
  api.dispose();
  coreApi.dispose();
});

test('without core 0.2.0 the connector says what to install', () => {
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', { apiVersion: 1, registerSource() {} });
  assert.throws(() => connector.activate(api), /0\.2\.0 or later/);
});
