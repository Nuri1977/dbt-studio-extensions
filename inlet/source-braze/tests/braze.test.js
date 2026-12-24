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
const { createBrazeApi, ORIGIN } = require('./recorded/brazeApi');

const source = () => loadConfigSource(path.join(__dirname, '..', 'connector.json'));
const config = { rest_endpoint: 'https://rest.iad-01.braze.com', api_key: 'k', start_date: '2025-01-01' };
const STREAMS = ['campaigns', 'canvases', 'segments', 'content_blocks', 'email_templates'];
const host = (v) => expr.render(definition.vars.host, { config: { rest_endpoint: v } });

test('the connector config has no problems', () => {
  assert.deepEqual(validateDefinition(definition), []);
});

test('sign-in: a bearer REST API key at the workspace REST endpoint, and only a Braze one', () => {
  assert.deepEqual(definition.requester.auth, { type: 'bearer', token: '{{ vars.key }}' });
  assert.equal(definition.requester.base, 'https://{{ vars.host }}');
  assert.equal(definition.spec.properties.api_key.secret, true);
  assert.equal(host('https://rest.iad-01.braze.com/'), 'rest.iad-01.braze.com');
  assert.equal(host(' REST.fra-01.braze.eu'), 'rest.fra-01.braze.eu');
  assert.equal(host('https://dashboard-01.braze.com'), null);
  assert.equal(host('https://rest.iad-01.braze.com.example.org'), null);
});

test('streams: campaigns and Canvases incremental on last_edited, asked after it to the second', async () => {
  const streams = await source().streams(config);
  assert.deepEqual(streams.map((s) => s.name), STREAMS);
  assert.deepEqual(streams.filter((s) => s.def.incremental).map((s) => s.name), ['campaigns', 'canvases']);
  const q = streams[0].def.request.query['last_edit.time[gt]'];
  assert.equal(expr.render(q, { start: '2025-01-01' }), '2025-01-01T00:00:00');
  assert.equal(expr.render(q, { start: '2025-02-03T04:05:06.789Z' }), '2025-02-03T04:05:06');
  assert.equal(expr.render(q, { start: null }), null);
  assert.deepEqual(streams[0].def.paginate, { type: 'page_number', size: 100, startAt: 0 });
  assert.deepEqual(streams[3].def.paginate, { type: 'offset', size: 1000 });
});

test('Test source: signed in, refused key, a wrong endpoint and missing settings', async () => {
  const api = createBrazeApi();
  const server = await startApi(api.handler);
  redirect({ [ORIGIN]: server });
  try {
    const ok = await source().check({ rest_endpoint: api.origin, api_key: api.key });
    assert.equal(ok.connectionStatus.message, 'Signed in to Braze at rest.iad-01.braze.com.');
    assert.match((await source().check({ rest_endpoint: api.origin, api_key: 'nope' })).connectionStatus.message, /Braze refused the REST API key/);
    assert.match((await source().check({ rest_endpoint: 'https://example.com', api_key: api.key })).connectionStatus.message, /Paste the workspace's REST endpoint/);
    assert.match((await source().check({ rest_endpoint: api.origin })).connectionStatus.message, /Paste a Braze REST API key/);
  } finally {
    await server.close();
    delete process.env.INLET_HTTP_REDIRECT;
  }
});

test('the recorded API answers like Braze: pages of 100 from 0, edited after, limit up to 1000', () => {
  const api = createBrazeApi();
  const req = (p, q = {}) => ({ method: 'GET', path: p, query: new URLSearchParams(q), headers: { authorization: `Bearer ${api.key}` } });
  assert.equal(api.handler(req('/campaigns/list', { page: '0' })).json.campaigns.length, 100);
  assert.equal(api.handler(req('/campaigns/list', { page: '1', 'last_edit.time[gt]': '2025-01-01T00:00:00' })).json.campaigns.length, 69, 'strictly after the time');
  assert.equal(api.handler(req('/campaigns/list', { 'last_edit.time[gt]': '2025-01-01' })).status, 400);
  assert.equal(api.handler(req('/segments/list')).status, 429, 'the fourth request is rate limited');
  assert.equal(api.handler(req('/content_blocks/list', { limit: '1001' })).status, 400);
});

test('the connector registers with the core and lists its streams', async () => {
  const coreApi = fakeApi();
  const inlet = core.activate(coreApi);
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', inlet);
  connector.activate(api);
  const catalog = await coreApi.invoke('inlet:discover', 'source-braze', config);
  assert.deepEqual(catalog.streams.map((s) => s.name), STREAMS);
  api.dispose();
  coreApi.dispose();
});

test('without core 0.2.0 the connector says what to install', () => {
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', { apiVersion: 1, registerSource() {} });
  assert.throws(() => connector.activate(api), /0\.2\.0 or later/);
});
