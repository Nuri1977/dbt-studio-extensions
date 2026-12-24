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
const { createLaunchDarklyApi } = require('./recorded/launchdarklyApi');

const source = () => loadConfigSource(path.join(__dirname, '..', 'connector.json'));
const NOW = '2026-12-24T10:00:00.000Z';
const varsOf = (cfg) => {
  const scope = { config: cfg, vars: {}, now: NOW };
  for (const [name, template] of Object.entries(definition.vars || {})) scope.vars[name] = expr.render(template, scope);
  return scope.vars;
};

const withCore = async (fn) => {
  const api = createLaunchDarklyApi();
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
  for (const k of ['access_token']) assert.equal(definition.spec.properties[k].secret, true, k);
  assert.deepEqual(definition.spec.required, ['instance', 'access_token']);
});

test('sign-in: the token as the whole Authorization header, trimmed, and the API version header', () => {
  assert.deepEqual(definition.requester.auth, { type: 'header', name: 'authorization', value: '{{ vars.token }}' });
  assert.equal(definition.requester.headers['ld-api-version'], '20240415');
  assert.equal(varsOf({ access_token: ' api-1 ' }).token, 'api-1');
  assert.equal(varsOf({}).host, 'app.launchdarkly.com');
  assert.equal(varsOf({ project_keys: 'web, mobile' }).projects_filter, 'keys:web|mobile');
});

test('error text: message with the code, or the code', () => {
  const [both, code] = definition.requester.error;
  assert.equal(expr.render(both, { response: { code: 'unauthorized', message: 'Invalid access token' } }), 'Invalid access token (unauthorized)');
  assert.equal(expr.render(code, { response: { code: 'not_found' } }), 'not_found');
});

test('an SDK or mobile key is refused before any request', () => {
  const scope = { config: { access_token: 'sdk-123' }, vars: varsOf({ access_token: 'sdk-123' }) };
  assert.ok(definition.assert.some((a) => expr.truthy(expr.render(a.when, scope))));
});

test('streams: names and incremental cursors', async () => {
  const streams = await source().streams({ access_token: 'api-1' });
  assert.deepEqual(streams.map((s) => s.name), ['projects', 'environments', 'flags', 'flag_environments', 'segments', 'metrics', 'members', 'teams', 'custom_roles', 'webhooks', 'audit_log']);
  assert.deepEqual(Object.fromEntries(streams.filter((s) => s.def.incremental).map((s) => [s.name, s.def.incremental.cursor])), { segments: 'last_modified_date', audit_log: 'date' });
  for (const s of streams) assert.ok(Object.keys(s.def.columns).length > 1, `${s.name} has columns`);
});

test('Test source: signed in, refused credentials, and settings problems', async () => {
  await withCore(async ({ api, coreApi }) => {
    const ok = await coreApi.invoke('inlet:check', 'source', definition.type, { access_token: api.token });
    assert.equal(ok.status, 'SUCCEEDED', ok.message);
    const bad = await coreApi.invoke('inlet:check', 'source', definition.type, { access_token: 'api-wrong' });
    assert.equal(bad.status, 'FAILED');
    assert.match(bad.message, /refused the access token/);
    const empty = await coreApi.invoke('inlet:check', 'source', definition.type, { access_token: ' ' });
    assert.equal(empty.status, 'FAILED');
  });
});

test('the core lists the connector once it is switched on', async () => {
  await withCore(async ({ inlet }) => {
    assert.ok(inlet.listConnectors().some((c) => c.type === definition.type));
  });
});
