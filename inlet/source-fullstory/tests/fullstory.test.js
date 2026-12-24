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
const { createFullstoryApi, ORIGIN } = require('./recorded/fullstoryApi');

const source = () => loadConfigSource(path.join(__dirname, '..', 'connector.json'));
const config = { api_key: 'k' };

test('the connector config has no problems', () => {
  assert.deepEqual(validateDefinition(definition), []);
});

test('sign-in: Basic and the key itself, as FullStory documents; the EU host when picked', () => {
  assert.deepEqual(definition.requester.auth, { type: 'header', name: 'authorization', value: 'Basic {{ vars.key }}' });
  assert.equal(definition.spec.properties.api_key.secret, true);
  const host = (region) => expr.render(definition.vars.host, { config: { region } });
  assert.deepEqual([host('us'), host('eu')], ['api.fullstory.com', 'api.eu1.fullstory.com']);
});

test('streams: sessions per identified user, switched off on request; tokens for paging', async () => {
  assert.deepEqual((await source().streams(config)).map((s) => s.name), ['segments', 'users', 'sessions']);
  assert.deepEqual((await source().streams({ ...config, sessions: false })).map((s) => s.name), ['segments', 'users']);
  const by = Object.fromEntries((await source().streams(config)).map((s) => [s.name, s]));
  assert.deepEqual(by.sessions.def.slices, { type: 'parent', stream: 'users', where: "{{ record.uid != null and record.uid != '' }}" });
  assert.equal(by.segments.def.paginate.token, '{{ response.next_pagination_token }}');
  assert.equal(by.users.def.paginate.token, '{{ response.next_page_token }}');
  const s = by.sessions.toRow({ sessionId: '9', userId: '1', createdTime: 1735689600, fsUrl: 'u' }, { slice: { parent: { uid: 'c-1' } } });
  assert.deepEqual([s.session_id, s.uid, s.created_time], ['9', 'c-1', '2025-01-01T00:00:00.000Z']);
});

test('Test source: signed in, refused key and an empty one', async () => {
  const api = createFullstoryApi();
  const server = await startApi(api.handler);
  redirect({ [ORIGIN]: server });
  try {
    assert.equal((await source().check({ api_key: api.key })).connectionStatus.message, 'Signed in to FullStory at api.fullstory.com.');
    assert.equal(server.requests[0].headers.authorization, `Basic ${api.key}`);
    assert.match((await source().check({ api_key: 'nope' })).connectionStatus.message, /FullStory refused the API key/);
    assert.match((await source().check({})).connectionStatus.message, /Paste a FullStory API key/);
  } finally {
    await server.close();
    delete process.env.INLET_HTTP_REDIRECT;
  }
});

test('the recorded API answers like FullStory: tokens, sessions need a uid', () => {
  const api = createFullstoryApi();
  const req = (p, q = {}) => ({ method: 'GET', path: p, query: new URLSearchParams(q), headers: { authorization: `Basic ${api.key}` } });
  assert.equal(api.handler(req('/segments/v1', { limit: '100' })).json.next_pagination_token, '100');
  assert.equal(api.handler(req('/sessions/v2')).status, 400);
  assert.equal(api.handler(req('/v2/users')).json.results.length, 25);
  assert.equal(api.handler(req('/sessions/v2', { uid: 'cust-1' })).status, 429, 'the fourth request is rate limited');
  assert.equal(api.handler(req('/sessions/v2', { uid: 'cust-1' })).json.sessions.length, 2);
});

test('the connector registers with the core and lists its streams', async () => {
  const coreApi = fakeApi();
  const inlet = core.activate(coreApi);
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', inlet);
  connector.activate(api);
  const catalog = await coreApi.invoke('inlet:discover', 'source-fullstory', config);
  assert.deepEqual(catalog.streams.map((s) => s.name), ['segments', 'users', 'sessions']);
  api.dispose();
  coreApi.dispose();
});

test('without core 0.2.0 the connector says what to install', () => {
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', { apiVersion: 1, registerSource() {} });
  assert.throws(() => connector.activate(api), /0\.2\.0 or later/);
});
