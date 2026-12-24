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
const hooks = require('../hooks');
const definition = require('../connector.json');
const { createProductboardApi, ORIGIN } = require('./recorded/productboardApi');

const source = () => loadConfigSource(path.join(__dirname, '..', 'connector.json'));
const ALL_TYPES = ['product', 'component', 'feature', 'subfeature', 'initiative', 'objective', 'keyResult', 'release', 'releaseGroup', 'user', 'company'];
const config = { api_token: 't', start_date: '2025-01-01', entity_types: ALL_TYPES, lookback_minutes: 10 };
const ENTITY_STREAMS = ['products', 'components', 'features', 'subfeatures', 'initiatives', 'objectives', 'key_results', 'releases', 'release_groups', 'users', 'companies'];
const STREAMS = [...ENTITY_STREAMS, 'notes', 'members', 'teams', 'team_members'];

const varsOf = (cfg) => {
  const scope = { config: cfg, vars: {}, now: new Date().toISOString() };
  for (const [name, template] of Object.entries(definition.vars)) scope.vars[name] = expr.render(template, scope, hooks);
  return scope.vars;
};

const withApi = async (fn) => {
  const api = createProductboardApi();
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

test('sign-in: a bearer API token on API v2; a pasted "Bearer " prefix is dropped; the token is a secret', () => {
  assert.equal(varsOf({ api_token: ' abc ' }).token, 'abc');
  assert.equal(varsOf({ api_token: 'Bearer abc' }).token, 'abc');
  assert.equal(definition.requester.base, 'https://api.productboard.com/v2');
  assert.deepEqual(definition.requester.auth, { type: 'bearer', token: '{{ vars.token }}' });
  assert.equal(definition.requester.headers, undefined, 'v2 takes no X-Version header');
  assert.equal(definition.spec.properties.api_token.secret, true);
  assert.deepEqual(definition.spec.required, ['api_token']);
});

test('error text: the first error\'s title and detail', () => {
  const [both, one] = definition.requester.error;
  const body = { id: 'e1', errors: [{ code: 'request.invalid', title: 'Invalid request', detail: 'Unknown entity type: objective' }] };
  assert.equal(expr.render(both, { response: body }), 'Invalid request: Unknown entity type: objective');
  assert.equal(expr.render(one, { response: { errors: [{ title: 'Forbidden' }] } }), 'Forbidden');
});

test('hooks: the search body, the page cursor and relationship targets', () => {
  assert.deepEqual(hooks.entitySearch('features', '2025-01-01'), { data: { filter: { type: ['feature'], updatedAt: { from: '2025-01-01T00:00:00.000Z' } } } });
  assert.deepEqual(hooks.entitySearch('key_results', '2025-03-04T05:06:07.890Z'), { data: { filter: { type: ['keyResult'], updatedAt: { from: '2025-03-04T05:06:07.890Z' } } } });
  assert.deepEqual(hooks.entitySearch('release_groups', null), { data: { filter: { type: ['releaseGroup'] } } }, 'no start: every entity, no null in the filter');
  assert.throws(() => hooks.entitySearch('notes', null), /No Productboard entity type/);
  assert.equal(hooks.pageCursor('https://api.productboard.com/v2/notes?updatedFrom=2025-01-01T00%3A00%3A00Z&pageCursor=eyJvIjoxMDB9%3D%3D'), 'eyJvIjoxMDB9==', 'the cursor is taken decoded, so it is not encoded twice');
  assert.equal(hooks.pageCursor('/v2/members?pageCursor=abc'), 'abc');
  assert.equal(hooks.pageCursor(null), null);
  assert.equal(hooks.pageCursor('https://api.productboard.com/v2/notes'), null);
  const rels = { data: [{ type: 'link', target: { id: 'i1', type: 'initiative' } }, { type: 'parent', target: { id: 'c1', type: 'component' } }], links: { next: null } };
  assert.equal(hooks.related(rels, 'parent'), 'c1');
  assert.equal(hooks.related(rels, 'parent', 'type'), 'component');
  assert.equal(hooks.related(rels, 'customer'), null);
  assert.equal(hooks.related(undefined, 'parent'), null);
});

test('entity streams: a POST search per type, incremental on updated_at, cursor paging; entity types can be left out', async () => {
  const streams = await source().streams(config);
  assert.deepEqual(streams.map((s) => s.name), STREAMS);
  const features = streams.find((s) => s.name === 'features');
  assert.equal(features.def.request.method, 'POST');
  assert.equal(features.def.request.path, '/entities/search');
  assert.deepEqual(expr.render(features.def.request.json, { stream: { name: 'features' }, start: '2025-01-01' }, hooks), { data: { filter: { type: ['feature'], updatedAt: { from: '2025-01-01T00:00:00.000Z' } } } });
  assert.equal(features.def.request.query.pageCursor, '{{ page.token }}');
  assert.equal(features.def.paginate.type, 'token');
  assert.equal(expr.render(features.def.paginate.token, { response: { links: { next: 'https://api.productboard.com/v2/entities/search?pageCursor=xyz' } } }, hooks), 'xyz');
  assert.equal(expr.render(features.def.paginate.token, { response: { links: { next: null } } }, hooks), null);
  assert.equal(features.def.incremental.cursor, 'updated_at');
  assert.equal(expr.render(features.def.incremental.lookback, { config }), '10m');
  for (const name of ENTITY_STREAMS) assert.equal(streams.find((s) => s.name === name).def.incremental.cursor, 'updated_at', name);
  const some = await source().streams({ ...config, entity_types: ['feature', 'component'] });
  assert.deepEqual(some.map((s) => s.name), ['components', 'features', 'notes', 'members', 'teams', 'team_members']);
  const unset = await source().streams({ api_token: 't' });
  assert.deepEqual(unset.map((s) => s.name), STREAMS, 'every type when the setting is missing');
});

test('notes: updatedFrom from the cursor, the query kept on each page; members with disabled and invited ones', async () => {
  const streams = await source().streams(config);
  const notes = streams.find((s) => s.name === 'notes');
  assert.equal(notes.def.request.path, '/notes');
  assert.equal(expr.render(notes.def.request.query.updatedFrom, { start: '2025-01-01' }), '2025-01-01T00:00:00.000Z');
  assert.equal(expr.render(notes.def.request.query.updatedFrom, { start: null }), null, 'no filter without a start');
  assert.equal(notes.def.incremental.sorted, undefined, 'notes come newest first, so state is saved when the read ends');
  const members = streams.find((s) => s.name === 'members');
  assert.equal(members.def.request.query.includeDisabled, true);
  assert.equal(members.def.request.query.includeInvitationPending, true);
  assert.equal(members.def.incremental, undefined);
  const tm = streams.find((s) => s.name === 'team_members');
  assert.deepEqual(tm.def.slices, { type: 'parent', stream: 'teams' });
  assert.deepEqual(tm.def.primaryKey, ['team_id', 'member_id']);
});

test('rows: fields, parent, timeframe, custom fields; note content or conversation and customer', async () => {
  const streams = await source().streams(config);
  const features = streams.find((s) => s.name === 'features');
  const f = features.toRow({
    id: 'f1',
    type: 'feature',
    fields: { name: 'Export', status: { id: 's1', name: 'Planned' }, owner: { id: 'm1', email: 'a@example.com' }, timeframe: { startDate: '2026-01-01', endDate: '2026-03-31', granularity: 'quarter' }, workProgress: { value: 40, mode: 'manual' }, health: { status: 'atRisk' }, archived: false, 'c0ffee00-0000-4000-a000-000000000001': 5 },
    relationships: { data: [{ type: 'link', target: { id: 'i1', type: 'initiative' } }, { type: 'parent', target: { id: 'c1', type: 'component' } }], links: { next: null } },
    links: { self: 'x', html: 'https://acme.productboard.com/entity-detail/f1' },
    createdAt: '2025-01-01T00:00:00Z',
    updatedAt: '2025-02-01T00:00:00Z',
  }, {});
  assert.deepEqual([f.name, f.status_name, f.owner_email, f.timeframe_start_date, f.timeframe_granularity, f.work_progress, f.health_status, f.parent_id, f.parent_type], ['Export', 'Planned', 'a@example.com', '2026-01-01', 'quarter', 40, 'atRisk', 'c1', 'component']);
  assert.equal(f.fields['c0ffee00-0000-4000-a000-000000000001'], 5);
  assert.equal(f.relationships.length, 2);
  assert.equal(f.updated_at, '2025-02-01T00:00:00.000Z');
  const users = streams.find((s) => s.name === 'users');
  assert.equal(users.toRow({ id: 'u1', fields: { email: 'c@example.com' } }, {}).email, 'c@example.com');
  assert.equal('email' in features.toRow({ id: 'f1', fields: {} }, {}), false, 'only users have an email column');
  const notes = streams.find((s) => s.name === 'notes');
  const text = notes.toRow({ id: 'n1', type: 'textNote', fields: { content: '<p>Hi</p>', tags: [{ name: 'x' }] }, relationships: { data: [{ type: 'customer', target: { id: 'u1', type: 'user' } }] } }, {});
  assert.deepEqual([text.content, text.conversation, text.customer_id, text.customer_type], ['<p>Hi</p>', null, 'u1', 'user']);
  const conv = notes.toRow({ id: 'n2', type: 'conversationNote', fields: { content: [{ authorType: 'customer', content: 'Q' }] } }, {});
  assert.deepEqual([conv.content, conv.conversation.length, conv.customer_id], [null, 1, null]);
  const members = streams.find((s) => s.name === 'members');
  assert.deepEqual(members.toRow({ id: 'm1', fields: { role: 'maker', teams: [{ id: 't1', name: 'A' }] } }, {}).teams, ['t1']);
});

test('Test source: signed in, a refused token and a missing token', async () => {
  await withApi(async (api, server) => {
    const ok = await source().check({ api_token: api.token });
    assert.equal(ok.connectionStatus.status, 'SUCCEEDED', ok.connectionStatus.message);
    assert.match(ok.connectionStatus.message, /^Signed in to Productboard: the workspace has 11 entity types \(product, component, feature/);
    assert.equal(server.requests[0].path, '/v2/entities/configurations');
    assert.equal(server.requests[0].headers.authorization, `Bearer ${api.token}`);
    const refused = await source().check({ api_token: 'nope' });
    assert.equal(refused.connectionStatus.status, 'FAILED');
    assert.match(refused.connectionStatus.message, /Productboard refused the API token \(Unauthorized: The access token is invalid or has been revoked\.\)/);
    const none = await source().check({ api_token: '  ' });
    assert.match(none.connectionStatus.message, /Paste a Productboard API token/);
  });
});

test('the recorded API answers like Productboard: one type per search, cursors bound to their filter, newest notes first', () => {
  const api = createProductboardApi();
  const auth = { authorization: `Bearer ${api.token}` };
  const post = (body, q = {}) => api.handler({ method: 'POST', path: '/v2/entities/search', query: new URLSearchParams(q), headers: auth, body });
  const get = (p, q = {}) => api.handler({ method: 'GET', path: `/v2${p}`, query: new URLSearchParams(q), headers: auth });
  assert.equal(post({ data: { filter: { type: ['feature', 'component'] } } }).status, 400);
  const first = post({ data: { filter: { type: ['feature'] } } });
  assert.equal(first.json.data.length, 100);
  const cursor = new URL(first.json.links.next).searchParams.get('pageCursor');
  assert.equal(post({ data: { filter: { type: ['feature'] } } }, { pageCursor: cursor }).json.data.length, 100);
  assert.equal(post({ data: { filter: { type: ['subfeature'] } } }, { pageCursor: cursor }).status, 400, 'a cursor is only good with the same filter');
  const notes = get('/notes', { updatedFrom: '2025-06-01T00:00:00Z' });
  assert.ok(notes.json.data[0].createdAt > notes.json.data[1].createdAt, 'newest first');
  assert.match(notes.json.links.next, /updatedFrom=/);
  assert.equal(get('/notes', { updatedFrom: 'yesterday' }).status, 400);
  assert.equal(get('/members').status, 429, 'the seventh request is rate limited');
  assert.equal(get('/members').json.data.length, 20);
  assert.equal(api.handler({ method: 'GET', path: '/v2/teams', query: new URLSearchParams(), headers: {} }).status, 401);
});

test('the connector registers with the core and lists its streams', async () => {
  const coreApi = fakeApi();
  const inlet = core.activate(coreApi);
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', inlet);
  connector.activate(api);
  assert.ok(inlet.listConnectors().some((c) => c.type === 'source-productboard'));
  const catalog = await coreApi.invoke('inlet:discover', 'source-productboard', config);
  assert.deepEqual(catalog.streams.map((s) => s.name), STREAMS);
  assert.deepEqual(catalog.streams.filter((s) => s.sourceDefinedCursor).map((s) => s.name), [...ENTITY_STREAMS, 'notes']);
  api.dispose();
  coreApi.dispose();
});

test('without core 0.2.0 the connector says what to install', () => {
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', { apiVersion: 1, registerSource() {} });
  assert.throws(() => connector.activate(api), /0\.2\.0 or later/);
});
