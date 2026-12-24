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
const { createAttioApi, ORIGIN } = require('./recorded/attioApi');

const source = () => loadConfigSource(path.join(__dirname, '..', 'connector.json'));
const config = { access_token: 'sample-token-for-tests', include_deals: true, other_objects: '' };
const STREAMS = ['workspace_members', 'objects', 'lists', 'people', 'companies', 'deals', 'list_entries', 'notes', 'tasks'];

const withApi = async (fn) => {
  const api = createAttioApi();
  const server = await startApi(api.handler);
  redirect({ [ORIGIN]: server });
  try {
    await fn(api, server);
  } finally {
    await server.close();
    delete process.env.INLET_HTTP_REDIRECT;
  }
};

const v = (fields, type) => ({ active_from: '2025-01-01T00:00:00.000000000Z', active_until: null, created_by_actor: { type: 'workspace-member', id: 'm1' }, ...fields, attribute_type: type });

test('the connector config has no problems', () => {
  assert.deepEqual(validateDefinition(definition), []);
});

test('sign-in: a Bearer access token, trimmed; the token is a secret', () => {
  assert.deepEqual(definition.requester.auth, { type: 'bearer', token: '{{ vars.token }}' });
  assert.equal(expr.render(definition.vars.token, { config: { access_token: ' abc ' } }), 'abc');
  assert.equal(definition.spec.properties.access_token.secret, true);
  assert.equal(definition.requester.base, 'https://api.attio.com/v2');
});

test('custom objects: slugs from a comma list, spaces and empty parts dropped', () => {
  const objects = (text) => expr.render(definition.vars.other_objects, { config: { other_objects: text } });
  assert.deepEqual(objects(' Partners, ,investors '), ['partners', 'investors']);
  assert.deepEqual(objects(''), []);
  assert.deepEqual(expr.render(definition.vars.other_objects, { config: {} }), []);
});

test('error text: Attio\'s message', () => {
  const [message] = definition.requester.error;
  assert.equal(expr.render(message, { response: { status_code: 404, type: 'invalid_request_error', code: 'not_found', message: 'Object with slug/ID "deals" not found.' } }), 'Object with slug/ID "deals" not found.');
  assert.equal(expr.render(message, { response: {} }), null);
});

test('streams: records and entries paged 500 at a time with offset in the JSON body; notes 50 and tasks 500 in the query; all full refresh', async () => {
  const streams = await source().streams(config);
  assert.deepEqual(streams.map((s) => s.name), STREAMS);
  for (const name of ['people', 'companies', 'deals', 'list_entries']) {
    const s = streams.find((x) => x.name === name);
    assert.equal(s.def.request.method, 'POST', name);
    assert.equal(s.def.request.json.limit, 500);
    assert.equal(expr.render(s.def.request.json.offset, { page: { offset: 1000 } }), 1000);
    assert.deepEqual(s.def.paginate, { type: 'offset', size: 500 });
  }
  assert.equal(streams.find((x) => x.name === 'people').def.request.path, '/objects/people/records/query');
  const entries = streams.find((x) => x.name === 'list_entries');
  assert.deepEqual(entries.def.slices, { type: 'parent', stream: 'lists' });
  assert.equal(expr.render(entries.def.request.path, { slice: { parent: { list_id: 'L1' } } }), '/lists/L1/entries/query');
  const notes = streams.find((x) => x.name === 'notes');
  assert.equal(notes.def.request.query.limit, 50);
  assert.deepEqual(notes.def.paginate, { type: 'offset', size: 50 });
  const tasks = streams.find((x) => x.name === 'tasks');
  assert.equal(tasks.def.request.query.sort, 'created_at:asc');
  assert.equal(tasks.def.request.query.limit, 500);
  for (const s of streams) assert.equal(s.def.incremental, undefined, `${s.name}: Attio has no filter on when a record changed`);
  for (const name of ['workspace_members', 'objects', 'lists']) assert.equal(streams.find((x) => x.name === name).def.paginate, undefined, `${name} comes whole`);
});

test('deals can be switched off; custom objects add a stream sliced by slug', async () => {
  assert.deepEqual((await source().streams({ ...config, include_deals: false })).map((s) => s.name), STREAMS.filter((n) => n !== 'deals'));
  assert.deepEqual((await source().streams({ access_token: 'x' })).map((s) => s.name), STREAMS, 'deals by default');
  const streams = await source().streams({ ...config, other_objects: 'partners' });
  assert.deepEqual(streams.map((s) => s.name), [...STREAMS, 'custom_object_records']);
  const custom = streams.find((s) => s.name === 'custom_object_records');
  assert.equal(expr.render(custom.def.request.path, { slice: { value: 'partners' } }), '/objects/partners/records/query');
  assert.deepEqual(custom.pk, ['object', 'record_id']);
});

test('rows: attribute values flattened into columns, all values kept as JSON', async () => {
  const streams = await source().streams({ ...config, other_objects: 'partners' });
  const person = {
    id: { workspace_id: 'w', object_id: 'o', record_id: 'r1' },
    created_at: '2025-01-01T08:00:00.123456789Z',
    web_url: 'https://app.attio.com/x/person/r1',
    values: {
      name: [v({ first_name: 'Ada', last_name: 'Lovelace', full_name: 'Ada Lovelace' }, 'personal-name')],
      email_addresses: [v({ email_address: 'ada@example.com' }, 'email-address'), v({ email_address: 'a@home.example.com' }, 'email-address')],
      phone_numbers: [],
      job_title: [v({ value: 'Mathematician' }, 'text')],
      company: [v({ target_object: 'companies', target_record_id: 'c1' }, 'record-reference')],
    },
  };
  const p = streams.find((s) => s.name === 'people').toRow(person, {});
  assert.deepEqual([p.record_id, p.name, p.first_name, p.email, p.email_addresses, p.phone_numbers, p.job_title, p.company_record_id, p.description, p.linkedin, p.primary_location], ['r1', 'Ada Lovelace', 'Ada', 'ada@example.com', ['ada@example.com', 'a@home.example.com'], [], 'Mathematician', 'c1', null, null, null]);
  assert.equal(p.created_at, '2025-01-01T08:00:00.123Z');
  assert.equal(p.values.job_title[0].value, 'Mathematician');
  const company = { id: { record_id: 'c1' }, values: { name: [v({ value: 'Acme' }, 'text')], domains: [v({ domain: 'acme.example.com' }, 'domain')], categories: [v({ option: { title: 'B2B' } }, 'select'), v({ option: { title: 'SaaS' } }, 'select')], employee_range: [v({ option: { title: '11-50' } }, 'select')] } };
  const c = streams.find((s) => s.name === 'companies').toRow(company, {});
  assert.deepEqual([c.name, c.domains, c.categories, c.employee_range, c.estimated_arr_usd, c.team_record_ids], ['Acme', ['acme.example.com'], ['B2B', 'SaaS'], '11-50', null, null]);
  const deal = { id: { record_id: 'd1' }, values: { name: [v({ value: 'Big deal' }, 'text')], stage: [v({ status: { title: 'Won 🎉' } }, 'status')], value: [v({ currency_value: 99.5, currency_code: 'USD' }, 'currency')], owner: [v({ referenced_actor_type: 'workspace-member', referenced_actor_id: 'm2' }, 'actor-reference')], associated_people: [v({ target_record_id: 'r1' }, 'record-reference')] } };
  const d = streams.find((s) => s.name === 'deals').toRow(deal, {});
  assert.deepEqual([d.name, d.stage, d.value, d.currency, d.owner_member_id, d.company_record_id, d.people_record_ids], ['Big deal', 'Won 🎉', 99.5, 'USD', 'm2', null, ['r1']]);
  const e = streams.find((s) => s.name === 'list_entries').toRow({ id: { entry_id: 'e1' }, parent_object: 'people', parent_record_id: 'r1', created_at: '2025-01-01T00:00:00Z', entry_values: { stage: [] } }, { slice: { parent: { list_id: 'L1', api_slug: 'hiring' } } });
  assert.deepEqual([e.entry_id, e.list_id, e.list_slug, e.parent_object, e.parent_record_id], ['e1', 'L1', 'hiring', 'people', 'r1']);
  const n = streams.find((s) => s.name === 'notes').toRow({ id: { note_id: 'n1' }, title: 'Call', created_by_actor: { type: 'api-token', id: 't1' } }, {});
  assert.deepEqual([n.note_id, n.title, n.created_by_actor_type, n.created_by_actor_id], ['n1', 'Call', 'api-token', 't1']);
  const t = streams.find((s) => s.name === 'tasks').toRow({ id: { task_id: 't1' }, is_completed: false, completed_at: null, deadline_at: '2025-02-01T00:00:00.000000000Z' }, {});
  assert.deepEqual([t.task_id, t.is_completed, t.completed_at, t.deadline_at], ['t1', false, null, '2025-02-01T00:00:00.000Z']);
  const r = streams.find((s) => s.name === 'custom_object_records').toRow({ id: { object_id: 'o9', record_id: 'x1' }, values: {} }, { slice: { value: 'partners' } });
  assert.deepEqual([r.object, r.object_id, r.record_id], ['partners', 'o9', 'x1']);
});

test('Test source: signed in, an unknown token, a refused token, an empty token', async () => {
  await withApi(async (api, server) => {
    const ok = await source().check({ access_token: api.token });
    assert.equal(ok.connectionStatus.status, 'SUCCEEDED', ok.connectionStatus.message);
    assert.equal(ok.connectionStatus.message, 'Signed in to Attio workspace Rosetta Test (rosetta-test).');
    assert.equal(server.requests[0].path, '/v2/self');
    assert.equal(server.requests[0].headers.authorization, `Bearer ${api.token}`);
    const unknown = await source().check({ access_token: 'nope' });
    assert.equal(unknown.connectionStatus.status, 'FAILED');
    assert.match(unknown.connectionStatus.message, /Attio does not know this access token, or it was revoked/);
    const empty = await source().check({ access_token: ' ' });
    assert.match(empty.connectionStatus.message, /Paste an Attio access token/);
  });
});

test('Test source: a refused token and missing scopes are named; a user token is said', () => {
  const refused = definition.check.errors.find((e) => e.status === 401);
  assert.equal(expr.render(refused.message, { error: 'The access token is invalid or has been revoked.' }), 'Attio refused the access token (The access token is invalid or has been revoked.). Copy it again from Workspace settings → Developers.');
  const forbidden = definition.check.errors.find((e) => e.status === 403);
  assert.match(expr.render(forbidden.message, { error: 'Missing scope note:read' }), /may not read this \(Missing scope note:read\)\. Give it the read scopes/);
  assert.equal(expr.render(definition.check.success, { response: { workspace_name: 'W', workspace_slug: 'w', token_level: 'user' } }), 'Signed in to Attio workspace W (w) with a user token.');
});

test('the recorded API answers like Attio: limits checked, an unknown object is 404, other endpoints refuse an unknown token', () => {
  const api = createAttioApi();
  const headers = { authorization: `Bearer ${api.token}` };
  const call = (method, p, { body, query = {} } = {}) => api.handler({ method, path: `/v2${p}`, query: new URLSearchParams(query), headers, body });
  assert.equal(call('GET', '/notes', { query: { limit: '100' } }).status, 400, 'notes take at most 50');
  assert.equal(call('GET', '/notes').json.data.length, 10, 'ten notes by default');
  assert.equal(call('POST', '/objects/people/records/query', { body: {} }).json.data.length, 500);
  assert.equal(call('POST', '/objects/nope/records/query', { body: {} }).status, 404);
  assert.equal(call('GET', '/tasks', { query: { sort: 'nope' } }).status, 400);
  assert.equal(call('POST', '/lists/hiring/entries/query', { body: { limit: 5 } }).json.data.length, 5);
  assert.equal(call('GET', '/objects').json.data.length, 6);
  assert.equal(call('GET', '/workspace_members').json.data.length, 6);
  const rateLimited = call('GET', '/lists');
  assert.equal(rateLimited.status, 429, 'the ninth call is rate limited');
  assert.ok(Number.isFinite(Date.parse(rateLimited.headers['retry-after'])), 'Retry-After is a date');
  assert.equal(api.handler({ method: 'GET', path: '/v2/lists', query: new URLSearchParams(), headers: {} }).status, 401);
  assert.deepEqual(api.handler({ method: 'GET', path: '/v2/self', query: new URLSearchParams(), headers: {} }).json, { active: false });
});

test('the connector registers with the core and lists its streams', async () => {
  const coreApi = fakeApi();
  const inlet = core.activate(coreApi);
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', inlet);
  connector.activate(api);
  assert.ok(inlet.listConnectors().some((c) => c.type === 'source-attio'));
  const catalog = await coreApi.invoke('inlet:discover', 'source-attio', config);
  assert.deepEqual(catalog.streams.map((s) => s.name), STREAMS);
  assert.deepEqual(catalog.streams.filter((s) => s.supportedSyncModes.includes('incremental')).map((s) => s.name), []);
  api.dispose();
  coreApi.dispose();
});

test('without core 0.2.0 the connector says what to install', () => {
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', { apiVersion: 1, registerSource() {} });
  assert.throws(() => connector.activate(api), /0\.2\.0 or later/);
});
