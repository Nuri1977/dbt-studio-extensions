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
const { createCannyApi, ORIGIN } = require('./recorded/cannyApi');

const source = () => loadConfigSource(path.join(__dirname, '..', 'connector.json'), { hooks });
const config = { api_key: 'k', start_date: '2025-01-01' };
const STREAMS = ['boards', 'categories', 'tags', 'posts', 'comments', 'status_changes', 'users', 'companies', 'changelog_entries'];
const withApi = async (fn) => {
  const api = createCannyApi();
  const server = await startApi(api.handler);
  redirect({ [ORIGIN]: server });
  try { await fn(api, server); } finally { await server.close(); delete process.env.INLET_HTTP_REDIRECT; }
};

test('the connector config has no problems', () => {
  assert.deepEqual(validateDefinition(definition, { hooks }), []);
});

test('sign-in: the key goes in the JSON body of every POST, trimmed; a secret', () => {
  assert.deepEqual(definition.requester.auth, { type: 'none' });
  assert.deepEqual(definition.defaults.request, { method: 'POST', json: { apiKey: '{{ vars.key }}' } });
  assert.equal(expr.render(definition.vars.key, { config: { api_key: ' abc ' } }), 'abc');
  assert.equal(definition.spec.properties.api_key.secret, true);
});

test('cursor bodies: no cursor on the first page, the cursor after', () => {
  assert.deepEqual(hooks.cursorBody('k', 100, null), { apiKey: 'k', limit: 100 });
  assert.deepEqual(hooks.cursorBody('k', '100', ''), { apiKey: 'k', limit: 100 });
  assert.deepEqual(hooks.cursorBody('k', 100, 'abc'), { apiKey: 'k', limit: 100, cursor: 'abc' });
});

test('streams: skip paging for the older lists, cursors for the newer; comments and status changes incremental', async () => {
  const streams = await source().streams(config);
  assert.deepEqual(streams.map((s) => s.name), STREAMS);
  const by = Object.fromEntries(streams.map((s) => [s.name, s.def]));
  for (const name of ['categories', 'tags', 'posts']) {
    assert.deepEqual(by[name].paginate, { type: 'offset', size: 100, stop: '{{ not response.hasMore }}' }, name);
    assert.equal(by[name].request.json.skip, '{{ page.offset }}');
  }
  assert.equal(by.posts.request.json.sort, 'oldest');
  for (const name of ['comments', 'status_changes', 'users', 'companies']) {
    assert.equal(by[name].paginate.type, 'token', name);
    assert.equal(expr.render(by[name].paginate.token, { response: { hasNextPage: true, cursor: 'c' } }), 'c');
    assert.equal(expr.render(by[name].paginate.token, { response: { hasNextPage: false, cursor: 'c' } }), null);
  }
  assert.deepEqual(streams.filter((s) => s.def.incremental).map((s) => s.name), ['comments', 'status_changes']);
  const stop = by.comments.paginate.stop;
  assert.equal(expr.render(stop, { start: '2025-01-02', response: { hasNextPage: true, items: [{ created: '2025-01-01T00:00:00Z' }] } }), true, 'newest first: a page older than the start ends the read');
  assert.equal(Boolean(expr.render(stop, { start: '2025-01-01', response: { hasNextPage: true, items: [{ created: '2025-01-03T00:00:00Z' }] } })), false);
  assert.equal(expr.render(by.comments.records.where, { start: '2025-01-02', record: { created: '2025-01-01T00:00:00Z' } }), false);
  assert.equal(expr.render(by.comments.records.where, { start: null, record: { created: '2025-01-01T00:00:00Z' } }), true);
});

test('Test source: signed in, refused key, no key', async () => {
  await withApi(async (api, server) => {
    const ok = await source().check({ ...config, api_key: api.key });
    assert.equal(ok.connectionStatus.status, 'SUCCEEDED', ok.connectionStatus.message);
    assert.match(ok.connectionStatus.message, /^Signed in to Canny: 4 boards \(Feature Requests, /);
    assert.equal(server.requests[0].path, '/api/v1/boards/list');
    assert.equal(server.requests[0].body.apiKey, api.key);
    const refused = await source().check({ ...config, api_key: 'nope' });
    assert.equal(refused.connectionStatus.status, 'FAILED');
    assert.match(refused.connectionStatus.message, /Canny refused the API key/);
    assert.match((await source().check({ ...config, api_key: ' ' })).connectionStatus.message, /Paste your Canny secret API key/);
  });
});

test('the connector registers with the core and lists its streams', async () => {
  const coreApi = fakeApi();
  const inlet = core.activate(coreApi);
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', inlet);
  connector.activate(api);
  assert.ok(inlet.listConnectors().some((c) => c.type === 'source-canny'));
  const catalog = await coreApi.invoke('inlet:discover', 'source-canny', config);
  assert.deepEqual(catalog.streams.map((s) => s.name), STREAMS);
  api.dispose();
  coreApi.dispose();
});

test('without core 0.2.0 the connector says what to install', () => {
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', { apiVersion: 1, registerSource() {} });
  assert.throws(() => connector.activate(api), /0\.2\.0 or later/);
});
