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
const { createBasecampApi, API, LAUNCHPAD } = require('./recorded/basecampApi');

const source = () => loadConfigSource(path.join(__dirname, '..', 'connector.json'), { hooks });
const config = { account_id: '999999999', auth_type: 'oauth', client_id: 'c', client_secret: 's', refresh_token: 'r', start_date: '2025-01-01' };
const STREAMS = ['projects', 'people', 'todolists', 'todos', 'messages', 'comments', 'documents', 'uploads', 'schedule_entries', 'card_table_cards', 'checkin_answers'];

// The connector's vars for a config, worked out in order as the engine does.
const varsOf = (cfg) => {
  const scope = { config: cfg, vars: {} };
  for (const [name, template] of Object.entries(definition.vars)) scope.vars[name] = expr.render(template, scope);
  return scope.vars;
};

const withApi = async (fn) => {
  const api = createBasecampApi();
  const server = await startApi(api.api);
  const launchpad = await startApi(api.launchpad);
  redirect({ [API]: server, [LAUNCHPAD]: launchpad });
  try {
    await fn(api, server);
  } finally {
    await server.close();
    await launchpad.close();
    delete process.env.INLET_HTTP_REDIRECT;
  }
};

test('the connector config has no problems', () => {
  assert.deepEqual(validateDefinition(definition, { hooks }), []);
});

test('the account ID: the number alone, or the address of a signed-in page', () => {
  for (const [account, want] of [
    ['999999999', '999999999'],
    [' 999999999 ', '999999999'],
    ['https://3.basecamp.com/999999999/projects', '999999999'],
    ['https://app.basecamp.com/999999999', '999999999'],
    ['https://3.basecampapi.com/999999999/projects.json', '999999999'],
  ]) assert.equal(varsOf({ account_id: account }).account, want, account);
  assert.equal(varsOf({ account_id: 'honcho' }).account, null);
  assert.equal(varsOf({}).account, null);
  assert.equal(definition.requester.base, 'https://3.basecampapi.com/{{ vars.account }}');
});

test('User-Agent: the app and the contact, or this source\'s documentation when empty', () => {
  assert.equal(definition.requester.headers['User-Agent'], 'Rosetta Inlet ({{ vars.contact }})');
  assert.equal(varsOf({ contact: ' me@example.com ' }).contact, 'me@example.com');
  assert.equal(varsOf({}).contact, 'https://github.com/Nuri1977/rosetta-studio-extensions');
});

test('project IDs: commas, spaces dropped; anything else is a settings problem', async () => {
  assert.equal(varsOf({ project_ids: ' 1, 2 ' }).buckets, '1,2');
  assert.equal(varsOf({ project_ids: '' }).buckets, null);
  const [ok, message] = await source().checkConnection({ ...config, project_ids: 'abc' }).catch((e) => [false, e.message]);
  assert.equal(ok, false);
  assert.match(message, /Project IDs are numbers/);
});

test('sign-in: OAuth through the hook, or a pasted token; each needs its fields', async () => {
  assert.deepEqual(Object.keys(definition.requester.auth.cases), ['oauth', 'access_token']);
  assert.deepEqual(definition.requester.auth.cases.oauth, { type: 'hook', name: 'basecampAuth' });
  for (const k of ['client_secret', 'refresh_token', 'access_token']) assert.equal(definition.spec.properties[k].secret, true, k);
  for (const [cfg, want] of [
    [{ ...config, refresh_token: '' }, /OAuth needs the client ID and secret/],
    [{ account_id: '1', auth_type: 'access_token' }, /Paste an access token/],
    [{ ...config, account_id: 'x' }, /account ID is the number/],
  ]) {
    const [ok, message] = await source().checkConnection(cfg).catch((e) => [false, e.message]); // eslint-disable-line no-await-in-loop
    assert.equal(ok, false);
    assert.match(message, want);
  }
});

test('the sign-in asks Launchpad, keeps a replaced refresh token and uses it next time', async () => {
  const issued = ['r0'];
  const http = {
    request: async ({ url, form }) => {
      assert.equal(url, 'https://launchpad.37signals.com/authorization/token');
      assert.deepEqual([form.grant_type, form.client_id, form.client_secret], ['refresh_token', 'c', 's']);
      if (form.refresh_token !== issued[issued.length - 1]) {
        const e = new Error('invalid_grant');
        e.status = 400;
        e.body = { error: 'invalid_grant' };
        throw e;
      }
      issued.push(`r${issued.length}`);
      return { body: { access_token: `a${issued.length}`, refresh_token: issued[issued.length - 1], expires_in: 1209600, token_type: 'Bearer' } };
    },
  };
  const cfg = { client_id: ' c ', client_secret: 's', refresh_token: 'r0' };
  hooks.useKeystore(null);
  assert.deepEqual(await hooks.basecampAuth({ config: cfg }, { http }), { headers: { authorization: 'Bearer a2' } });
  assert.deepEqual(await hooks.basecampAuth({ config: cfg }, { http }), { headers: { authorization: 'Bearer a2' } }, 'the access token is kept while it lasts');
  hooks.forgetAccessTokens();
  assert.deepEqual(await hooks.basecampAuth({ config: cfg }, { http }), { headers: { authorization: 'Bearer a3' } }, 'signed in with the kept refresh token');
  hooks.forgetAccessTokens();
  await assert.rejects(hooks.basecampAuth({ config: { ...cfg, refresh_token: 'r-old' } }, { http }), (e) => e.failureType === 'config_error' && /paste the new refresh token/.test(e.message));
});

test('the sign-in keeps the refresh token in Studio\'s keystore when there is one', async () => {
  const saved = new Map();
  hooks.useKeystore({ getCredential: async (k) => saved.get(k), setCredential: async (k, v) => saved.set(k, v) });
  const http = { request: async () => ({ body: { access_token: 'a', refresh_token: 'r-new', expires_in: 1209600 } }) };
  await hooks.basecampAuth({ config: { client_id: 'k', client_secret: 's', refresh_token: 'r' } }, { http });
  assert.deepEqual([...saved.values()], ['r-new']);
  assert.match([...saved.keys()][0], /^inlet-basecamp-[0-9a-f]{32}$/);
  hooks.useKeystore(null);
  hooks.forgetAccessTokens();
});

test('recordings: newest change first, only what changed since the cursor, stopping at the first page that reaches past it', async () => {
  const streams = await source().streams(config);
  assert.deepEqual(streams.map((s) => s.name), STREAMS);
  const todos = streams.find((s) => s.name === 'todos');
  const q = todos.def.request.query;
  assert.deepEqual([todos.def.request.path, q.type, q.sort, q.direction, q.status], ['/projects/recordings.json', 'Todo', 'updated_at', 'desc', 'active']);
  assert.equal(expr.render(q.bucket, { vars: { buckets: '1,2' } }), '1,2');
  assert.equal(expr.render(q.bucket, { vars: { buckets: null } }), null);
  const where = todos.def.records.where;
  assert.equal(expr.truthy(expr.render(where, { start: '2025-01-01', record: { updated_at: '2024-12-31T23:59:59.000Z' } })), false);
  assert.equal(expr.truthy(expr.render(where, { start: '2025-01-01', record: { updated_at: '2025-01-01T00:00:00.000Z' } })), true, 'the cursor itself is read again');
  assert.equal(expr.truthy(expr.render(where, { start: null, record: { updated_at: '2020-01-01T00:00:00.000Z' } })), true);
  const stop = todos.def.paginate.stop;
  assert.equal(expr.truthy(expr.render(stop, { start: '2025-01-01', response: [{ updated_at: '2025-02-01T00:00:00Z' }, { updated_at: '2024-12-01T00:00:00Z' }] })), true);
  assert.equal(expr.truthy(expr.render(stop, { start: '2025-01-01', response: [{ updated_at: '2025-02-01T00:00:00Z' }] })), false);
  assert.equal(expr.truthy(expr.render(stop, { start: null, response: [{ updated_at: '2024-12-01T00:00:00Z' }] })), false, 'a read from the beginning goes to the last page');
  assert.equal(todos.def.incremental.cursor, 'updated_at');
  assert.deepEqual(streams.filter((s) => s.def.incremental).map((s) => s.name), STREAMS.slice(2));
  const types = Object.fromEntries(streams.slice(2).map((s) => [s.name, s.def.request.query.type]));
  assert.deepEqual(types, { todolists: 'Todolist', todos: 'Todo', messages: 'Message', comments: 'Comment', documents: 'Document', uploads: 'Upload', schedule_entries: 'Schedule::Entry', card_table_cards: 'Kanban::Card', checkin_answers: 'Question::Answer' });
});

test('rows: the project, parent and creator of a recording; assignees as IDs', async () => {
  const streams = await source().streams(config);
  const todos = streams.find((s) => s.name === 'todos');
  const row = todos.toRow({ id: 5, type: 'Todo', title: 'T', content: 'T', completed: false, due_on: '2025-06-30', updated_at: '2025-01-02T03:04:05.000Z', bucket: { id: 9, name: 'P' }, parent: { id: 7, type: 'Todolist', title: 'L' }, creator: { id: 3, name: 'Ann' }, assignees: [{ id: 1 }, { id: 2 }] }, {});
  assert.deepEqual([row.id, row.project_id, row.project_name, row.parent_id, row.parent_type, row.creator_name, row.due_on, row.assignee_ids], [5, 9, 'P', 7, 'Todolist', 'Ann', '2025-06-30', [1, 2]]);
  const cards = streams.find((s) => s.name === 'card_table_cards');
  const c = cards.toRow({ id: 1, parent: { id: 4, title: 'Done', type: 'Kanban::DoneColumn' }, updated_at: '2025-01-01T00:00:00Z' }, {});
  assert.deepEqual([c.column_id, c.column_title, c.assignee_ids], [4, 'Done', []]);
  const projects = streams.find((s) => s.name === 'projects');
  assert.equal(projects.def.slices.type, 'list');
  assert.deepEqual(expr.render(projects.def.slices.values, {}), ['active', 'archived']);
});

test('Test source: signed in with a pasted token; a wrong account and a refused token say why', async () => {
  await withApi(async (api, server) => {
    const pat = { account_id: api.account, auth_type: 'access_token', access_token: ' recorded-basecamp-pat ' };
    assert.deepEqual(await source().checkConnection(pat), [true, 'Signed in to Basecamp account 999999999 as Person 0.']);
    assert.equal(server.requests[0].headers['user-agent'], 'Rosetta Inlet (https://github.com/Nuri1977/rosetta-studio-extensions)');
    const [, wrong] = await source().checkConnection({ ...pat, account_id: '123' }).catch((e) => [false, e.message]);
    assert.match(wrong, /no active Basecamp account 123/);
    const [, refused] = await source().checkConnection({ ...pat, access_token: 'nope' }).catch((e) => [false, e.message]);
    assert.match(refused, /Basecamp refused the token: OAuth token is invalid or expired/);
  });
});

test('the connector registers with the core and lists its streams', async () => {
  const coreApi = fakeApi();
  const inlet = core.activate(coreApi);
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', inlet);
  connector.activate(api);
  assert.ok(inlet.listConnectors().some((c) => c.type === definition.type));
  const catalog = await coreApi.invoke('inlet:discover', 'source-basecamp', config);
  assert.deepEqual(catalog.streams.map((s) => s.name), STREAMS);
  assert.deepEqual(catalog.streams.filter((s) => s.sourceDefinedCursor).map((s) => s.name), STREAMS.slice(2));
  api.dispose();
  coreApi.dispose();
});

test('without core 0.2.0 the connector says what to install', () => {
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', { apiVersion: 1, registerSource() {} });
  assert.throws(() => connector.activate(api), /0\.2\.0 or later/);
});
