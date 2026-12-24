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
const { createKustomerApi, ORIGIN } = require('./recorded/kustomerApi');

const source = () => loadConfigSource(path.join(__dirname, '..', 'connector.json'));
const config = { organization: 'rosetta-test', api_key: 'sample-key-for-tests', start_date: '2025-01-01', window_days: 30, lookback_minutes: 10 };
const STREAMS = ['customers', 'conversations', 'messages', 'notes', 'companies', 'users', 'teams', 'queues', 'klasses'];

const withApi = async (fn) => {
  const api = createKustomerApi();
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
  assert.equal(definition.documentationUrl, 'https://github.com/Nuri1977/rosetta-studio-extensions/tree/main/inlet/source-kustomer');
});

test('sign-in: the API key as a bearer token, on the organization host; the key is a secret', () => {
  assert.deepEqual(definition.requester.auth, { type: 'bearer', token: '{{ vars.api_key }}' });
  assert.equal(definition.spec.properties.api_key.secret, true);
  assert.equal(expr.render(definition.vars.api_key, { config: { api_key: ' abc ' } }), 'abc');
  const org = (o) => expr.render(definition.vars.org, { config: { organization: o } });
  assert.equal(org('acme'), 'acme');
  assert.equal(org(' https://Acme.kustomerapp.com/app/customers '), 'acme');
  assert.equal(org('acme.api.kustomerapp.com'), 'acme');
  assert.equal(org('acme-eu'), 'acme-eu');
  assert.equal(org('not an org!'), null);
  assert.equal(org(''), null);
  assert.equal(expr.render(definition.requester.base, { vars: { org: 'acme' } }), 'https://acme.api.kustomerapp.com/v1');
});

test('error text: a missing role, a window past 10,000 records, or the error detail', () => {
  const [role, window, detail, message, title] = definition.requester.error;
  assert.equal(expr.render(role, { status: 401, response: { errors: [{ status: 401, code: 'unauthorized', title: 'Unauthorized', detail: 'org.permission.customer.read', source: { parameter: 'roles' } }] } }), 'the API key lacks a role; one of these is needed: org.permission.customer.read');
  assert.equal(expr.render(role, { response: { errors: [{ title: 'Unauthorized' }] } }), null);
  assert.match(expr.render(window, { status: 400, response: { errors: [{ code: 'badparam', title: 'Bad Parameter', source: { parameter: 'page' } }] } }), /more than 10,000 records changed in one window.*set fewer Days per window \(Bad Parameter\)/);
  assert.equal(expr.render(window, { status: 400, response: { errors: [{ source: { parameter: 'filter' } }] } }), null);
  assert.equal(expr.render(detail, { response: { errors: [{ detail: 'Auth token associated with pod prod2 but request is being handled by prod1' }] } }), 'Auth token associated with pod prod2 but request is being handled by prod1');
  assert.equal(expr.render(message, { response: { errors: [{ message: 'm' }] } }), 'm');
  assert.equal(expr.render(title, { response: { errors: [{ title: 'Not Found' }] } }), 'Not Found');
});

test('customers: an updatedAt window filter as JSON, oldest change first, paged by page number until the last page', async () => {
  const streams = await source().streams(config);
  assert.deepEqual(streams.map((s) => s.name), STREAMS);
  const s = streams.find((x) => x.name === 'customers');
  const q = s.def.request.query;
  assert.equal(expr.render(q.filter, { slice: { start: '2025-01-01T00:00:00.000Z', end: '2025-01-31T00:00:00.000Z' } }), '{"updatedAt":{"gte":"2025-01-01T00:00:00.000Z","lt":"2025-01-31T00:00:00.000Z"}}');
  assert.equal(q.sort, 'updatedAt');
  assert.equal(q.pageSize, 500);
  assert.equal(expr.render(q.page, { page: { number: 3 } }), 3);
  assert.deepEqual(s.def.slices, { type: 'time_windows', from: '{{ start }}', to: '{{ now }}', step: '{{ vars.days }}d' });
  assert.equal(expr.render(s.def.slices.step, { vars: { days: 7 } }), '7d');
  assert.equal(s.def.incremental.cursor, 'updated_at');
  assert.equal(expr.render(s.def.incremental.start, { config: {} }), '2015-01-01');
  assert.equal(expr.render(s.def.incremental.start, { config }), '2025-01-01');
  assert.equal(expr.render(s.def.incremental.lookback, { config }), '10m');
  const stop = (meta, next, number) => expr.truthy(expr.render(s.def.paginate.stop, { page: { number }, response: { meta, links: { next } } }));
  assert.equal(stop({ totalPages: 3 }, '/v1/customers?page=2', 1), false);
  assert.equal(stop({ totalPages: 3 }, null, 1), true);
  assert.equal(stop({ totalPages: 3 }, '/v1/customers?page=4', 3), true);
  assert.equal(stop({}, '/v1/customers?page=2', 1), true, 'no totals: one page');
});

test('conversations and messages: search windows on the updated time, no sort', async () => {
  const streams = await source().streams(config);
  for (const [name, context, field] of [['conversations', 'conversation', 'conversation_updated_at'], ['messages', 'message', 'message_updated_at']]) {
    const s = streams.find((x) => x.name === name);
    assert.equal(s.def.request.method, 'POST');
    assert.equal(s.def.request.path, '/customers/search');
    const body = expr.renderDeep(s.def.request.json, { slice: { start: '2025-03-01T00:00:00.000Z', end: '2025-03-31T00:00:00.000Z' } });
    assert.deepEqual(body, { queryContext: context, and: [{ [field]: { gte: '2025-03-01T00:00:00.000Z' } }, { [field]: { lt: '2025-03-31T00:00:00.000Z' } }], timeZone: 'UTC' });
    assert.equal(s.def.request.query.pageSize, 500);
    assert.equal(s.def.paginate.type, 'page_number');
    assert.equal(s.def.incremental.cursor, 'updated_at');
    assert.equal(expr.render(s.def.incremental.start, { config: {}, now: '2026-12-23T10:00:00.000Z' }), '2024-12-23', 'search reaches back two years');
    assert.equal(s.def.dedupe, true);
  }
});

test('whole lists follow links.next; they are full refresh', async () => {
  const streams = await source().streams(config);
  for (const name of ['notes', 'companies', 'users', 'teams', 'queues', 'klasses']) {
    const s = streams.find((x) => x.name === name);
    assert.equal(s.def.incremental, undefined, name);
    assert.equal(s.def.paginate.type, 'next_url');
    assert.equal(expr.render(s.def.paginate.url, { response: { links: { next: '/v1/notes?page=2&pageSize=100' } } }), '/v1/notes?page=2&pageSize=100');
    assert.equal(expr.render(s.def.paginate.url, { response: { links: { next: null } } }), null);
  }
  assert.equal(streams.find((x) => x.name === 'users').def.request.query.pageSize, 500);
});

test('rows: attributes and relationships of JSON:API records', async () => {
  const streams = await source().streams(config);
  const api = createKustomerApi();
  const customers = api.handler({ method: 'GET', path: '/v1/customers', query: new URLSearchParams({ pageSize: '3', sort: 'updatedAt', filter: '{"updatedAt":{"gte":"2025-01-01T00:00:00Z"}}' }), headers: { authorization: `Bearer ${api.apiKey}` } }).json.data;
  const row = streams.find((x) => x.name === 'customers').toRow(customers[0], {});
  assert.equal(row.id, 'c0c000000000000000000000');
  assert.equal(row.email, 'customer0@example.com');
  assert.equal(row.phone, null);
  assert.equal(row.company_id, 'c0e000000000000000000000');
  assert.equal(row.updated_at, '2025-01-01T00:07:00.000Z');
  assert.deepEqual(row.conversation_counts, { open: 0, snoozed: 0, done: 2, all: 2 });
  assert.equal('rev' in row, false);
  const conv = streams.find((x) => x.name === 'conversations').toRow({ id: 'x', attributes: { status: 'open', priority: 3, queue: { id: 'q1' } }, relationships: { customer: { data: { type: 'customer', id: 'c1' } } } }, {});
  assert.deepEqual([conv.status, conv.priority, conv.queue_id, conv.customer_id, conv.ended_at], ['open', 3, 'q1', 'c1', null]);
  const msg = streams.find((x) => x.name === 'messages').toRow({ id: 'm', attributes: { channel: 'sms', auto: true }, relationships: { conversation: { data: { id: 'v' } } } }, {});
  assert.deepEqual([msg.channel, msg.auto, msg.conversation_id, msg.customer_id], ['sms', true, 'v', null]);
});

test('Test source: signed in, a refused key, an empty key, no organization', async () => {
  await withApi(async (api, server) => {
    const ok = await source().check({ organization: api.org, api_key: api.apiKey });
    assert.equal(ok.connectionStatus.status, 'SUCCEEDED', ok.connectionStatus.message);
    assert.equal(ok.connectionStatus.message, 'Signed in to Kustomer organization rosetta-test as Alex Mercer (alex.mercer@example.com).');
    assert.equal(server.requests[0].path, '/v1/users/current');
    assert.equal(server.requests[0].headers.authorization, `Bearer ${api.apiKey}`);
    const refused = await source().check({ organization: api.org, api_key: 'nope' });
    assert.equal(refused.connectionStatus.status, 'FAILED');
    assert.match(refused.connectionStatus.message, /Kustomer refused the API key \(Unauthorized\)/);
    const empty = await source().check({ organization: api.org, api_key: ' ' });
    assert.match(empty.connectionStatus.message, /Paste a Kustomer API key/);
    const noOrg = await source().check({ organization: ' ', api_key: api.apiKey });
    assert.match(noOrg.connectionStatus.message, /Type your Kustomer organization name/);
  });
});

test('Test source: a missing role, or a region mismatch, is named', () => {
  const r403 = definition.check.errors.find((e) => e.status === 403);
  assert.match(expr.render(r403.message, { error: 'Auth token associated with pod prod2 but request is being handled by prod1' }), /refused the request \(Auth token associated with pod prod2.*\)\. Check the organization name/);
  const r401 = definition.check.errors.find((e) => e.status === 401);
  assert.match(expr.render(r401.message, { error: 'the API key lacks a role; one of these is needed: org.permission.user.read' }), /lacks a role; one of these is needed: org\.permission\.user\.read/);
});

test('the recorded API answers like Kustomer: 10,000-record window, search contexts, bearer only', () => {
  const api = createKustomerApi();
  const auth = { authorization: `Bearer ${api.apiKey}` };
  const get = (p, q = {}) => api.handler({ method: 'GET', path: `/v1${p}`, query: new URLSearchParams(q), headers: auth });
  assert.equal(get('/customers', { page: '21', pageSize: '500' }).status, 400);
  assert.equal(get('/customers', { page: '21', pageSize: '500' }).json.errors[0].source.parameter, 'page');
  assert.equal(get('/customers', { filter: '{"name":{"gte":"a"}}' }).status, 400);
  const search = (body, q = {}) => api.handler({ method: 'POST', path: '/v1/customers/search', query: new URLSearchParams(q), headers: auth, body });
  assert.equal(search({ queryContext: 'conversation', sort: [{ conversation_updated_at: 'asc' }] }).status, 400, 'only customer attributes sort');
  assert.equal(get('/teams').status, 429, 'the fifth call is rate limited');
  const page = search({ queryContext: 'message', and: [{ message_updated_at: { gte: '2025-01-01T00:00:00Z' } }] }, { pageSize: '500' }).json;
  assert.equal(page.meta.totalPages, 4);
  assert.equal(page.data[0].type, 'message');
  assert.equal(api.handler({ method: 'GET', path: '/v1/users', query: new URLSearchParams(), headers: { authorization: api.apiKey } }).status, 401, 'no Bearer prefix');
});

test('the connector registers with the core and lists its streams', async () => {
  const coreApi = fakeApi();
  const inlet = core.activate(coreApi);
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', inlet);
  connector.activate(api);
  assert.ok(inlet.listConnectors().some((c) => c.type === 'source-kustomer'));
  const catalog = await coreApi.invoke('inlet:discover', 'source-kustomer', config);
  assert.deepEqual(catalog.streams.map((s) => s.name), STREAMS);
  assert.deepEqual(catalog.streams.filter((s) => s.sourceDefinedCursor).map((s) => s.name), ['customers', 'conversations', 'messages']);
  api.dispose();
  coreApi.dispose();
});

test('without core 0.2.0 the connector says what to install', () => {
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', { apiVersion: 1, registerSource() {} });
  assert.throws(() => connector.activate(api), /0\.2\.0 or later/);
});
