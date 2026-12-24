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
const { createGrafanaApi } = require('./recorded/grafanaApi');

const source = () => loadConfigSource(path.join(__dirname, '..', 'connector.json'));
const NOW = '2026-12-24T10:00:00.000Z';
const varsOf = (cfg) => {
  const scope = { config: cfg, vars: {}, now: NOW };
  for (const [name, template] of Object.entries(definition.vars || {})) scope.vars[name] = expr.render(template, scope);
  return scope.vars;
};

const withCore = async (fn) => {
  const api = createGrafanaApi();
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
  for (const k of ['token']) assert.equal(definition.spec.properties[k].secret, true, k);
  assert.deepEqual(definition.spec.required, ['url', 'token']);
});

test('the address: scheme, host and sub-path, with a slash or query at the end taken off', () => {
  assert.deepEqual([varsOf({ url: 'https://mystack.grafana.net/' }).scheme, varsOf({ url: 'https://mystack.grafana.net/' }).address], ['https', 'mystack.grafana.net']);
  assert.deepEqual([varsOf({ url: 'http://localhost:3000/grafana/?orgId=1' }).scheme, varsOf({ url: 'http://localhost:3000/grafana/?orgId=1' }).address], ['http', 'localhost:3000/grafana']);
  assert.equal(varsOf({ url: 'mystack.grafana.net' }).scheme, 'https');
  assert.equal(varsOf({ token: ' glsa_1 ' }).token, 'glsa_1');
});

test('Admin streams can be switched off for a Viewer token', async () => {
  const names = (await source().streams({ url: 'g.example.com', token: 't', include_admin_streams: false })).map((s) => s.name);
  assert.deepEqual(names, ['organization', 'folders', 'dashboards', 'library_panels', 'annotations']);
});

test('streams: names and incremental cursors', async () => {
  const streams = await source().streams({ url: 'g.example.com', token: 't' });
  assert.deepEqual(streams.map((s) => s.name), ['organization', 'org_users', 'teams', 'folders', 'dashboards', 'library_panels', 'data_sources', 'service_accounts', 'alert_rules', 'contact_points', 'mute_timings', 'annotations']);
  assert.deepEqual(Object.fromEntries(streams.filter((s) => s.def.incremental).map((s) => [s.name, s.def.incremental.cursor])), { annotations: 'time' });
  for (const s of streams) assert.ok(Object.keys(s.def.columns).length > 1, `${s.name} has columns`);
});

test('Test source: signed in, refused credentials, and settings problems', async () => {
  await withCore(async ({ api, coreApi }) => {
    const ok = await coreApi.invoke('inlet:check', 'source', definition.type, { url: `${api.origin}/grafana`, token: api.token });
    assert.equal(ok.status, 'SUCCEEDED', ok.message);
    const bad = await coreApi.invoke('inlet:check', 'source', definition.type, { url: `${api.origin}/grafana`, token: 'glsa_wrong' });
    assert.equal(bad.status, 'FAILED');
    assert.match(bad.message, /refused the token/);
    const empty = await coreApi.invoke('inlet:check', 'source', definition.type, { url: '', token: 'x' });
    assert.equal(empty.status, 'FAILED');
  });
});

test('the core lists the connector once it is switched on', async () => {
  await withCore(async ({ inlet }) => {
    assert.ok(inlet.listConnectors().some((c) => c.type === definition.type));
  });
});
