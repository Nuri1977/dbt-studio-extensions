'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { fakeApi } = require('../../core/tests/support/studio');
const core = require('../../core/main');
const { validateDefinition } = require('../../core/lib/declarative');
const hooks = require('../hooks');
const connector = require('../main');
const definition = require('../connector.json');

test('the connector config has no problems', () => {
  assert.deepEqual(validateDefinition(definition, { hooks }), []);
});

test('sign-in: Server-to-Server OAuth with account_credentials, client ID and secret as Basic', () => {
  const auth = definition.requester.auth;
  assert.deepEqual([auth.type, auth.tokenUrl, auth.sendAs, auth.extra.grant_type], ['client_credentials', 'https://zoom.us/oauth/token', 'basic', 'account_credentials']);
  assert.equal(definition.spec.properties.client_secret.secret, true);
});

test('recordings: every active user, a month at a time from where the read starts, page by page', async () => {
  const sent = [];
  const send = async (req) => {
    sent.push(req);
    if (req.path === '/users') return { body: req.query.next_page_token ? { users: [{ id: 'u2' }], next_page_token: '' } : { users: [{ id: 'u1' }], next_page_token: 'n1' } };
    return { body: { meetings: [{ uuid: `${req.path}|${req.query.from}` }], next_page_token: '' } };
  };
  const start = new Date(Date.now() - 45 * 86400000).toISOString();
  const out = [];
  for await (const r of hooks.readRecordings({ start, send })) out.push(r);
  const windows = sent.filter((r) => /recordings/.test(r.path));
  assert.equal(windows.length, 4); // two users, two windows each
  assert.equal(out.length, 4);
  for (const w of windows) assert.ok((Date.parse(w.query.to) - Date.parse(w.query.from)) / 86400000 <= hooks.WINDOW_DAYS - 1);
  assert.equal(windows[0].query.from, start.slice(0, 10));
});

test('the connector registers with the core and lists its streams', async () => {
  const coreApi = fakeApi();
  const inlet = core.activate(coreApi);
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', inlet);
  connector.activate(api);
  const catalog = await coreApi.invoke('inlet:discover', 'source-zoom', { account_id: 'a', client_id: 'c', client_secret: 's' });
  assert.deepEqual(catalog.streams.filter((s) => s.sourceDefinedCursor).map((s) => s.name), ['recordings']);
  api.dispose();
  coreApi.dispose();
});

test('without core 0.2.0 the connector says what to install', () => {
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', { apiVersion: 1, registerSource() {} });
  assert.throws(() => connector.activate(api), /0\.2\.0 or later/);
});
