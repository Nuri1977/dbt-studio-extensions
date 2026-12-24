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
const definition = require('../connector.json');
const { createCopperApi, ORIGIN, T0 } = require('./recorded/copperApi');

const source = () => loadConfigSource(path.join(__dirname, '..', 'connector.json'));
const config = { api_key: 'sample-key-for-tests', user_email: 'owner@example.com', start_date: '2025-01-01', lookback_hours: 24 };
const STREAMS = ['people', 'companies', 'leads', 'opportunities', 'projects', 'tasks', 'activities', 'users', 'pipelines', 'pipeline_stages', 'custom_field_definitions', 'customer_sources', 'loss_reasons'];

const withApi = async (fn) => {
  const api = createCopperApi();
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

test('sign-in: the key in X-PW-AccessToken, with the application and the owner email headers; the key is a secret', () => {
  assert.deepEqual(definition.requester.auth, { type: 'header', name: 'X-PW-AccessToken', value: '{{ vars.api_key }}' });
  assert.equal(definition.requester.headers['X-PW-Application'], 'developer_api');
  assert.equal(expr.render(definition.requester.headers['X-PW-UserEmail'], { vars: { email: 'a@example.com' } }), 'a@example.com');
  assert.equal(definition.requester.headers['content-type'], 'application/json', 'lowercase, so it is not sent twice with a JSON body');
  assert.equal(expr.render(definition.vars.api_key, { config: { api_key: ' abc ' } }), 'abc');
  assert.equal(expr.render(definition.vars.email, { config: { user_email: ' a@example.com ' } }), 'a@example.com');
  assert.equal(definition.spec.properties.api_key.secret, true);
  assert.equal(definition.spec.properties.user_email.secret, undefined);
  assert.deepEqual(definition.spec.required, ['api_key', 'user_email']);
  assert.equal(definition.requester.base, 'https://api.copper.com/developer_api/v1');
});

test('error text: Copper\'s message', () => {
  const [message, error] = definition.requester.error;
  assert.equal(expr.render(message, { response: { success: false, status: 401, message: 'Unauthorized' } }), 'Unauthorized');
  assert.equal(expr.render(message, { response: {} }), null);
  assert.equal(expr.render(error, { response: { error: 'Bad' } }), 'Bad');
});

test('leads, opportunities, projects and tasks: changed since the cursor (Unix seconds), oldest change first, 200 to a page', async () => {
  const streams = await source().streams(config);
  assert.deepEqual(streams.map((s) => s.name), STREAMS);
  for (const name of ['leads', 'opportunities', 'projects', 'tasks']) {
    const s = streams.find((x) => x.name === name);
    const body = s.def.request.json;
    assert.equal(s.def.request.method, 'POST', name);
    assert.equal(expr.render(body.minimum_modified_date, { start: '2025-01-01' }), T0);
    assert.equal(expr.render(body.minimum_modified_date, { start: '2025-01-01T00:00:00.000Z' }), T0);
    assert.equal(expr.render(body.minimum_modified_date, { start: null }), 0, 'no start: everything');
    assert.equal(expr.render(body.minimum_modified_date, { start: '' }), 0);
    assert.deepEqual([body.sort_by, body.sort_direction, body.page_size], ['date_modified', 'asc', 200]);
    assert.equal(expr.render(body.page_number, { page: { number: 3 } }), 3);
    assert.deepEqual(s.def.paginate, { type: 'page_number', size: 200 });
    assert.equal(s.def.incremental.cursor, 'date_modified');
    assert.equal(s.def.incremental.sorted, true);
    assert.equal(expr.render(s.def.incremental.lookback, { config }), '24h');
    assert.equal(expr.render(s.def.incremental.lookback, { config: {} }), '24h');
  }
  assert.equal(streams.find((x) => x.name === 'leads').def.request.json.include_converted_leads, true);
});

test('people and companies come newest change first: the read stops at the start and keeps nothing older', async () => {
  const streams = await source().streams(config);
  for (const name of ['people', 'companies']) {
    const s = streams.find((x) => x.name === name);
    const body = s.def.request.json;
    assert.deepEqual([body.sort_by, body.sort_direction], ['date_modified', 'desc']);
    assert.equal('minimum_modified_date' in body, false, `${name} takes no modified-date filter`);
    assert.equal(s.def.incremental.filter, true);
    const keep = (records, start) => selectRecords(records, s.def.records, { start }, {}, {}).length;
    assert.equal(keep([{ date_modified: T0 + 5 }, { date_modified: T0 }, { date_modified: T0 - 1 }], '2025-01-01'), 2);
    assert.equal(keep([{ date_modified: 1 }], null), 1);
    assert.equal(keep([{ date_modified: 1 }], ''), 1);
  }
});

test('activities: dated since the cursor; users paged; lookups come whole', async () => {
  const streams = await source().streams(config);
  const acts = streams.find((x) => x.name === 'activities');
  assert.equal(expr.render(acts.def.request.json.minimum_activity_date, { start: '2025-01-01' }), T0);
  assert.equal(acts.def.request.json.sort_by, undefined);
  assert.equal(acts.def.incremental.cursor, 'activity_date');
  const users = streams.find((x) => x.name === 'users');
  assert.equal(users.def.request.method, 'POST');
  assert.equal(users.def.incremental, undefined);
  for (const name of ['pipelines', 'pipeline_stages', 'custom_field_definitions', 'customer_sources', 'loss_reasons']) {
    const s = streams.find((x) => x.name === name);
    assert.equal(s.def.paginate, undefined, `${name} comes whole`);
    assert.equal(s.def.request.method, undefined, `${name} is a GET`);
    assert.equal(s.def.incremental, undefined);
  }
});

test('rows: Unix times as timestamps, first email, related resources, activity parent and type, pipeline stages', async () => {
  const streams = await source().streams(config);
  const people = streams.find((x) => x.name === 'people');
  const p = people.toRow({ id: 1, emails: [{ email: 'a@example.com', category: 'work' }], date_modified: T0, custom_fields: [{ custom_field_definition_id: 1, value: 2 }], extra: 1 }, {});
  assert.deepEqual([p.email, p.date_modified, p.custom_fields], ['a@example.com', '2025-01-01T00:00:00.000Z', [{ custom_field_definition_id: 1, value: 2 }]]);
  assert.equal('extra' in p, false);
  assert.equal(people.toRow({ id: 2, emails: [] }, {}).email, null);
  const leads = streams.find((x) => x.name === 'leads');
  assert.equal(leads.toRow({ id: 3, email: { email: 'l@example.com', category: 'work' } }, {}).email, 'l@example.com');
  assert.equal(leads.toRow({ id: 3, email: null }, {}).email, null);
  const tasks = streams.find((x) => x.name === 'tasks');
  const t = tasks.toRow({ id: 4, related_resource: { id: 9, type: 'person' }, due_date: T0 + 3600, status: 'Open' }, {});
  assert.deepEqual([t.related_resource_id, t.related_resource_type, t.due_date], [9, 'person', '2025-01-01T01:00:00.000Z']);
  const acts = streams.find((x) => x.name === 'activities');
  const a = acts.toRow({ id: 5, parent: { id: 7, type: 'company' }, type: { id: 1, category: 'user' }, activity_date: T0 }, {});
  assert.deepEqual([a.parent_id, a.parent_type, a.activity_type_id, a.activity_category], [7, 'company', 1, 'user']);
  const stages = streams.find((x) => x.name === 'pipeline_stages');
  const found = selectRecords([{ id: 1, name: 'Sales', stages: [{ id: 11, name: 'A', win_probability: 10 }, { id: 12, name: 'B', win_probability: 50 }] }], stages.def.records, {}, {}, {});
  const rows = found.map(({ record, parent }) => stages.toRow(record, { parent }));
  assert.deepEqual(rows.map((r) => [r.id, r.pipeline_id, r.pipeline_name, r.win_probability]), [[11, 1, 'Sales', 10], [12, 1, 'Sales', 50]]);
});

test('Test source: signed in, a refused key, a wrong email, an empty key, no email', async () => {
  await withApi(async (api, server) => {
    const ok = await source().check({ api_key: api.apiKey, user_email: api.email });
    assert.equal(ok.connectionStatus.status, 'SUCCEEDED', ok.connectionStatus.message);
    assert.equal(ok.connectionStatus.message, 'Signed in to Copper as User 0 (owner@example.com).');
    const first = server.requests[0];
    assert.equal(first.path, '/developer_api/v1/users/me');
    assert.equal(first.method, 'GET');
    assert.equal(first.headers['x-pw-accesstoken'], api.apiKey);
    assert.equal(first.headers['x-pw-useremail'], api.email);
    assert.equal(first.headers['x-pw-application'], 'developer_api');
    const refused = await source().check({ api_key: 'nope', user_email: api.email });
    assert.equal(refused.connectionStatus.status, 'FAILED');
    assert.match(refused.connectionStatus.message, /Copper refused the API key and email \(Unauthorized\)/);
    const wrongEmail = await source().check({ api_key: api.apiKey, user_email: 'someone@example.com' });
    assert.match(wrongEmail.connectionStatus.message, /the email is the address of the user who made it/);
    const empty = await source().check({ api_key: ' ', user_email: api.email });
    assert.match(empty.connectionStatus.message, /Paste a Copper API key/);
    const noEmail = await source().check({ api_key: api.apiKey, user_email: 'not an address' });
    assert.match(noEmail.connectionStatus.message, /email address of the Copper user who made the API key/);
  });
});

test('Test source: a key that may not read is named', () => {
  const rule = definition.check.errors.find((e) => e.status === 403);
  assert.equal(expr.render(rule.message, { error: 'Forbidden' }), 'Copper signed in, but the API key may not read this (Forbidden). Make the key as a Copper admin.');
});

test('the recorded API answers like Copper: no modified filter on people, converted leads hidden by default, page size checked', () => {
  const api = createCopperApi();
  const headers = { 'x-pw-accesstoken': api.apiKey, 'x-pw-useremail': api.email, 'x-pw-application': 'developer_api', 'content-type': 'application/json' };
  const post = (p, body) => api.handler({ method: 'POST', path: `/developer_api/v1${p}`, query: new URLSearchParams(), headers, body });
  assert.equal(post('/people/search', { minimum_modified_date: 1 }).status, 422);
  assert.ok(post('/leads/search', { page_size: 200 }).json.every((l) => l.status !== 'Converted'));
  assert.ok(post('/leads/search', { page_size: 200, page_number: 2, include_converted_leads: true }).json.some((l) => l.status === 'Converted'));
  assert.equal(post('/opportunities/search', { page_size: 500 }).status, 422);
  assert.equal(post('/tasks/search', { sort_by: 'nope' }).status, 422);
  assert.equal(post('/companies/search', {}).json.length, 20, 'twenty to a page by default');
  const desc = post('/people/search', { page_size: 3, sort_by: 'date_modified', sort_direction: 'desc' }).json;
  assert.ok(desc[0].date_modified > desc[1].date_modified);
  assert.equal(post('/users/search', {}).status, 429, 'the eighth call is rate limited');
  assert.equal(api.handler({ method: 'GET', path: '/developer_api/v1/users/me', query: new URLSearchParams(), headers: { ...headers, 'x-pw-useremail': 'x@example.com' } }).status, 401);
  assert.equal(api.handler({ method: 'GET', path: '/developer_api/v1/people/search', query: new URLSearchParams(), headers }).status, 404);
});

test('the connector registers with the core and lists its streams', async () => {
  const coreApi = fakeApi();
  const inlet = core.activate(coreApi);
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', inlet);
  connector.activate(api);
  assert.ok(inlet.listConnectors().some((c) => c.type === 'source-copper'));
  const catalog = await coreApi.invoke('inlet:discover', 'source-copper', config);
  assert.deepEqual(catalog.streams.map((s) => s.name), STREAMS);
  assert.deepEqual(catalog.streams.filter((s) => s.sourceDefinedCursor).map((s) => s.name), ['people', 'companies', 'leads', 'opportunities', 'projects', 'tasks', 'activities']);
  api.dispose();
  coreApi.dispose();
});

test('without core 0.2.0 the connector says what to install', () => {
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', { apiVersion: 1, registerSource() {} });
  assert.throws(() => connector.activate(api), /0\.2\.0 or later/);
});
