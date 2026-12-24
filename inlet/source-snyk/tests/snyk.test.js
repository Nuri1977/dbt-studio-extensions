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
const { createSnykApi } = require('./recorded/snykApi');

const source = () => loadConfigSource(path.join(__dirname, '..', 'connector.json'));
const NOW = '2026-12-24T10:00:00.000Z';
const varsOf = (cfg) => {
  const scope = { config: cfg, vars: {}, now: NOW };
  for (const [name, template] of Object.entries(definition.vars || {})) scope.vars[name] = expr.render(template, scope);
  return scope.vars;
};

const withCore = async (fn) => {
  const api = createSnykApi();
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
  for (const k of ['api_token']) assert.equal(definition.spec.properties[k].secret, true, k);
  assert.deepEqual(definition.spec.required, ['region', 'api_token']);
});

test('sign-in: token <token>, trimmed; the region picks the host; the version on every request', () => {
  assert.deepEqual(definition.requester.auth, { type: 'header', name: 'authorization', value: 'token {{ vars.token }}' });
  assert.equal(varsOf({ api_token: ' token abc ' }).token, 'abc');
  assert.equal(varsOf({ api_token: 'Bearer abc' }).token, 'abc');
  assert.deepEqual(['us', 'eu', 'au'].map((region) => varsOf({ region }).host), ['api.snyk.io', 'api.eu.snyk.io', 'api.au.snyk.io']);
  assert.equal(varsOf({}).version, '2024-10-15');
  assert.equal(definition.defaults.request.query.version, '{{ vars.version }}');
});

test('next links with or without the /rest prefix', () => {
  const url = definition.defaults.paginate.url;
  assert.equal(expr.render(url, { response: { links: { next: '/orgs?starting_after=x' } } }), '/rest/orgs?starting_after=x');
  assert.equal(expr.render(url, { response: { links: { next: '/rest/orgs?starting_after=x' } } }), '/rest/orgs?starting_after=x');
  assert.equal(expr.render(url, { response: { links: {} } }), null);
});

test('error text: JSON:API error details', () => {
  assert.equal(expr.render(definition.requester.error, { response: { errors: [{ title: 'Bad Request', detail: 'limit too large' }] } }), 'limit too large');
  assert.equal(expr.render(definition.requester.error, { response: { errors: [{ title: 'Forbidden' }] } }), 'Forbidden');
});

test('streams: names and incremental cursors', async () => {
  const streams = await source().streams({ region: 'us', api_token: 'k' });
  assert.deepEqual(streams.map((s) => s.name), ['orgs', 'groups', 'projects', 'targets', 'issues', 'org_memberships', 'container_images']);
  assert.deepEqual(Object.fromEntries(streams.filter((s) => s.def.incremental).map((s) => [s.name, s.def.incremental.cursor])), { issues: 'updated_at' });
  for (const s of streams) assert.ok(Object.keys(s.def.columns).length > 1, `${s.name} has columns`);
});

test('Test source: signed in, refused credentials, and settings problems', async () => {
  await withCore(async ({ api, coreApi }) => {
    const ok = await coreApi.invoke('inlet:check', 'source', definition.type, { region: 'eu', api_token: api.token });
    assert.equal(ok.status, 'SUCCEEDED', ok.message);
    const bad = await coreApi.invoke('inlet:check', 'source', definition.type, { region: 'eu', api_token: 'wrong' });
    assert.equal(bad.status, 'FAILED');
    assert.match(bad.message, /refused the API token/);
    const empty = await coreApi.invoke('inlet:check', 'source', definition.type, { region: 'eu', api_token: ' ' });
    assert.equal(empty.status, 'FAILED');
  });
});

test('the core lists the connector once it is switched on', async () => {
  await withCore(async ({ inlet }) => {
    assert.ok(inlet.listConnectors().some((c) => c.type === definition.type));
  });
});
