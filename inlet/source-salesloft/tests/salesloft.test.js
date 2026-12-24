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
const { createSalesloftApi, ORIGIN } = require('./recorded/salesloftApi');

const source = () => loadConfigSource(path.join(__dirname, '..', 'connector.json'));
const config = { api_key: 'sample-key-for-tests', start_date: '2025-01-01' };
const STREAMS = ['people', 'accounts', 'cadences', 'cadence_memberships', 'calls', 'emails', 'notes', 'users', 'steps', 'person_stages'];
const CHANGED = ['people', 'accounts', 'cadences', 'cadence_memberships', 'calls', 'emails', 'notes'];
const WHOLE = ['users', 'steps', 'person_stages'];

const withApi = async (fn) => {
  const api = createSalesloftApi();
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
  assert.deepEqual(validateDefinition(definition), []);
});

test('sign-in: the API key as a Bearer token, trimmed; the key is a secret', () => {
  assert.deepEqual(definition.requester.auth, { type: 'bearer', token: '{{ vars.api_key }}' });
  assert.equal(expr.render(definition.vars.api_key, { config: { api_key: ' abc ' } }), 'abc');
  assert.equal(expr.render(definition.vars.api_key, { config: {} }), '');
  assert.equal(definition.spec.properties.api_key.secret, true);
  assert.deepEqual(definition.spec.required, ['api_key']);
  assert.equal(definition.requester.base, 'https://api.salesloft.com/v2');
  assert.equal(definition.documentationUrl, 'https://github.com/Nuri1977/rosetta-studio-extensions/tree/main/inlet/source-salesloft');
});

test('error text: error, else the field errors of a 422, else message', () => {
  const [error, errors, message] = definition.requester.error;
  assert.equal(expr.render(error, { response: { error: 'Not Authorized' } }), 'Not Authorized');
  assert.equal(expr.render(errors, { response: { errors: { sort_by: ['is not a valid value'] } } }), '{"sort_by":["is not a valid value"]}');
  assert.equal(expr.render(errors, { response: { error: 'x' } }), null);
  assert.equal(expr.render(message, { response: { message: 'Something went wrong' } }), 'Something went wrong');
});

test('changed streams: oldest change first, 100 to a page, from the start date, then from the last record', async () => {
  const streams = await source().streams(config);
  assert.deepEqual(streams.map((s) => s.name), STREAMS);
  const paths = { people: '/people', accounts: '/accounts', cadences: '/cadences', cadence_memberships: '/cadence_memberships', calls: '/activities/calls', emails: '/activities/emails', notes: '/notes' };
  for (const name of CHANGED) {
    const s = streams.find((x) => x.name === name);
    assert.equal(s.def.request.path, paths[name], name);
    assert.equal(s.def.incremental.cursor, 'updated_at', name);
    assert.equal(s.def.incremental.sorted, true, name);
    assert.equal(s.def.paginate.type, 'token', name);
  }
  const people = streams.find((x) => x.name === 'people');
  assert.deepEqual(expr.renderDeep(people.def.request.query, { page: {}, start: '2025-01-01' }), { per_page: 100, sort_by: 'updated_at', sort_direction: 'ASC', 'updated_at[gte]': '2025-01-01T00:00:00.000Z' });
  assert.equal(expr.render(people.def.request.query['updated_at[gte]'], { page: {}, start: null }), null, 'no start date: all history');
  assert.equal(expr.render(people.def.request.query['updated_at[gte]'], { page: { token: '2025-02-01T10:00:00.123456Z' }, start: '2025-01-01' }), '2025-02-01T10:00:00.123456Z', 'the next page from the last record, to the microsecond');
  assert.equal(people.def.request.query.page, undefined, 'never a page number (Salesloft caps page counts)');
  const list = (n) => Array.from({ length: n }, (_, k) => ({ id: k, updated_at: `2025-01-0${1 + (k % 9)}T00:00:00.000001Z` }));
  assert.equal(expr.render(people.def.paginate.token, { response: { data: list(100) } }), list(100)[99].updated_at);
  assert.equal(expr.render(people.def.paginate.stop, { response: { data: list(100) } }), false);
  assert.equal(expr.render(people.def.paginate.stop, { response: { data: list(99) } }), true);
  assert.equal(expr.render(people.def.paginate.stop, { response: { data: [] } }), true);
  assert.equal(expr.render(people.def.incremental.start, { config }), '2025-01-01');
});

test('users, steps and person stages are read whole, by page number until next_page is empty', async () => {
  const streams = await source().streams(config);
  for (const name of WHOLE) {
    const s = streams.find((x) => x.name === name);
    assert.equal(s.def.incremental, undefined, name);
    assert.equal(s.def.paginate.type, 'page_number', name);
    assert.deepEqual(expr.renderDeep(s.def.request.query, { page: { number: 3 } }), { per_page: 100, page: 3 }, name);
    assert.equal(expr.render(s.def.paginate.stop, { response: { metadata: { paging: { next_page: null } } } }), true, name);
    assert.equal(expr.render(s.def.paginate.stop, { response: { metadata: { paging: { next_page: 4 } } } }), false, name);
  }
});

test('rows: ids of related records, counts, custom fields and recordings kept as JSON', async () => {
  const streams = await source().streams(config);
  const row = (name, record) => streams.find((x) => x.name === name).toRow(record, {});
  const p = row('people', { id: 1, title: 'CEO', account: { id: 5, _href: 'x' }, owner: { id: 2 }, person_stage: null, custom_fields: { Source: 'Webinar' }, counts: { emails_sent: 3 }, extra: 1, updated_at: '2025-01-02T03:04:05.123456Z' });
  assert.deepEqual([p.account_id, p.owner_id, p.person_stage_id, p.custom_fields, p.counts, 'extra' in p], [5, 2, null, { Source: 'Webinar' }, { emails_sent: 3 }, false]);
  const a = row('accounts', { id: 9, counts: { people: 4 }, company_stage: { id: 2 }, account_tier: { id: 1 } });
  assert.deepEqual([a.people_count, a.account_stage_id, a.account_tier_id], [4, 2, 1]);
  const c = row('cadences', { id: 3, counts: { cadence_people: 12, meetings_booked: 2, opportunities_created: 1 } });
  assert.deepEqual([c.people_count, c.meetings_booked, c.opportunities_created], [12, 2, 1]);
  const e = row('emails', { id: 4, counts: { views: 7, clicks: 1, replies: 0, attachments: 0 }, recipient: { id: 1000 }, mailing: { id: 8 } });
  assert.deepEqual([e.views, e.clicks, e.replies, e.recipient_id, e.mailing_id], [7, 1, 0, 1000, 8]);
  const n = row('notes', { id: 5, associated_with: { type: 'account', id: 500 }, call: { id: 20000 } });
  assert.deepEqual([n.associated_type, n.associated_id, n.call_id], ['account', 500, 20000]);
  const call = row('calls', { id: 6, recordings: [{ url: 'u', status: 'completed' }], called_person: { id: 1001 } });
  assert.deepEqual([call.recordings.length, call.called_person_id], [1, 1001]);
  assert.equal(row('users', { id: 1, role: { id: 'Admin' }, team: { id: 7 } }).role_id, 'Admin');
  assert.equal(row('steps', { id: 600, cadence: { id: 300 } }).cadence_id, 300);
});

test('Test source: signed in, a refused key, an empty key', async () => {
  await withApi(async (api, server) => {
    const ok = await source().check({ api_key: ` ${api.apiKey} ` });
    assert.equal(ok.connectionStatus.status, 'SUCCEEDED', ok.connectionStatus.message);
    assert.equal(ok.connectionStatus.message, 'Signed in to Salesloft as User0 Seller0 (user0@rosetta.example.com).');
    assert.equal(server.requests[0].path, '/v2/me');
    assert.equal(server.requests[0].headers.authorization, `Bearer ${api.apiKey}`);
    const refused = await source().check({ api_key: 'wrong-key-for-tests' });
    assert.equal(refused.connectionStatus.status, 'FAILED');
    assert.match(refused.connectionStatus.message, /Salesloft refused the API key \(Not Authorized\)\. Copy it again from Your Applications → API Keys/);
    const empty = await source().check({ api_key: ' ' });
    assert.equal(empty.connectionStatus.status, 'FAILED');
    assert.match(empty.connectionStatus.message, /Paste a Salesloft API key/);
  });
});

test('Test source: a key that may not read the team is named', () => {
  const forbidden = definition.check.errors.find((e) => e.status === 403);
  assert.match(expr.render(forbidden.message, { error: 'Forbidden' }), /Salesloft signed in, but the API key may not read this \(Forbidden\)\. The key reads what the user who made it may see/);
  const refused = definition.check.errors.find((e) => e.status === 401);
  assert.match(expr.render(refused.message, { error: null }), /refused the API key \(unauthorized\)/);
});

test('the recorded API answers like Salesloft: no key refused, bad filters and sorts refused, out-of-range per_page put back', () => {
  const api = createSalesloftApi();
  const req = (p, query = {}) => ({ method: 'GET', path: `/v2${p}`, query: new URLSearchParams(query), headers: { authorization: `Bearer ${api.apiKey}` } });
  assert.equal(api.handler({ ...req('/me'), headers: {} }).status, 401);
  assert.equal(api.handler(req('/people', { 'updated_at[gte]': 'yesterday' })).status, 422);
  assert.equal(api.handler(req('/notes', { sort_by: 'name' })).status, 422);
  const first = api.handler(req('/people', { per_page: '500' })).json;
  assert.equal(first.metadata.paging.per_page, 25);
  assert.ok(first.data[0].updated_at > first.data[1].updated_at, 'newest change first by default');
  const gte = api.handler(req('/people', { 'updated_at[gte]': '2025-03-01T18:07:00.000456Z', sort_by: 'updated_at', sort_direction: 'ASC' })).json.data;
  assert.equal(gte[0].updated_at, '2025-03-01T18:07:00.000456Z', 'compared to the microsecond');
  assert.equal(api.handler(req('/person_stages')).json.data.length, 6);
  assert.equal(api.handler(req('/steps', { per_page: '100', page: '2' })).json.metadata.paging.next_page, null);
  assert.equal(api.handler(req('/users')).status, 429, 'the seventh call is rate limited');
  assert.equal(api.handler(req('/users')).json.metadata.paging.next_page, null);
});

test('the connector registers with the core and lists its streams', async () => {
  const coreApi = fakeApi();
  const inlet = core.activate(coreApi);
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', inlet);
  connector.activate(api);
  assert.ok(inlet.listConnectors().some((c) => c.type === 'source-salesloft'));
  const catalog = await coreApi.invoke('inlet:discover', 'source-salesloft', config);
  assert.deepEqual(catalog.streams.map((s) => s.name), STREAMS);
  assert.deepEqual(catalog.streams.filter((s) => s.sourceDefinedCursor).map((s) => s.name), CHANGED);
  api.dispose();
  coreApi.dispose();
});

test('without core 0.2.0 the connector says what to install', () => {
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', { apiVersion: 1, registerSource() {} });
  assert.throws(() => connector.activate(api), /0\.2\.0 or later/);
});
