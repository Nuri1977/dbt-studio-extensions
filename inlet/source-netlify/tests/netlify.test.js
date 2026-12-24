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
const { createNetlifyApi } = require('./recorded/netlifyApi');

const source = () => loadConfigSource(path.join(__dirname, '..', 'connector.json'));
const NOW = '2026-12-24T10:00:00.000Z';
const varsOf = (cfg) => {
  const scope = { config: cfg, vars: {}, now: NOW };
  for (const [name, template] of Object.entries(definition.vars || {})) scope.vars[name] = expr.render(template, scope);
  return scope.vars;
};

const withCore = async (fn) => {
  const api = createNetlifyApi();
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
  assert.deepEqual(definition.spec.required, ['access_token']);
});

test('sign-in: the token as Bearer, trimmed, with a pasted Bearer word taken off', () => {
  assert.deepEqual(definition.requester.auth, { type: 'bearer', token: '{{ vars.token }}' });
  assert.equal(varsOf({ access_token: ' Bearer nfp_abc ' }).token, 'nfp_abc');
  assert.equal(varsOf({ access_token: 'nfp_abc' }).token, 'nfp_abc');
});

test('environment variables: names and scopes only, never values', () => {
  const env = definition.streams.find((s) => s.name === 'env_vars');
  assert.ok(!Object.keys(env.columns).some((c) => /value/.test(c) && c !== 'is_secret'), Object.keys(env.columns).join(','));
});

test('streams: names and incremental cursors', async () => {
  const streams = await source().streams({ access_token: 'k' });
  assert.deepEqual(streams.map((s) => s.name), ['user', 'accounts', 'members', 'sites', 'deploys', 'builds', 'forms', 'submissions', 'hooks', 'env_vars', 'dns_zones', 'dns_records']);
  assert.deepEqual(Object.fromEntries(streams.filter((s) => s.def.incremental).map((s) => [s.name, s.def.incremental.cursor])), { deploys: 'created_at', builds: 'created_at', submissions: 'created_at' });
  for (const s of streams) assert.ok(Object.keys(s.def.columns).length > 1, `${s.name} has columns`);
});

test('Test source: signed in, refused credentials, and settings problems', async () => {
  await withCore(async ({ api, coreApi }) => {
    const ok = await coreApi.invoke('inlet:check', 'source', definition.type, { access_token: api.token });
    assert.equal(ok.status, 'SUCCEEDED', ok.message);
    const bad = await coreApi.invoke('inlet:check', 'source', definition.type, { access_token: 'nfp_wrong' });
    assert.equal(bad.status, 'FAILED');
    assert.match(bad.message, /Netlify refused the personal access token/);
    const empty = await coreApi.invoke('inlet:check', 'source', definition.type, { access_token: ' ' });
    assert.equal(empty.status, 'FAILED');
  });
});

test('the core lists the connector once it is switched on', async () => {
  await withCore(async ({ inlet }) => {
    assert.ok(inlet.listConnectors().some((c) => c.type === definition.type));
  });
});
