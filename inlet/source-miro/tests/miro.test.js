'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { fakeApi } = require('../../core/tests/support/studio');
const { startApi, redirect } = require('../../core/tests/support/apiServer');
const core = require('../../core/main');
const { validateDefinition, loadConfigSource } = require('../../core/lib/declarative');
const expr = require('../../core/lib/expr');
const hooks = require('../hooks');
const connector = require('../main');
const definition = require('../connector.json');
const { createMiroApi, ORIGIN } = require('./recorded/miroApi');

const source = () => loadConfigSource(path.join(__dirname, '..', 'connector.json'), { hooks });
const config = { auth_type: 'access_token', access_token: 't', team_id: '3458764517517819000' };
const BOARD_STREAMS = ['boards', 'board_members', 'board_items', 'frames', 'tags', 'connectors'];
const ENTERPRISE = ['organization_members', 'teams', 'team_members', 'audit_logs'];
const NOW = '2026-12-23T10:00:00.000Z';

// The connector's vars for a config, worked out in order as the engine does.
const varsOf = (cfg, now = NOW) => {
  const scope = { config: cfg, vars: {}, now };
  for (const [name, template] of Object.entries(definition.vars)) scope.vars[name] = expr.render(template, scope);
  return scope.vars;
};

const withApi = async (fn) => {
  const api = createMiroApi();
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
  assert.deepEqual(validateDefinition(definition, { hooks }), []);
});

test('settings: team and organization IDs trimmed, numbers only; the audit log window at most 89 days', async () => {
  assert.equal(varsOf({ team_id: ' 345 ' }).team, '345');
  assert.equal(varsOf({ team_id: '' }).team, null);
  assert.equal(varsOf({ org_id: ' 9 ' }).org, '9');
  assert.equal(varsOf({}).audit_from, '2026-09-25T10:00:00.000Z');
  assert.equal(varsOf({ audit_days: 7 }).audit_from, '2026-12-16T10:00:00.000Z');
  assert.equal(varsOf({ audit_days: 400 }).audit_from, '2026-09-25T10:00:00.000Z');
  for (const [cfg, want] of [
    [{ ...config, team_id: 'Product team' }, /team ID is a number/],
    [{ ...config, org_id: 'acme' }, /organization ID is a number/],
    [{ auth_type: 'access_token' }, /Paste an access token/],
    [{ auth_type: 'oauth', client_id: 'c', client_secret: 's' }, /oauth needs your Miro app's client ID and secret and a refresh token/],
  ]) {
    const [ok, message] = await source().checkConnection(cfg).catch((e) => [false, e.message]); // eslint-disable-line no-await-in-loop
    assert.equal(ok, false);
    assert.match(message, want);
  }
});

test('sign-in: a pasted access token, or OAuth through the hook; secrets are kept in the keystore', () => {
  assert.deepEqual(Object.keys(definition.requester.auth.cases), ['access_token', 'oauth']);
  assert.deepEqual(definition.requester.auth.cases.access_token, { type: 'bearer', token: '{{ config.access_token | trim }}' });
  assert.deepEqual(definition.requester.auth.cases.oauth, { type: 'hook', name: 'miroAuth' });
  for (const k of ['access_token', 'client_secret', 'refresh_token']) assert.equal(definition.spec.properties[k].secret, true, k);
});

test('the sign-in keeps the newest refresh token Miro hands out and uses it next time', async () => {
  const issued = ['r0'];
  const http = {
    request: async ({ url, form }) => {
      assert.equal(url, 'https://api.miro.com/v1/oauth/token');
      assert.deepEqual([form.grant_type, form.client_id, form.client_secret], ['refresh_token', 'c', 's']);
      if (form.refresh_token !== issued[issued.length - 1]) {
        const e = new Error('invalid_grant');
        e.status = 400;
        e.body = { error: 'invalid_grant', message: 'Refresh token is invalid or expired' };
        throw e;
      }
      issued.push(`r${issued.length}`);
      return { body: { access_token: `a${issued.length}`, refresh_token: issued[issued.length - 1], expires_in: 3599, token_type: 'bearer' } };
    },
  };
  const cfg = { client_id: 'c', client_secret: ' s ', refresh_token: 'r0' };
  hooks.useKeystore(null);
  assert.deepEqual(await hooks.miroAuth({ config: cfg }, { http }), { headers: { authorization: 'Bearer a2' } });
  assert.deepEqual(await hooks.miroAuth({ config: cfg }, { http }), { headers: { authorization: 'Bearer a2' } }, 'the access token is kept while it lasts');
  hooks.forgetAccessTokens();
  assert.deepEqual(await hooks.miroAuth({ config: cfg }, { http }), { headers: { authorization: 'Bearer a3' } }, 'signed in with the kept refresh token');
  hooks.forgetAccessTokens();
  await assert.rejects(hooks.miroAuth({ config: { ...cfg, refresh_token: 'r-old' } }, { http }), (e) => e.failureType === 'config_error' && /Refresh token is invalid or expired\. .*paste the new refresh token/.test(e.message));
  const saved = new Map();
  hooks.useKeystore({ getCredential: async (k) => saved.get(k), setCredential: async (k, v) => saved.set(k, v) });
  hooks.forgetAccessTokens();
  await hooks.miroAuth({ config: { ...cfg, refresh_token: issued[issued.length - 1] } }, { http });
  assert.deepEqual([...saved.values()], [issued[issued.length - 1]]);
  assert.match([...saved.keys()][0], /^inlet-miro-[0-9a-f]{32}$/);
  hooks.useKeystore(null);
  hooks.forgetAccessTokens();
});

test('streams: board streams always; Enterprise streams only with an organization ID', async () => {
  const plain = await source().streams(config);
  const enterprise = await source().streams({ ...config, org_id: '1' });
  const enabled = async (streams, cfg) => streams.filter((s) => s.def.enabled === undefined || expr.truthy(expr.render(s.def.enabled, { config: cfg, vars: varsOf(cfg) }))).map((s) => s.name);
  assert.deepEqual(await enabled(plain, config), BOARD_STREAMS);
  assert.deepEqual(await enabled(enterprise, { ...config, org_id: '1' }), [...BOARD_STREAMS, ...ENTERPRISE]);
  assert.deepEqual(enterprise.filter((s) => s.def.incremental).map((s) => s.name), ['audit_logs']);
});

test('requests: boards of the team by offset; items, frames and connectors by cursor, under each board, its ID escaped', async () => {
  const streams = await source().streams(config);
  const by = Object.fromEntries(streams.map((s) => [s.name, s.def]));
  assert.equal(expr.render(by.boards.request.query.team_id, { vars: varsOf(config) }), '3458764517517819000');
  assert.equal(expr.render(by.boards.request.query.team_id, { vars: varsOf({}) }), null);
  assert.deepEqual([by.boards.paginate.type, by.boards.request.query.limit], ['offset', 50]);
  assert.equal(expr.truthy(expr.render(by.boards.paginate.stop, { response: { offset: 50, size: 5, total: 55 } })), true);
  assert.equal(expr.truthy(expr.render(by.boards.paginate.stop, { response: { offset: 0, size: 50, total: 55 } })), false);
  for (const name of ['board_items', 'frames', 'connectors']) {
    assert.equal(by[name].paginate.type, 'token', name);
    assert.equal(expr.render(by[name].paginate.token, { response: { cursor: 'abc' } }), 'abc');
    assert.equal(expr.render(by[name].paginate.token, { response: {} }), null);
  }
  assert.equal(expr.render(by.board_items.request.path, { slice: { parent: { id: 'uXjVO123=' } } }), '/v2/boards/uXjVO123%3D/items');
  assert.equal(by.frames.request.query.type, 'frame');
  assert.deepEqual(by.board_items.primaryKey, ['board_id', 'id']);
});

test('audit logs: createdAfter from the saved cursor, never older than the window; createdBefore the sync\'s start; oldest first', async () => {
  const logs = (await source().streams({ ...config, org_id: '1' })).find((s) => s.name === 'audit_logs');
  const q = logs.def.request.query;
  const vars = varsOf({ ...config, org_id: '1' });
  assert.equal(expr.render(q.createdAfter, { start: '2026-12-01T08:00:00.123Z', vars }), '2026-12-01T08:00:00.123Z');
  assert.equal(expr.render(q.createdAfter, { start: '2025-01-01', vars }), '2026-09-25T10:00:00.000Z');
  assert.equal(expr.render(q.createdAfter, { start: null, vars }), '2026-09-25T10:00:00.000Z');
  assert.equal(expr.render(q.createdBefore, { now: NOW }), NOW);
  assert.equal(q.sorting, 'ASC');
  assert.deepEqual([logs.def.incremental.cursor, logs.def.incremental.sorted], ['created_at', true]);
});

test('rows: an item\'s text, title, place and parent frame; a board\'s team, owner and sharing', async () => {
  const streams = await source().streams(config);
  const items = streams.find((s) => s.name === 'board_items');
  const row = items.toRow({ id: '1', type: 'sticky_note', data: { content: '<p>Hi</p>', shape: 'square' }, position: { x: 1.5, y: 2, relativeTo: 'parent_top_left' }, geometry: { width: 199, height: 228 }, parent: { id: '9' }, createdBy: { id: 'u1' }, modifiedAt: '2025-01-01T00:00:00Z' }, { slice: { parent: { id: 'b1' } } });
  assert.deepEqual([row.board_id, row.id, row.content, row.title, row.parent_id, row.position_x, row.width, row.created_by_id, row.data.shape], ['b1', '1', '<p>Hi</p>', null, '9', 1.5, 199, 'u1', 'square']);
  const boards = streams.find((s) => s.name === 'boards');
  const b = boards.toRow({ id: 'b1', name: 'B', team: { id: 't', name: 'T' }, owner: { id: 'o', name: 'O' }, policy: { sharingPolicy: { access: 'private', teamAccess: 'edit' } }, viewLink: 'https://miro.com/app/board/b1' }, {});
  assert.deepEqual([b.team_id, b.owner_name, b.sharing_access, b.team_access, b.view_link], ['t', 'O', 'private', 'edit', 'https://miro.com/app/board/b1']);
});

test('Test source: a pasted token is described; a refused token says why', async () => {
  await withApi(async () => {
    const cfg = { auth_type: 'access_token', access_token: ' recorded-miro-static-token ' };
    assert.deepEqual(await source().checkConnection(cfg), [true, 'Signed in to Miro as User 0, team Product team.']);
    const [, refused] = await source().checkConnection({ ...cfg, access_token: 'nope' }).catch((e) => [false, e.message]);
    assert.match(refused, /Miro refused the access token: Authorization failed: the access token is not valid/);
  });
});

test('Test source: a token without boards:read is a settings problem', async () => {
  const fail = definition.check.fail[0];
  assert.equal(expr.truthy(expr.render(fail.when, { response: { scopes: ['identity:read'] } })), true);
  assert.equal(expr.truthy(expr.render(fail.when, { response: { scopes: ['boards:read'] } })), false);
  assert.equal(expr.render(fail.message, { response: { scopes: ['identity:read', 'team:read'] } }), 'The token has no boards:read scope (it has identity:read, team:read). Add it to your app and install it again.');
});

test('the connector registers with the core and lists its streams', async () => {
  const coreApi = fakeApi();
  const inlet = core.activate(coreApi);
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', inlet);
  connector.activate(api);
  assert.ok(inlet.listConnectors().some((c) => c.type === definition.type));
  const catalog = await coreApi.invoke('inlet:discover', 'source-miro', config);
  assert.deepEqual(catalog.streams.map((s) => s.name), BOARD_STREAMS);
  const all = await coreApi.invoke('inlet:discover', 'source-miro', { ...config, org_id: '1' });
  assert.deepEqual(all.streams.map((s) => s.name), [...BOARD_STREAMS, ...ENTERPRISE]);
  api.dispose();
  coreApi.dispose();
});

test('without core 0.2.0 the connector says what to install', () => {
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', { apiVersion: 1, registerSource() {} });
  assert.throws(() => connector.activate(api), /0\.2\.0 or later/);
});
