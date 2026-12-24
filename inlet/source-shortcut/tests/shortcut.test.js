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
const { createShortcutApi, ORIGIN } = require('./recorded/shortcutApi');

const source = () => loadConfigSource(path.join(__dirname, '..', 'connector.json'));
const config = { api_token: 't', start_date: '2025-01-01' };
const STREAMS = ['stories', 'epics', 'iterations', 'workflows', 'labels', 'members'];

const withApi = async (fn) => {
  const api = createShortcutApi();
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

test('sign-in: the API token as the Shortcut-Token header, trimmed and secret', () => {
  assert.equal(definition.requester.base, 'https://api.app.shortcut.com/api/v3');
  assert.deepEqual(definition.requester.headers, { 'shortcut-token': '{{ vars.token }}' });
  assert.equal(expr.render(definition.vars.token, { config: { api_token: ' abc \n' } }), 'abc');
  assert.equal(definition.spec.properties.api_token.secret, true);
  assert.deepEqual(definition.spec.required, ['api_token']);
});

test('streams: stories incremental on updated_at, searched from the start day', async () => {
  const streams = await source().streams(config);
  assert.deepEqual(streams.map((s) => s.name), STREAMS);
  assert.deepEqual(streams.filter((s) => s.def.incremental).map((s) => s.name), ['stories']);
  const st = streams[0].def;
  assert.equal(expr.render(st.request.query.query, { start: '2025-01-10T02:00:00.000Z' }), 'updated:2025-01-10..*');
  assert.equal(expr.render(st.request.query.query, { start: null }), 'updated:1970-01-01..*');
  assert.equal(expr.render(st.paginate.url, { response: { next: '/api/v3/search/stories?next=25' } }), 'https://api.app.shortcut.com/api/v3/search/stories?next=25');
  assert.equal(expr.render(st.paginate.url, { response: { next: null } }), null);
});

test('rows: story labels as names, member profile fields', async () => {
  const by = Object.fromEntries((await source().streams(config)).map((s) => [s.name, s]));
  const s = by.stories.toRow({ id: 1, labels: [{ name: 'a' }, { name: 'b' }], updated_at: '2025-01-01T00:00:00Z' }, {});
  assert.deepEqual([s.label_names, s.updated_at], [['a', 'b'], '2025-01-01T00:00:00.000Z']);
  const m = by.members.toRow({ id: 'u', profile: { name: 'N', email_address: 'n@example.com', deactivated: false } }, {});
  assert.deepEqual([m.name, m.email_address, m.deactivated], ['N', 'n@example.com', false]);
});

test('Test source: signed in, refused token and an empty one', async () => {
  await withApi(async (api) => {
    const ok = await source().check({ api_token: ` ${api.token} ` });
    assert.equal(ok.connectionStatus.status, 'SUCCEEDED', ok.connectionStatus.message);
    assert.equal(ok.connectionStatus.message, 'Signed in to Shortcut as member0 (workspace acme).');
    const refused = await source().check({ api_token: 'nope' });
    assert.match(refused.connectionStatus.message, /Shortcut refused the API token \(Unauthorized\)/);
    const none = await source().check({ api_token: ' ' });
    assert.match(none.connectionStatus.message, /Paste a Shortcut API token/);
  });
});

test('the recorded API answers like Shortcut: token, 25 a page, next path', () => {
  const api = createShortcutApi();
  const req = (p, q = {}, token = api.token) => ({ method: 'GET', path: p, query: new URLSearchParams(q), headers: { 'shortcut-token': token } });
  assert.equal(api.handler(req('/api/v3/epics', {}, 'x')).status, 401);
  const page = api.handler(req('/api/v3/search/stories', { query: 'updated:2025-01-01..*', page_size: '25' })).json;
  assert.equal(page.data.length, 25);
  assert.equal(page.total, 110);
  assert.match(page.next, /^\/api\/v3\/search\/stories\?.*next=25/);
  assert.equal(api.handler(req('/api/v3/search/stories', { query: 'x' })).status, 400);
});

test('the connector registers with the core and lists its streams', async () => {
  const coreApi = fakeApi();
  const inlet = core.activate(coreApi);
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', inlet);
  connector.activate(api);
  assert.ok(inlet.listConnectors().some((c) => c.type === 'source-shortcut'));
  const catalog = await coreApi.invoke('inlet:discover', 'source-shortcut', config);
  assert.deepEqual(catalog.streams.map((s) => s.name), STREAMS);
  assert.deepEqual(catalog.streams.filter((s) => s.sourceDefinedCursor).map((s) => s.name), ['stories']);
  api.dispose();
  coreApi.dispose();
});

test('without core 0.2.0 the connector says what to install', () => {
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', { apiVersion: 1, registerSource() {} });
  assert.throws(() => connector.activate(api), /0\.2\.0 or later/);
});
