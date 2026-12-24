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
const { createDelightedApi, ORIGIN } = require('./recorded/delightedApi');

const source = () => loadConfigSource(path.join(__dirname, '..', 'connector.json'));
const config = { api_key: 'k', start_date: '2025-01-01' };
const STREAMS = ['survey_responses', 'people', 'unsubscribes', 'bounces'];
const NOW = '2026-12-23T10:00:00.000Z';
const NOW_UNIX = Date.parse(NOW) / 1000;

const withApi = async (fn) => {
  const api = createDelightedApi();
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

test('sign-in: basic auth with the API key as user name and an empty password; the key is a secret', () => {
  assert.equal(definition.requester.base, 'https://api.delighted.com/v1');
  assert.deepEqual(definition.requester.auth, { type: 'basic', username: '{{ vars.key }}', password: '' });
  assert.equal(expr.render(definition.vars.key, { config: { api_key: ' abc ' } }), 'abc');
  assert.equal(definition.spec.properties.api_key.secret, true);
  assert.deepEqual(definition.spec.required, ['api_key']);
});

test('error text: the message with its errors, else the message', () => {
  const [withErrors, message] = definition.requester.error;
  const body = { status: 422, message: 'Unprocessable Entity', errors: { since: ['must be a Unix timestamp'] } };
  assert.equal(expr.render(withErrors, { response: body }), 'Unprocessable Entity: {"since":["must be a Unix timestamp"]}');
  assert.equal(expr.render(withErrors, { response: { status: 401, message: 'Invalid API key' } }), null);
  assert.equal(expr.render(message, { response: { status: 401, message: 'Invalid API key' } }), 'Invalid API key');
});

test('survey responses: new ones by since (created), changed ones by updated_since, each bounded by now', async () => {
  const streams = await source().streams(config);
  assert.deepEqual(streams.map((s) => s.name), STREAMS);
  const responses = streams.find((s) => s.name === 'survey_responses');
  const { slices, request, paginate, incremental } = responses.def;
  assert.deepEqual(expr.render(slices.values, { start: '2025-01-01' }), ['created', 'updated']);
  assert.deepEqual(expr.render(slices.values, { start: null }), ['created'], 'with no start every response is read once, by creation');
  const q = request.query;
  const created = { start: '2025-01-01', now: NOW, slice: { value: 'created' } };
  const updated = { start: '2025-03-04T05:06:07.000Z', now: NOW, slice: { value: 'updated' } };
  assert.deepEqual([q.since, q.until, q.updated_since, q.updated_until, q.order].map((t) => expr.render(t, created)), [1735689600, NOW_UNIX, null, null, 'asc']);
  assert.deepEqual([q.since, q.until, q.updated_since, q.updated_until, q.order].map((t) => expr.render(t, updated)), [null, null, 1741064767, NOW_UNIX, 'asc:updated_at']);
  assert.equal(expr.render(q.since, { start: null, now: NOW, slice: { value: 'created' } }), null);
  assert.deepEqual(paginate, { type: 'page_number', size: 100 });
  assert.deepEqual(responses.def.request.query.per_page, 100);
  assert.equal(expr.render(responses.def.request.query.page, { page: { number: 3 } }), 3);
  assert.equal(incremental.cursor, 'changed_at');
  assert.equal(responses.def.dedupe, true, 'a response both new and changed is read once');
  const row = responses.toRow({ id: '1', person: '10', survey_type: 'nps', score: 8, comment: 'Fine', created_at: 1722063824, updated_at: null, notes: [], tags: ['a'], person_properties: { plan: 'Pro' }, additional_answers: [] }, {});
  assert.deepEqual([row.person_id, row.score, row.created_at, row.updated_at, row.changed_at, row.tags], ['10', 8, '2024-07-27T07:03:44.000Z', null, '2024-07-27T07:03:44.000Z', ['a']]);
  assert.equal(responses.toRow({ id: '2', created_at: 1722065624, updated_at: 1722066224 }, {}).changed_at, '2024-07-27T07:43:44.000Z');
});

test('people: cursor paging by the Link header, no page number; unsubscribes and bounces by since and until', async () => {
  const streams = await source().streams(config);
  const people = streams.find((s) => s.name === 'people');
  assert.deepEqual(people.def.paginate, { type: 'link_header' });
  assert.equal(people.def.request.query.page, null);
  assert.equal(people.def.incremental, undefined, 'people only filter on creation, so they are read whole');
  for (const [name, cursor, pk] of [['unsubscribes', 'unsubscribed_at', 'person_id'], ['bounces', 'bounced_at', ['person_id', 'bounced_at']]]) {
    const s = streams.find((x) => x.name === name);
    assert.equal(expr.render(s.def.request.query.since, { start: '2025-01-01' }), 1735689600, name);
    assert.equal(expr.render(s.def.request.query.since, { start: null }), null, name);
    assert.equal(expr.render(s.def.request.query.until, { now: NOW }), NOW_UNIX, name);
    assert.deepEqual([s.def.incremental.cursor, s.def.incremental.sorted, s.def.primaryKey], [cursor, true, pk]);
    assert.deepEqual(s.def.paginate, { type: 'page_number', size: 100 });
  }
});

test('Test source: signed in, a refused key and an empty key', async () => {
  await withApi(async (api, server) => {
    const ok = await source().check({ api_key: api.key });
    assert.equal(ok.connectionStatus.status, 'SUCCEEDED', ok.connectionStatus.message);
    assert.equal(ok.connectionStatus.message, 'Signed in to Delighted; the API key reads this account.');
    assert.equal(server.requests[0].path, '/v1/people.json');
    assert.equal(server.requests[0].query.get('per_page'), '1');
    assert.equal(server.requests[0].headers.authorization, `Basic ${Buffer.from(`${api.key}:`).toString('base64')}`);
    const refused = await source().check({ api_key: 'nope' });
    assert.equal(refused.connectionStatus.status, 'FAILED');
    assert.match(refused.connectionStatus.message, /Delighted refused the API key \(Invalid API key\)/);
    const empty = await source().check({ api_key: ' ' });
    assert.match(empty.connectionStatus.message, /Paste your Delighted API key/);
  });
});

test('the recorded API answers like Delighted: per_page at most 100, inclusive since, Link paging for people', () => {
  const api = createDelightedApi();
  const auth = `Basic ${Buffer.from(`${api.key}:`).toString('base64')}`;
  const req = (p, q = {}) => ({ method: 'GET', path: `/v1${p}`, query: new URLSearchParams(q), headers: { authorization: auth } });
  assert.equal(api.handler(req('/survey_responses.json', { per_page: '500' })).json.length, 100);
  const first = api.handler(req('/survey_responses.json')).json;
  assert.equal(first.length, 20, 'per_page defaults to 20');
  const since = first[5].created_at;
  assert.equal(api.handler(req('/survey_responses.json', { since: String(since) })).json[0].created_at, since, 'since is inclusive');
  const limited = api.handler(req('/people.json', { per_page: '100' }));
  assert.deepEqual([limited.status, limited.headers['retry-after']], [429, '1'], 'the fourth request is rate limited');
  const changed = api.handler(req('/survey_responses.json', { updated_since: '0', per_page: '100' })).json;
  assert.ok(changed.length === 100 && changed.every((r) => r.updated_at !== null), 'updated_since leaves out responses never changed');
  const people = api.handler(req('/people.json', { per_page: '100' }));
  assert.match(people.headers.link, /page_info=.*rel="next"/);
  assert.equal(api.handler(req('/people.json', { page: '2' })).status, 422);
  assert.equal(api.handler({ ...req('/people.json'), headers: {} }).status, 401);
});

test('the connector registers with the core and lists its streams', async () => {
  const coreApi = fakeApi();
  const inlet = core.activate(coreApi);
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', inlet);
  connector.activate(api);
  assert.ok(inlet.listConnectors().some((c) => c.type === 'source-delighted'));
  const catalog = await coreApi.invoke('inlet:discover', 'source-delighted', config);
  assert.deepEqual(catalog.streams.map((s) => s.name), STREAMS);
  assert.deepEqual(catalog.streams.filter((s) => s.sourceDefinedCursor).map((s) => s.name), ['survey_responses', 'unsubscribes', 'bounces']);
  api.dispose();
  coreApi.dispose();
});

test('without core 0.2.0 the connector says what to install', () => {
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', { apiVersion: 1, registerSource() {} });
  assert.throws(() => connector.activate(api), /0\.2\.0 or later/);
});
