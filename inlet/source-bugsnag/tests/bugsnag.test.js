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
const { createBugsnagApi } = require('./recorded/bugsnagApi');

const source = () => loadConfigSource(path.join(__dirname, '..', 'connector.json'));
const NOW = '2026-12-24T10:00:00.000Z';
const varsOf = (cfg) => {
  const scope = { config: cfg, vars: {}, now: NOW };
  for (const [name, template] of Object.entries(definition.vars || {})) scope.vars[name] = expr.render(template, scope);
  return scope.vars;
};

const withCore = async (fn) => {
  const api = createBugsnagApi();
  const server = await startApi(api.handler);
  redirect({ [api.origin]: server });
  const coreApi = fakeApi();
  const inlet = core.activate(coreApi);
  const ext = fakeApi();
  ext.exportsById.set('rosetta-studio.inlet', inlet);
  connector.activate(ext);
  try {
    await fn({ api, server, coreApi, inlet });
  } finally {
    ext.dispose();
    coreApi.dispose();
    await server.close();
    delete process.env.INLET_HTTP_REDIRECT;
  }
};

test('the connector config has no problems', () => {
  assert.deepEqual(validateDefinition(definition), []);
});

test('secrets are kept in the keystore; required settings', () => {
  for (const k of ['auth_token']) assert.equal(definition.spec.properties[k].secret, true, k);
  assert.deepEqual(definition.spec.required, ['auth_token']);
});

test('sign-in: token <token>, trimmed, and X-Version: 2', () => {
  assert.deepEqual(definition.requester.auth, { type: 'header', name: 'authorization', value: 'token {{ vars.token }}' });
  assert.equal(definition.requester.headers['X-Version'], '2');
  assert.equal(varsOf({ auth_token: ' token abc ' }).token, 'abc');
  assert.deepEqual(varsOf({ project_ids: 'a, b' }).project_ids, ['a', 'b']);
  assert.equal(varsOf({}).start, '2026-11-24');
});

test('error text: the errors list, or error or message', () => {
  const [list, one] = definition.requester.error;
  assert.equal(expr.render(list, { response: { errors: ['Invalid token'] } }), 'Invalid token');
  assert.equal(expr.render(one, { response: { error: 'Not found' } }), 'Not found');
});

test('events can be switched off; projects never keep their API key', async () => {
  assert.ok(!(await source().streams({ auth_token: 'k', include_events: false })).some((s) => s.name === 'events'));
  assert.ok(!('api_key' in definition.streams.find((s) => s.name === 'projects').columns));
});

test('streams: names and incremental cursors', async () => {
  const streams = await source().streams({ auth_token: 'k' });
  assert.deepEqual(streams.map((s) => s.name), ['organizations', 'collaborators', 'projects', 'errors', 'events', 'releases']);
  assert.deepEqual(Object.fromEntries(streams.filter((s) => s.def.incremental).map((s) => [s.name, s.def.incremental.cursor])), { errors: 'last_seen', events: 'received_at' });
  for (const s of streams) assert.ok(Object.keys(s.def.columns).length > 1, `${s.name} has columns`);
});

test('Test source: signed in, refused credentials, and settings problems', async () => {
  await withCore(async ({ api, coreApi }) => {
    const ok = await coreApi.invoke('inlet:check', 'source', definition.type, { auth_token: api.token });
    assert.equal(ok.status, 'SUCCEEDED', ok.message);
    const bad = await coreApi.invoke('inlet:check', 'source', definition.type, { auth_token: 'wrong' });
    assert.equal(bad.status, 'FAILED');
    assert.match(bad.message, /BugSnag refused the personal auth token/);
    const empty = await coreApi.invoke('inlet:check', 'source', definition.type, { auth_token: ' ' });
    assert.equal(empty.status, 'FAILED');
  });
});

test('the core lists the connector once it is switched on', async () => {
  await withCore(async ({ inlet }) => {
    assert.ok(inlet.listConnectors().some((c) => c.type === definition.type));
  });
});
