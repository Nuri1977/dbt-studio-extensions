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
const { createBoxApi, ORIGIN } = require('./recorded/boxApi');

const source = () => loadConfigSource(path.join(__dirname, '..', 'connector.json'));
const STREAMS = ['users', 'groups', 'group_memberships', 'folder_items', 'collaborations', 'trashed_items', 'events', 'webhooks', 'retention_policies', 'metadata_templates'];

const withApi = async (fn) => {
  const api = createBoxApi();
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

test('boxTime: RFC 3339 without fractions, or null', () => {
  assert.equal(hooks.boxTime('2025-01-01'), '2025-01-01T00:00:00Z');
  assert.equal(hooks.boxTime('2025-01-30T03:30:00.000Z'), '2025-01-30T03:30:00Z');
  assert.equal(hooks.boxTime('2025-01-01T00:00:00-08:00'), '2025-01-01T08:00:00Z');
  assert.equal(hooks.boxTime(null), null);
  assert.equal(hooks.boxTime(''), null);
  assert.equal(hooks.boxTime('soon'), null);
});

test('walkFolder: every item under the folder, with its folder and path, reading each folder\'s pages by marker', async () => {
  const tree = {
    7: [[{ type: 'folder', id: '8', name: 'A' }, { type: 'file', id: 'f1', name: 'x.pdf' }], [{ type: 'web_link', id: 'w1', name: 'Link' }]],
    8: [[{ type: 'file', id: 'f2', name: 'y.pdf' }, { type: 'folder', id: '7', name: 'loop' }]],
  };
  const sent = [];
  const send = async (req, local) => {
    const { id, marker } = local.folder;
    sent.push({ id, marker, path: expr.render(req.path, local), asUser: expr.render(req.headers['as-user'], { ...local, config: { as_user_id: ' 55 ' } }), fields: req.query.fields });
    const pages = tree[id];
    const at = marker ? Number(marker) : 0;
    return { body: { entries: pages[at], next_marker: at + 1 < pages.length ? String(at + 1) : null } };
  };
  const out = [];
  for await (const item of hooks.walkFolder({ config: { folder_id: ' 7 ' }, send })) out.push([item.id, item.folder_id, item.path]);
  assert.deepEqual(out, [['8', '7', '/A'], ['f1', '7', '/x.pdf'], ['w1', '7', '/Link'], ['f2', '8', '/A/y.pdf'], ['7', '8', '/A/loop']]);
  assert.deepEqual(sent.map((s) => [s.id, s.marker, s.path]), [['7', null, '/folders/7/items'], ['7', '1', '/folders/7/items'], ['8', null, '/folders/8/items']]);
  assert.equal(sent[0].asUser, '55');
  assert.match(sent[0].fields, /^id,type,name,parent,.*modified_at/);
  await assert.rejects(async () => {
    // eslint-disable-next-line no-unused-vars
    for await (const item of hooks.walkFolder({ config: {}, send: async () => ({ body: { entries: [], next_marker: 'same' } }) }));
  }, /same next marker twice/);
});

test('streams, keys, cursors and paging', async () => {
  const streams = await source().streams({ auth_type: 'developer_token', developer_token: 't' });
  assert.deepEqual(streams.map((s) => s.name), STREAMS);
  const by = Object.fromEntries(streams.map((s) => [s.name, s]));
  assert.deepEqual(by.events.def.incremental, { cursor: 'created_at', start: '{{ config.start_date }}', sorted: true });
  assert.equal(by.folder_items.def.incremental.cursor, 'modified_at');
  assert.equal(by.users.def.paginate.type, 'token');
  assert.equal(by.users.def.request.query.usemarker, 'true');
  assert.equal(by.groups.def.paginate.type, 'offset');
  assert.equal(expr.render(by.events.def.request.query.created_after, { start: null }, hooks), null);
  assert.equal(expr.render(by.collaborations.def.slices.where, { record: { type: 'folder', has_collaborations: true } }), true);
  assert.equal(expr.render(by.collaborations.def.slices.where, { record: { type: 'folder', has_collaborations: false } }), false);
  const row = by.events.toRow({ event_id: 'e1', created_at: '2025-01-01T00:00:00-08:00', event_type: 'UPLOAD', source: { item_type: 'file', item_id: '9', item_name: 'a.pdf' }, created_by: { id: '1', login: 'a@b' } }, {});
  assert.deepEqual([row.created_at, row.source_type, row.source_id, row.source_name, row.created_by_login], ['2025-01-01T08:00:00.000Z', 'file', '9', 'a.pdf', 'a@b']);
});

test('settings: client credentials need the ID, secret and subject; a developer token needs the token; secrets are secret', async () => {
  const s = source();
  for (const [cfg, msg] of [
    [{ client_id: 'c', client_secret: 's' }, /enterprise or user ID/],
    [{ auth_type: 'client_credentials', client_id: 'c', subject_id: '1' }, /client secret/],
    [{ auth_type: 'developer_token' }, /developer token/],
  ]) {
    const [ok, message] = await s.checkConnection(cfg).catch((e) => [false, e.message]);
    assert.equal(ok, false);
    assert.match(message, msg);
  }
  for (const k of ['client_secret', 'developer_token']) assert.equal(definition.spec.properties[k].secret, true);
  const cc = definition.requester.auth.cases.client_credentials;
  assert.equal(cc.tokenUrl, 'https://api.box.com/oauth2/token');
  assert.deepEqual(expr.renderDeep(cc.extra, { config: { subject_id: ' 42 ' } }), { box_subject_type: 'enterprise', box_subject_id: '42' });
});

test('Test source: a developer token and a user subject sign in; a bad subject and an expired token are reported', async () => {
  await withApi(async (api) => {
    const s = source();
    assert.deepEqual(await s.checkConnection({ auth_type: 'developer_token', developer_token: ` ${api.developerToken} ` }), [true, 'Signed in to Box as User 123 (user123@acme.example, Acme Inc.).']);
    assert.deepEqual(await s.checkConnection({ client_id: api.clientId, client_secret: api.clientSecret, subject_type: 'user', subject_id: '20000007' }), [true, 'Signed in to Box as User 7 (user7@acme.example, Acme Inc.).']);
    const [ok1, m1] = await s.checkConnection({ client_id: api.clientId, client_secret: api.clientSecret, subject_id: '999' });
    assert.equal(ok1, false);
    assert.match(m1, /Grant credentials are invalid/);
    const [ok2, m2] = await s.checkConnection({ auth_type: 'developer_token', developer_token: 'expired' });
    assert.equal(ok2, false);
    assert.match(m2, /Box refused the token/);
  });
});

test('a regular user\'s token is refused the admin streams, with Box\'s message', async () => {
  await withApi(async (api) => {
    const users = (await source().streams({ auth_type: 'developer_token', developer_token: api.developerToken })).find((x) => x.name === 'users');
    await assert.rejects(async () => {
      // eslint-disable-next-line no-unused-vars
      for await (const row of users.readRecords({ syncMode: 'full_refresh', streamSlice: {}, streamState: null }));
    }, /Access denied - insufficient permission \(access_denied_insufficient_permissions\)/);
  });
});

test('the connector registers with the core and lists its streams', async () => {
  const coreApi = fakeApi();
  const inlet = core.activate(coreApi);
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', inlet);
  connector.activate(api);
  assert.ok(inlet.listConnectors().some((c) => c.type === 'source-box'));
  const catalog = await coreApi.invoke('inlet:discover', 'source-box', { auth_type: 'developer_token', developer_token: 't' });
  assert.deepEqual(catalog.streams.map((s) => s.name), STREAMS);
  assert.deepEqual(catalog.streams.filter((s) => s.sourceDefinedCursor).map((s) => s.name), ['folder_items', 'events']);
  api.dispose();
  coreApi.dispose();
});

test('without core 0.2.0 the connector says what to install', () => {
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', { apiVersion: 1, registerSource() {} });
  assert.throws(() => connector.activate(api), /0\.2\.0 or later/);
});
