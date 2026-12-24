'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { fakeApi } = require('../../core/tests/support/studio');
const { startApi, redirect } = require('../../core/tests/support/apiServer');
const core = require('../../core/main');
const { validateDefinition, loadConfigSource, selectRecords } = require('../../core/lib/declarative');
const expr = require('../../core/lib/expr');
const connector = require('../main');
const hooks = require('../hooks');
const definition = require('../connector.json');
const { createDriftApi, ORIGIN } = require('./recorded/driftApi');

const source = () => loadConfigSource(path.join(__dirname, '..', 'connector.json'));
const config = { access_token: 'sample-key-for-tests', start_date: '2025-01-01', meeting_days_ahead: 90 };
const STREAMS = ['conversations', 'messages', 'contacts', 'accounts', 'users', 'teams', 'playbooks', 'meetings'];
const streamOf = async (name) => (await source().streams(config)).find((s) => s.name === name);

const withApi = async (fn) => {
  const api = createDriftApi();
  const server = await startApi(api.handler);
  redirect({ [ORIGIN]: server });
  try {
    await fn(api, server);
  } finally {
    await server.close();
    delete process.env.INLET_HTTP_REDIRECT;
  }
};

// A `send` like the engine's, answering from a list of canned bodies by path.
const fakeSend = (routes) => {
  const sent = [];
  const send = async (req, local) => {
    const p = expr.render(req.path, local);
    const query = Object.fromEntries(Object.entries(req.query || {}).map(([k, v]) => [k, expr.render(v, local)]).filter(([, v]) => v !== null && v !== undefined));
    sent.push({ path: p, query });
    const answer = routes(p, query);
    if (answer instanceof Error) throw answer;
    return { status: 200, body: answer };
  };
  return { send, sent };
};
const collect = async (gen) => {
  const out = [];
  for await (const x of gen) out.push(x);
  return out;
};

test('the connector config has no problems', () => {
  assert.deepEqual(validateDefinition(definition, { hooks }), []);
  assert.deepEqual(definition.streams.map((s) => s.name), STREAMS);
  assert.equal(definition.requester.base, 'https://driftapi.com');
});

test('sign-in: the access token, trimmed, as a Bearer token; it is a secret', () => {
  assert.deepEqual(definition.requester.auth, { type: 'bearer', token: '{{ vars.token }}' });
  assert.equal(expr.render(definition.vars.token, { config: { access_token: ' abc ' } }), 'abc');
  assert.equal(definition.spec.properties.access_token.secret, true);
  assert.deepEqual(definition.spec.required, ['access_token']);
});

test('error text: Drift\'s error object, or its list of errors', () => {
  const [one, list] = definition.requester.error;
  assert.equal(expr.render(one, { response: { error: { type: 'authentication_error', message: 'Missing proper authorization' } } }), 'Missing proper authorization');
  assert.equal(expr.render(list, { response: { errors: [{ type: 'validation_error', message: 'bad limit', param: 'limit' }, { message: 'bad next' }] } }), 'bad limit; bad next');
});

test('conversations: 50 a page with Drift\'s next cursor, newest change first, stopping past the start', async () => {
  const s = await streamOf('conversations');
  const q = s.def.request.query;
  assert.equal(q.limit, 50);
  assert.equal(expr.render(q.next, { page: { token: '150' } }), '150');
  assert.equal(expr.render(q.next, { page: { token: null } }), null);
  assert.equal(s.def.paginate.type, 'token');
  assert.equal(expr.render(s.def.paginate.token, { response: { pagination: { more: true, next: '50' } } }), '50');
  const stop = (data, start, more = true) => expr.render(s.def.paginate.stop, { start, response: more ? { data, pagination: { more: true, next: 'x' } } : { data } });
  const jan2 = Date.parse('2025-01-02T00:00:00Z');
  const dec31 = Date.parse('2024-12-31T00:00:00Z');
  assert.equal(stop([{ updatedAt: jan2 }, { updatedAt: dec31 }], '2025-01-01'), true);
  assert.equal(stop([{ updatedAt: jan2 }], '2025-01-01'), false);
  assert.equal(stop([{ updatedAt: jan2 }], '2025-01-01', false), true, 'no pagination: the last page');
  assert.ok(!stop([{ updatedAt: 1 }], null));
  const keep = (record, start) => selectRecords({ data: [record] }, s.def.records, { start }, {}, {}).length;
  assert.equal(keep({ updatedAt: dec31 }, '2025-01-01'), 0);
  assert.equal(keep({ updatedAt: Date.parse('2025-01-01T00:00:00Z') }, '2025-01-01'), 1);
  assert.equal(keep({ updatedAt: dec31 }, null), 1);
  assert.deepEqual([s.def.incremental.cursor, s.def.incremental.filter, s.def.dedupe], ['updated_at', true, true]);
});

test('messages and contacts are read by hooks, incremental; the rest full refresh', async () => {
  const streams = await source().streams(config);
  const by = (name) => streams.find((x) => x.name === name);
  assert.equal(by('messages').def.read, 'readMessages');
  assert.equal(by('messages').def.incremental.cursor, 'created_at');
  assert.equal(by('contacts').def.read, 'readContacts');
  assert.equal(by('contacts').def.incremental.cursor, 'last_conversation_at');
  for (const name of ['accounts', 'users', 'teams', 'playbooks', 'meetings']) assert.equal(by(name).def.incremental, undefined, name);
  for (const name of ['users', 'teams', 'playbooks']) assert.equal(by(name).def.paginate, undefined, `${name} come whole`);
  assert.equal(by('playbooks').def.records, '', 'playbooks come as a bare list');
  assert.equal(by('accounts').def.records, 'data.accounts');
  assert.equal(expr.render(by('accounts').def.paginate.url, { response: { data: { next: '/accounts?index=65&size=65' } } }), '/accounts?index=65&size=65');
  assert.equal(expr.render(by('accounts').def.paginate.url, { response: { data: { accounts: [] } } }), null);
});

test('meetings: 7-day windows from 30 days back to the days ahead, in epoch milliseconds', async () => {
  const s = await streamOf('meetings');
  const now = '2026-06-01T00:00:00.000Z';
  assert.equal(expr.render(s.def.slices.from, { now }), '2026-05-02T00:00:00.000Z');
  assert.equal(expr.render(s.def.slices.to, { now, config }), '2026-08-30T00:00:00.000Z');
  assert.equal(expr.render(s.def.slices.to, { now, config: { meeting_days_ahead: 0 } }), now);
  assert.equal(expr.render(s.def.request.query.min_start_time, { slice: { start: now } }), Date.parse(now));
  assert.equal(s.def.request.query.limit, 1000);
  assert.deepEqual(s.def.primaryKey, 'slug');
});

test('readMessages: the messages of the conversations changed since the start, made since then, every page', async () => {
  const start = '2025-01-01T00:00:00.000Z';
  const t = Date.parse(start);
  const { send, sent } = fakeSend((p, q) => {
    if (p === '/conversations/list') {
      if (!q.next) return { data: [{ id: 1, updatedAt: t + 5000 }, { id: 2, updatedAt: t + 4000 }], pagination: { more: true, next: '2' } };
      return { data: [{ id: 3, updatedAt: t + 1000 }, { id: 4, updatedAt: t - 1000 }], pagination: { more: true, next: '4' } };
    }
    if (p === '/conversations/1/messages') return q.next ? { data: { messages: [{ id: 12, createdAt: t + 10 }] } } : { data: { messages: [{ id: 11, createdAt: t - 10 }] }, pagination: { more: true, next: '50' } };
    if (p === '/conversations/2/messages') return { data: { messages: [] } };
    if (p === '/conversations/3/messages') return { data: { messages: [{ id: 31, createdAt: t + 20, conversationId: 3 }] } };
    throw new Error(`unexpected ${p}`);
  });
  const rows = await collect(hooks.readMessages({ start, send }));
  assert.deepEqual(rows.map((r) => [r.id, r.conversationId]), [[12, 1], [31, 3]]);
  assert.ok(!sent.some((r) => r.path === '/conversations/4/messages'), 'conversation 4 is older than the start');
  assert.deepEqual(sent.filter((r) => r.path === '/conversations/list').map((r) => r.query.next ?? null), [null, '2'], 'the list stops at the page that reaches past the start');
  const all = await collect(hooks.readMessages({ start: null, send: fakeSend((p, q) => (p === '/conversations/list' ? { data: [{ id: 1, updatedAt: 1 }] } : { data: { messages: [{ id: 9, createdAt: 1 }] } })).send }));
  assert.deepEqual(all.map((r) => r.id), [9], 'without a start, everything');
});

test('readContacts: each contact once, with its newest conversation\'s time; a gone contact skipped', async () => {
  const { send, sent } = fakeSend((p) => {
    if (p === '/conversations/list') return { data: [{ id: 1, contactId: 10, updatedAt: 3000 }, { id: 2, contactId: 11, updatedAt: 2000 }, { id: 3, contactId: 10, updatedAt: 1000 }, { id: 4, updatedAt: 500 }] };
    if (p === '/contacts/11') return Object.assign(new Error('Contact not found'), { status: 404 });
    return { data: { id: 10, createdAt: 5, attributes: { email: 'a@example.com' } } };
  });
  const rows = await collect(hooks.readContacts({ start: null, send }));
  assert.deepEqual(rows, [{ id: 10, createdAt: 5, attributes: { email: 'a@example.com' }, lastConversationAt: 3000 }]);
  assert.deepEqual(sent.filter((r) => r.path.startsWith('/contacts/')).map((r) => r.path), ['/contacts/10', '/contacts/11']);
  const failing = fakeSend((p) => (p === '/conversations/list' ? { data: [{ id: 1, contactId: 10, updatedAt: 1 }] } : Object.assign(new Error('boom'), { status: 500 })));
  await assert.rejects(collect(hooks.readContacts({ start: null, send: failing.send })), /boom/);
});

test('rows: times from epoch milliseconds, the author flattened, contact attributes kept whole', async () => {
  const m = (await streamOf('messages')).toRow({ id: 5, conversationId: 7, author: { type: 'user', id: 3, bot: false }, type: 'chat', createdAt: 1686303243241, extra: 1 }, {});
  assert.deepEqual([m.id, m.conversation_id, m.author_type, m.author_id, m.author_bot, m.created_at], [5, 7, 'user', 3, false, '2023-06-09T09:34:03.241Z']);
  assert.equal('extra' in m, false);
  const c = (await streamOf('contacts')).toRow({ id: 9, createdAt: 1617825403810, attributes: { email: 'b@example.com', externalId: 'x1', tags: [], custom_thing: 'y', last_active: 1617826661680 }, lastConversationAt: 1617826661680 }, {});
  assert.deepEqual([c.email, c.external_id, c.attributes.custom_thing, c.last_active, c.last_conversation_at], ['b@example.com', 'x1', 'y', '2021-04-07T20:17:41.680Z', '2021-04-07T20:17:41.680Z']);
  const a = (await streamOf('accounts')).toRow({ accountId: '1_x.com', ownerId: 21965, createDateTime: 1531159572668, customProperties: [{ name: 'n', value: 1 }] }, {});
  assert.deepEqual([a.account_id, a.owner_id, a.created_at, a.custom_properties[0].value], ['1_x.com', 21965, '2018-07-09T18:06:12.668Z', 1]);
});

test('Test source: signed in, a refused token, an empty token', async () => {
  await withApi(async (api, server) => {
    const ok = await source().check({ access_token: api.token });
    assert.equal(ok.connectionStatus.status, 'SUCCEEDED', ok.connectionStatus.message);
    assert.equal(ok.connectionStatus.message, 'Signed in to Drift, organization 1000; the token can read 12 users.');
    assert.equal(server.requests[0].path, '/users/list');
    assert.equal(server.requests[0].headers.authorization, `Bearer ${api.token}`);
    const refused = await source().check({ access_token: 'nope' });
    assert.equal(refused.connectionStatus.status, 'FAILED');
    assert.match(refused.connectionStatus.message, /Drift refused the access token or it may not read users \(Missing proper authorization\)/);
    const empty = await source().check({ access_token: ' ' });
    assert.match(empty.connectionStatus.message, /Paste the access token of your Drift app/);
  });
});

test('Test source: a 401 is named too', () => {
  const rule = definition.check.errors.find((e) => e.status === 401);
  assert.equal(expr.render(rule.message, { error: 'Token expired' }), 'Drift refused the access token (Token expired). Copy it again from your app at dev.drift.com, or install the app to Drift again for a new one.');
});

test('the recorded API answers like Drift: limit at most 50, meetings need both times, a bare playbook list', () => {
  const api = createDriftApi();
  const req = (p, q = {}) => ({ method: 'GET', path: p, query: new URLSearchParams(q), headers: { authorization: `Bearer ${api.token}` } });
  assert.equal(api.handler(req('/conversations/list', { limit: '100' })).status, 400);
  const first = api.handler(req('/conversations/list', { limit: '50' })).json;
  assert.deepEqual(first.pagination, { more: true, next: '50' });
  assert.ok(first.data[0].updatedAt >= first.data[1].updatedAt, 'most recently updated first');
  assert.equal(api.handler(req('/users/meetings/org', { min_start_time: '1' })).status, 400);
  assert.ok(Array.isArray(api.handler(req('/playbooks/list')).json));
  assert.equal(api.handler(req('/contacts/900119')).status, 404);
  for (let i = 0; i < 3; i += 1) api.handler(req('/users/list'));
  assert.equal(api.handler(req('/users/list')).status, 429, 'the ninth call is rate limited');
  assert.equal(api.handler({ ...req('/users/list'), headers: {} }).status, 403);
});

test('the connector registers with the core and lists its streams', async () => {
  const coreApi = fakeApi();
  const inlet = core.activate(coreApi);
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', inlet);
  connector.activate(api);
  assert.ok(inlet.listConnectors().some((c) => c.type === 'source-drift'));
  const catalog = await coreApi.invoke('inlet:discover', 'source-drift', config);
  assert.deepEqual(catalog.streams.map((s) => s.name), STREAMS);
  assert.deepEqual(catalog.streams.filter((s) => s.sourceDefinedCursor).map((s) => s.name), ['conversations', 'messages', 'contacts']);
  api.dispose();
  coreApi.dispose();
});

test('without core 0.2.0 the connector says what to install', () => {
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', { apiVersion: 1, registerSource() {} });
  assert.throws(() => connector.activate(api), /0\.2\.0 or later/);
});
