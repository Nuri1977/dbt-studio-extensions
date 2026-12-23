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
const { createDropboxApi, ORIGIN } = require('./recorded/dropboxApi');

const source = () => loadConfigSource(path.join(__dirname, '..', 'connector.json'));
const USER_STREAMS = ['account', 'space_usage', 'files', 'shared_links', 'shared_folders', 'file_requests'];
const TEAM_STREAMS = ['team_info', 'team_members', 'team_groups', 'team_events'];

const withApi = async (fn) => {
  const api = createDropboxApi();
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

test('folderPath: the root is empty, other paths start with a slash and do not end with one', () => {
  for (const [given, want] of [[undefined, ''], ['', ''], ['/', ''], [' /Projects/ ', '/Projects'], ['Projects/2025', '/Projects/2025'], ['//a//b/', '/a/b'], ['id:a4ayc_80_OEAAAAAAAAAYa', 'id:a4ayc_80_OEAAAAAAAAAYa'], ['ns:123/x', 'ns:123/x']]) assert.equal(hooks.folderPath(given), want, String(given));
});

test('bodies: the route\'s arguments on the first page, the cursor alone on the next', () => {
  assert.deepEqual(hooks.listFolderBody('/Projects/', null), { path: '/Projects', recursive: true, include_deleted: false, include_has_explicit_shared_members: true, include_mounted_folders: true, include_non_downloadable_files: true, limit: 2000 });
  assert.deepEqual(hooks.listFolderBody('/x', 'c1'), { cursor: 'c1' });
  assert.deepEqual(hooks.cursorBody(null), {});
  assert.deepEqual(hooks.cursorBody('c2'), { cursor: 'c2' });
  assert.deepEqual(hooks.limitBody(1000, null), { limit: 1000 });
  assert.deepEqual(hooks.limitBody(1000, 'c3'), { cursor: 'c3' });
  assert.deepEqual(hooks.membersBody(null), { limit: 1000, include_removed: true });
  assert.deepEqual(hooks.membersBody('c4'), { cursor: 'c4' });
});

test('eventsBody: from the start (inclusive) to the sync\'s start, in Dropbox\'s time format', () => {
  assert.deepEqual(hooks.eventsBody('2025-01-01', '2026-12-23T10:00:00.123Z', null), { limit: 1000, time: { start_time: '2025-01-01T00:00:00Z', end_time: '2026-12-23T10:00:00Z' } });
  assert.deepEqual(hooks.eventsBody('2025-04-04T17:15:00.000Z', '2026-12-23T10:00:00Z', null).time.start_time, '2025-04-04T17:15:00Z');
  assert.deepEqual(hooks.eventsBody(null, '2026-12-23T10:00:00Z', null), { limit: 1000, time: { end_time: '2026-12-23T10:00:00Z' } });
  assert.deepEqual(hooks.eventsBody('2025-01-01', '2026-12-23T10:00:00Z', 'c5'), { cursor: 'c5' });
  assert.equal(hooks.dropboxTime('nope'), null);
});

test('eventKey: the same event (keys in any order) gives the same key; another event another', () => {
  const a = { timestamp: '2025-01-01T00:00:00Z', event_type: { '.tag': 'login_success', description: 'Signed in' }, actor: { '.tag': 'user' } };
  const b = { actor: { '.tag': 'user' }, event_type: { description: 'Signed in', '.tag': 'login_success' }, timestamp: '2025-01-01T00:00:00Z' };
  assert.equal(hooks.eventKey(a), hooks.eventKey(b));
  assert.equal(hooks.eventKey(a).length, 40);
  assert.notEqual(hooks.eventKey(a), hooks.eventKey({ ...a, timestamp: '2025-01-01T00:00:01Z' }));
});

test('streams: a user app reads its own streams; a team app the team streams, and the member streams with a member ID', async () => {
  const s = source();
  assert.deepEqual((await s.streams({ auth_type: 'access_token', access_token: 't' })).map((x) => x.name), USER_STREAMS);
  assert.deepEqual((await s.streams({ auth_type: 'access_token', access_token: 't', account_type: 'team' })).map((x) => x.name), TEAM_STREAMS);
  assert.deepEqual((await s.streams({ auth_type: 'access_token', access_token: 't', account_type: 'team', team_member_id: ' ' })).map((x) => x.name), TEAM_STREAMS);
  assert.deepEqual((await s.streams({ auth_type: 'access_token', access_token: 't', account_type: 'team', team_member_id: 'dbmid:1' })).map((x) => x.name), [...USER_STREAMS, ...TEAM_STREAMS]);
  // A member ID typed for a user app is not sent.
  assert.equal(expr.render(definition.vars.member, { config: { account_type: 'user', team_member_id: 'dbmid:1' } }), null);
});

test('rows: a file and a folder; union kinds from ".tag"', async () => {
  const files = (await source().streams({ auth_type: 'access_token', access_token: 't' })).find((x) => x.name === 'files');
  const row = files.toRow({ '.tag': 'file', id: 'id:1', name: 'a.pdf', path_display: '/A/a.pdf', size: 10, server_modified: '2025-01-01T01:00:00Z', sharing_info: { read_only: true, parent_shared_folder_id: '84', modified_by: 'dbid:x' } }, {});
  assert.deepEqual([row.type, row.size, row.server_modified, row.parent_shared_folder_id, row.read_only, row.modified_by], ['file', 10, '2025-01-01T01:00:00.000Z', '84', true, 'dbid:x']);
  const folder = files.toRow({ '.tag': 'folder', id: 'id:2', name: 'A', sharing_info: { read_only: false, shared_folder_id: '84' } }, {});
  assert.deepEqual([folder.type, folder.server_modified, folder.shared_folder_id], ['folder', null, '84']);
  assert.deepEqual(files.def.incremental, { cursor: 'server_modified', start: '{{ config.start_date }}', filter: true });
});

test('settings: OAuth needs the key, secret and refresh token; access_token needs the token; secrets are secret', async () => {
  const s = source();
  for (const [cfg, msg] of [
    [{ auth_type: 'oauth', app_key: 'k', app_secret: 's' }, /refresh token/],
    [{ app_key: 'k', refresh_token: 'r' }, /app secret/],
    [{ auth_type: 'access_token', access_token: '  ' }, /access token generated/],
  ]) {
    const [ok, message] = await s.checkConnection(cfg).catch((e) => [false, e.message]);
    assert.equal(ok, false);
    assert.match(message, msg);
  }
  for (const k of ['app_secret', 'refresh_token', 'access_token']) assert.equal(definition.spec.properties[k].secret, true);
  assert.equal(definition.requester.auth.cases.oauth.tokenUrl, 'https://api.dropboxapi.com/oauth2/token');
});

test('Test source: a user app signs in; a team app set to user, or a user app set to team, is told which to pick', async () => {
  await withApi(async (api) => {
    const s = source();
    const user = { auth_type: 'oauth', app_key: api.appKey, app_secret: api.appSecret, refresh_token: api.userRefresh };
    assert.deepEqual(await s.checkConnection(user), [true, 'Signed in to Dropbox as Franz Ferdinand (Personal) (franz@acme.example).']);
    const [ok1, m1] = await s.checkConnection({ ...user, account_type: 'team' });
    assert.equal(ok1, false);
    assert.match(m1, /not a team app.*Set Account to team for a team-scoped app/);
    const [ok2, m2] = await s.checkConnection({ ...user, refresh_token: api.teamRefresh });
    assert.equal(ok2, false);
    assert.match(m2, /whole team.*Set Account to team/);
    const [ok3, m3] = await s.checkConnection({ ...user, app_secret: 'wrong' });
    assert.equal(ok3, false);
    assert.match(m3, /Invalid client_id or client_secret/);
    const [ok4, m4] = await s.checkConnection({ auth_type: 'access_token', access_token: 'sl.expired' });
    assert.equal(ok4, false);
    assert.match(m4, /refused the access token \(invalid_access_token/);
  });
});

test('the connector registers with the core and lists its streams', async () => {
  const coreApi = fakeApi();
  const inlet = core.activate(coreApi);
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', inlet);
  connector.activate(api);
  assert.ok(inlet.listConnectors().some((c) => c.type === 'source-dropbox'));
  const catalog = await coreApi.invoke('inlet:discover', 'source-dropbox', { auth_type: 'access_token', access_token: 't', account_type: 'team', team_member_id: 'dbmid:1' });
  assert.deepEqual(catalog.streams.map((s) => s.name), [...USER_STREAMS, ...TEAM_STREAMS]);
  assert.deepEqual(catalog.streams.filter((s) => s.sourceDefinedCursor).map((s) => s.name), ['files', 'team_events']);
  api.dispose();
  coreApi.dispose();
});

test('without core 0.2.0 the connector says what to install', () => {
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', { apiVersion: 1, registerSource() {} });
  assert.throws(() => connector.activate(api), /0\.2\.0 or later/);
});
