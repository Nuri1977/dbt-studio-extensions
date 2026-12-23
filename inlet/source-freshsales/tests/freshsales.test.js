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
const { createFreshsalesApi, ORIGIN, CLASSIC_ORIGIN } = require('./recorded/freshsalesApi');

const source = () => loadConfigSource(path.join(__dirname, '..', 'connector.json'));
const config = { domain: 'rosetta-test', api_key: 'k', start_date: '2025-01-01' };
const STREAMS = ['views', 'contacts', 'sales_accounts', 'deals', 'sales_activities', 'tasks', 'appointments', 'users', 'deal_pipelines', 'deal_stages'];

// The connector's vars for a config, worked out in order as the engine does.
const varsOf = (cfg) => {
  const scope = { config: cfg, vars: {} };
  for (const [name, template] of Object.entries(definition.vars)) scope.vars[name] = expr.render(template, scope);
  return scope.vars;
};

const withApi = async (fn) => {
  const api = createFreshsalesApi();
  const server = await startApi(api.handler);
  redirect({ [ORIGIN]: server, [CLASSIC_ORIGIN]: server });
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

test('the domain: the bundle alias, the domain or the whole address', () => {
  for (const domain of ['acme', 'ACME ', 'acme.myfreshworks.com', 'https://acme.myfreshworks.com/crm/sales/contacts/view/4', 'acme.myfreshworks.com/']) assert.equal(varsOf({ domain }).host, 'acme.myfreshworks.com', domain);
  assert.equal(varsOf({ domain: 'acme.freshsales.io' }).host, 'acme.freshsales.io');
  assert.equal(varsOf({ domain: 'acme.freshsales.io' }).classic, true);
  assert.equal(varsOf({ domain: 'acme' }).classic, false);
  for (const domain of ['not a domain', 'acme.example.com', '', undefined]) assert.equal(varsOf({ domain }).host, null, String(domain));
});

test('requests go to /crm/sales on myfreshworks.com (or straight to the classic freshsales.io), signed with Token token=', () => {
  const base = (domain) => expr.render(definition.requester.base, { vars: varsOf({ domain }) });
  assert.equal(base('acme'), 'https://acme.myfreshworks.com/crm/sales');
  assert.equal(base('acme.freshsales.io'), 'https://acme.freshsales.io');
  assert.deepEqual(definition.requester.auth, { type: 'header', name: 'Authorization', value: 'Token token={{ vars.api_key }}' });
  assert.equal(varsOf({ api_key: ' abc ' }).api_key, 'abc');
  assert.equal(definition.spec.properties.api_key.secret, true);
});

test('error text: the errors object, a list, or a message', () => {
  const text = (body) => definition.requester.error.map((t) => expr.render(t, { response: body })).find((x) => x !== null && x !== undefined && x !== '');
  assert.equal(text({ errors: { code: 404, message: 'Contact not found' } }), 'Contact not found');
  assert.equal(text({ login: 'failed', message: 'Incorrect or expired API key' }), 'Incorrect or expired API key');
  assert.equal(text({ errors: [{ message: 'Invalid sort field' }] }), 'Invalid sort field');
});

test('contacts, accounts and deals: the All view (or the one named), newest change first, stopping at the start', async () => {
  const streams = await source().streams(config);
  assert.deepEqual(streams.map((s) => s.name), STREAMS);
  for (const [name, all, key] of [['contacts', 'All Contacts', 'contacts_view_id'], ['sales_accounts', 'All Accounts', 'accounts_view_id'], ['deals', 'All Deals', 'deals_view_id']]) {
    const s = streams.find((x) => x.name === name);
    const where = (record, cfg = {}) => expr.truthy(expr.render(s.def.slices.where, { config: cfg, record }));
    assert.equal(s.def.slices.stream, 'views');
    assert.equal(where({ entity: name, id: 4, name: all }), true);
    assert.equal(where({ entity: name, id: 4, name: all.toUpperCase() }), true);
    assert.equal(where({ entity: name, id: 5, name: 'My stuff' }), false);
    assert.equal(where({ entity: 'other', id: 4, name: all }), false);
    assert.equal(where({ entity: name, id: 9, name: 'Hot leads' }, { [key]: 9 }), true);
    assert.equal(where({ entity: name, id: 4, name: all }, { [key]: 9 }), false, 'a view ID set replaces the All view');
    assert.equal(s.def.request.query.sort, 'updated_at');
    assert.equal(s.def.request.query.sort_type, 'desc');
    assert.equal(s.def.request.query.per_page, 100);
    assert.equal(s.def.incremental.cursor, 'updated_at');
    assert.equal(s.def.dedupe, true);
    const body = (times) => ({ [name]: times.map((t, i) => ({ id: i + 1, updated_at: t })), meta: { total: 300 } });
    const stop = (times, start, number = 1, totalPages) => expr.truthy(expr.render(s.def.paginate.stop, { start, stream: { name }, page: { number }, response: { ...body(times), meta: { total: 300, total_pages: totalPages } } }));
    assert.equal(stop(['2025-02-01T05:30:00+05:30', '2024-12-31T23:00:00+05:30'], '2025-01-01'), true, 'the page reaches back past the start');
    assert.equal(stop(['2025-02-01T05:30:00+05:30', '2025-01-01T05:30:00+05:30'], '2025-01-01'), false, '05:30 at +05:30 is the start itself');
    assert.equal(stop(['2020-01-01T00:00:00+05:30'], null), false, 'no start: read it all');
    assert.equal(stop([], '2025-01-01'), false);
    assert.equal(stop(['2025-02-01T05:30:00+05:30'], null, 3, 3), true, 'the last page by total_pages');
    const keep = (time, start) => selectRecords(body([time]), s.def.records, { start, stream: { name } }, {}, {}).length;
    assert.equal(keep('2025-01-01T05:29:59+05:30', '2025-01-01'), 0);
    assert.equal(keep('2025-01-01T05:30:00+05:30', '2025-01-01'), 1);
    assert.equal(keep('2001-01-01T00:00:00+05:30', null), 1);
  }
});

test('lists page with page and per_page up to total_pages; selector lists are one answer', async () => {
  const streams = await source().streams(config);
  for (const name of ['sales_activities', 'tasks', 'appointments']) {
    const s = streams.find((x) => x.name === name);
    assert.equal(s.def.paginate.type, 'page_number');
    assert.equal(s.def.request.query.per_page, 100);
    assert.equal(expr.render(s.def.request.query.page, { page: { number: 3 } }), 3);
    assert.equal(expr.truthy(expr.render(s.def.paginate.stop, { page: { number: 2 }, response: { meta: { total_pages: 2 } } })), true);
    assert.equal(expr.truthy(expr.render(s.def.paginate.stop, { page: { number: 2 }, response: { meta: { total: 140 } } })), false);
    assert.equal(s.def.incremental, undefined, `${name} is full refresh`);
  }
  assert.deepEqual(streams.find((x) => x.name === 'tasks').def.slices.values, ['open', 'completed']);
  for (const name of ['users', 'deal_pipelines', 'deal_stages', 'views']) {
    const s = streams.find((x) => x.name === name);
    assert.equal(s.def.paginate, undefined, `${name} is one answer`);
    assert.equal(s.def.request.query, undefined);
  }
});

test('rows: custom fields and emails as JSON, the view entity and the stage pipeline from the slice', async () => {
  const streams = await source().streams(config);
  const contacts = streams.find((s) => s.name === 'contacts');
  const row = contacts.toRow({ id: 1, first_name: 'Ana', emails: [{ value: 'a@example.com', is_primary: true }], custom_field: { cf_tier: 'Gold' }, updated_at: '2025-01-02T10:00:00+05:30', last_contacted: null, extra: 1 }, {});
  assert.deepEqual(row.emails, [{ value: 'a@example.com', is_primary: true }]);
  assert.deepEqual(row.custom_field, { cf_tier: 'Gold' });
  assert.equal(row.updated_at, '2025-01-02T04:30:00.000Z');
  assert.equal(row.last_contacted, null);
  assert.equal('extra' in row, false);
  const views = streams.find((s) => s.name === 'views');
  assert.equal(views.toRow({ id: 4, name: 'All Contacts' }, { slice: { value: 'contacts' } }).entity, 'contacts');
  assert.deepEqual(views.primaryKey, ['entity', 'id']);
  const stages = streams.find((s) => s.name === 'deal_stages');
  assert.equal(stages.toRow({ id: 201, name: 'New' }, { slice: { parent: { id: 101 } } }).deal_pipeline_id, 101);
  assert.equal(stages.toRow({ id: 201, name: 'New', deal_pipeline_id: 102 }, { slice: { parent: { id: 101 } } }).deal_pipeline_id, 102);
  const deals = streams.find((s) => s.name === 'deals');
  assert.equal(deals.toRow({ id: 1, expected_close: '2025-03-01' }, {}).expected_close, '2025-03-01');
});

test('Test source: signed in, a refused key, no account at the address, bad settings', async () => {
  await withApi(async (api, server) => {
    const ok = await source().check({ ...config, api_key: api.apiKey });
    assert.equal(ok.connectionStatus.status, 'SUCCEEDED', ok.connectionStatus.message);
    assert.equal(ok.connectionStatus.message, 'Freshsales at rosetta-test.myfreshworks.com answered with 6 users.');
    assert.equal(server.requests[0].path, '/crm/sales/api/selector/owners');
    assert.equal(server.requests[0].headers.authorization, `Token token=${api.apiKey}`);
    const refused = await source().check({ ...config, api_key: 'nope' });
    assert.equal(refused.connectionStatus.status, 'FAILED');
    assert.match(refused.connectionStatus.message, /refused the API key \(Incorrect or expired API key\)/);
    const classic = await source().check({ ...config, domain: 'rosetta-test.freshsales.io', api_key: api.apiKey });
    assert.equal(classic.connectionStatus.status, 'FAILED');
    assert.match(classic.connectionStatus.message, /no Freshsales account at rosetta-test\.freshsales\.io \(The requested page does not exist\)/);
    const badDomain = await source().check({ ...config, domain: 'crm.example.com' });
    assert.match(badDomain.connectionStatus.message, /first part of your Freshsales address/);
    const noKey = await source().check({ ...config, api_key: ' ' });
    assert.match(noKey.connectionStatus.message, /Paste your Freshsales API key/);
  });
});

test('the recorded API answers like Freshsales: 25 a page by default, at most 100, sorts only on its fields, filters for tasks', () => {
  const api = createFreshsalesApi();
  const req = (p, q = {}) => ({ method: 'GET', path: `/crm/sales/api${p}`, query: new URLSearchParams(q), headers: { authorization: `Token token=${api.apiKey}` } });
  assert.equal(api.handler(req('/contacts/view/4')).json.contacts.length, 25);
  assert.equal(api.handler(req('/contacts/view/4', { per_page: '500' })).json.contacts.length, 100);
  assert.equal(api.handler(req('/contacts/view/4', { sort: 'name' })).status, 400);
  assert.equal(api.handler(req('/tasks')).status, 400);
  assert.equal(api.handler(req('/deals/view/99')).status, 404);
  assert.equal(api.handler(req('/selector/owners')).status, 429, 'the sixth request is rate limited');
  assert.equal(api.handler({ ...req('/selector/owners'), headers: {} }).status, 401);
});

test('the connector registers with the core and lists its streams', async () => {
  const coreApi = fakeApi();
  const inlet = core.activate(coreApi);
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', inlet);
  connector.activate(api);
  assert.ok(inlet.listConnectors().some((c) => c.type === 'source-freshsales'));
  const catalog = await coreApi.invoke('inlet:discover', 'source-freshsales', config);
  assert.deepEqual(catalog.streams.map((s) => s.name), STREAMS);
  assert.deepEqual(catalog.streams.filter((s) => s.sourceDefinedCursor).map((s) => s.name), ['contacts', 'sales_accounts', 'deals']);
  api.dispose();
  coreApi.dispose();
});

test('without core 0.2.0 the connector says what to install', () => {
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', { apiVersion: 1, registerSource() {} });
  assert.throws(() => connector.activate(api), /0\.2\.0 or later/);
});
