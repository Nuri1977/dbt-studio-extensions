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
const { createStatuspageApi } = require('./recorded/statuspageApi');

const source = () => loadConfigSource(path.join(__dirname, '..', 'connector.json'));
const NOW = '2026-12-24T10:00:00.000Z';
const varsOf = (cfg) => {
  const scope = { config: cfg, vars: {}, now: NOW };
  for (const [name, template] of Object.entries(definition.vars || {})) scope.vars[name] = expr.render(template, scope);
  return scope.vars;
};

const withCore = async (fn) => {
  const api = createStatuspageApi();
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
  for (const k of ['api_key']) assert.equal(definition.spec.properties[k].secret, true, k);
  assert.deepEqual(definition.spec.required, ['api_key']);
});

test('sign-in: the key as Authorization: OAuth, trimmed, with a pasted OAuth word taken off', () => {
  assert.deepEqual(definition.requester.auth, { type: 'header', name: 'authorization', value: 'OAuth {{ vars.api_key }}' });
  assert.equal(varsOf({ api_key: ' OAuth abc ' }).api_key, 'abc');
  assert.equal(varsOf({ api_key: 'abc' }).api_key, 'abc');
  assert.deepEqual(varsOf({ page_ids: ' a, b ,' }).page_ids, ['a', 'b']);
});

test('error text: message, or the error field (text or a list)', () => {
  const [msg, err] = definition.requester.error;
  assert.equal(expr.render(msg, { response: { message: 'Could not authenticate' } }), 'Could not authenticate');
  assert.equal(expr.render(err, { response: { error: ['a', 'b'] } }), 'a; b');
  assert.equal(expr.render(err, { response: { error: 'Rate limited' } }), 'Rate limited');
});

test('streams: names and incremental cursors', async () => {
  const streams = await source().streams({ api_key: 'k', include_subscribers: true, include_page_access: true });
  assert.deepEqual(streams.map((s) => s.name), ['pages', 'components', 'component_groups', 'incidents', 'incident_updates', 'subscribers', 'metrics', 'incident_templates', 'page_access_users', 'page_access_groups']);
  assert.deepEqual(Object.fromEntries(streams.filter((s) => s.def.incremental).map((s) => [s.name, s.def.incremental.cursor])), { incidents: 'updated_at', incident_updates: 'updated_at' });
  for (const s of streams) assert.ok(Object.keys(s.def.columns).length > 1, `${s.name} has columns`);
});

test('Test source: signed in, refused credentials, and settings problems', async () => {
  await withCore(async ({ api, coreApi }) => {
    const ok = await coreApi.invoke('inlet:check', 'source', definition.type, { api_key: api.apiKey });
    assert.equal(ok.status, 'SUCCEEDED', ok.message);
    const bad = await coreApi.invoke('inlet:check', 'source', definition.type, { api_key: 'wrong' });
    assert.equal(bad.status, 'FAILED');
    assert.match(bad.message, /refused the API key/);
    const empty = await coreApi.invoke('inlet:check', 'source', definition.type, { api_key: '  ' });
    assert.equal(empty.status, 'FAILED');
  });
});

test('the core lists the connector once it is switched on', async () => {
  await withCore(async ({ inlet }) => {
    assert.ok(inlet.listConnectors().some((c) => c.type === definition.type));
  });
});
