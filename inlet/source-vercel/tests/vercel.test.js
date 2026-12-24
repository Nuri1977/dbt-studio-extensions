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
const { createVercelApi } = require('./recorded/vercelApi');

const source = () => loadConfigSource(path.join(__dirname, '..', 'connector.json'));
const NOW = '2026-12-24T10:00:00.000Z';
const varsOf = (cfg) => {
  const scope = { config: cfg, vars: {}, now: NOW };
  for (const [name, template] of Object.entries(definition.vars || {})) scope.vars[name] = expr.render(template, scope);
  return scope.vars;
};

const withCore = async (fn) => {
  const api = createVercelApi();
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

test('sign-in: the token as Bearer, trimmed; the team as teamId or slug on team resources', () => {
  assert.deepEqual(definition.requester.auth, { type: 'bearer', token: '{{ vars.token }}' });
  assert.equal(varsOf({ access_token: ' Bearer abc ' }).token, 'abc');
  assert.deepEqual([varsOf({ team_id: ' team_x ' }).team_id, varsOf({ team_id: ' team_x ' }).team_slug], ['team_x', null]);
  assert.deepEqual([varsOf({ team_id: 'acme' }).team_id, varsOf({ team_id: 'acme' }).team_slug], [null, 'acme']);
  assert.deepEqual([varsOf({}).team_id, varsOf({}).team_slug], [null, null]);
});

test('error text: the error message, or its code', () => {
  assert.equal(expr.render(definition.requester.error, { response: { error: { code: 'forbidden', message: 'Not authorized' } } }), 'Not authorized');
  assert.equal(expr.render(definition.requester.error, { response: { error: { code: 'not_found' } } }), 'not_found');
});

test('team members only for a team; environment variables without values', async () => {
  assert.ok(!(await source().streams({ access_token: 'k' })).some((s) => s.name === 'team_members'));
  const env = definition.streams.find((s) => s.name === 'project_env_vars');
  assert.ok(!('value' in env.columns));
});

test('streams: names and incremental cursors', async () => {
  const streams = await source().streams({ access_token: 'k', team_id: 'team_x' });
  assert.deepEqual(streams.map((s) => s.name), ['user', 'teams', 'projects', 'deployments', 'project_env_vars', 'domains', 'aliases', 'team_members', 'webhooks']);
  assert.deepEqual(Object.fromEntries(streams.filter((s) => s.def.incremental).map((s) => [s.name, s.def.incremental.cursor])), { deployments: 'created' });
  for (const s of streams) assert.ok(Object.keys(s.def.columns).length > 1, `${s.name} has columns`);
});

test('Test source: signed in, refused credentials, and settings problems', async () => {
  await withCore(async ({ api, coreApi }) => {
    const ok = await coreApi.invoke('inlet:check', 'source', definition.type, { access_token: api.token, team_id: api.team });
    assert.equal(ok.status, 'SUCCEEDED', ok.message);
    const bad = await coreApi.invoke('inlet:check', 'source', definition.type, { access_token: 'wrong' });
    assert.equal(bad.status, 'FAILED');
    assert.match(bad.message, /Vercel refused the access token/);
    const empty = await coreApi.invoke('inlet:check', 'source', definition.type, { access_token: ' ' });
    assert.equal(empty.status, 'FAILED');
  });
});

test('the core lists the connector once it is switched on', async () => {
  await withCore(async ({ inlet }) => {
    assert.ok(inlet.listConnectors().some((c) => c.type === definition.type));
  });
});
