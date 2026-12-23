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
const { createCloseApi, ORIGIN } = require('./recorded/closeApi');

const source = () => loadConfigSource(path.join(__dirname, '..', 'connector.json'));
const config = { api_key: 'k', start_date: '2025-01-01', lookback_hours: 24 };
const STREAMS = ['leads', 'contacts', 'opportunities', 'activities', 'tasks', 'users', 'pipelines', 'lead_statuses', 'opportunity_statuses'];

const withApi = async (fn) => {
  const api = createCloseApi();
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

test('sign-in: HTTP Basic with the API key as the username and no password; the key is a secret', () => {
  assert.deepEqual(definition.requester.auth, { type: 'basic', username: '{{ vars.api_key }}', password: '' });
  assert.equal(expr.render(definition.vars.api_key, { config: { api_key: ' abc ' } }), 'abc');
  assert.equal(definition.spec.properties.api_key.secret, true);
  assert.equal(definition.requester.base, 'https://api.close.com/api/v1');
});

test('error text: field errors, a list of errors, or the error alone', () => {
  const [fields, list, error] = definition.requester.error;
  assert.equal(expr.render(fields, { response: { error: 'Invalid request', 'field-errors': { _order_by: 'Must be one of date_updated.' } } }), 'Invalid request: {"_order_by":"Must be one of date_updated."}');
  assert.equal(expr.render(fields, { response: { error: 'Unauthorized' } }), null);
  assert.equal(expr.render(list, { response: { error: 'Bad', errors: ['one', 'two'] } }), 'Bad: one; two');
  assert.equal(expr.render(error, { response: { error: 'The API key or OAuth token is not valid.' } }), 'The API key or OAuth token is not valid.');
});

test('custom fields: the custom.cf_ keys gathered into one object, null when there are none', () => {
  assert.deepEqual(hooks.customFields({ id: 'lead_1', 'custom.cf_a': 'x', 'custom.cf_b': 3, custom: { old: 1 }, name: 'n' }), { cf_a: 'x', cf_b: 3 });
  assert.equal(hooks.customFields({ id: 'lead_1' }), null);
  assert.equal(hooks.customFields(null), null);
});

test('opportunities and tasks ask for changes since the cursor, oldest first; tasks of every kind', async () => {
  const streams = await source().streams(config);
  assert.deepEqual(streams.map((s) => s.name), STREAMS);
  for (const name of ['opportunities', 'tasks']) {
    const s = streams.find((x) => x.name === name);
    const q = s.def.request.query;
    assert.equal(expr.render(q.date_updated__gte, { start: '2025-01-01' }), '2025-01-01T00:00:00.000Z');
    assert.equal(expr.render(q.date_updated__gte, { start: null }), null);
    assert.equal(q._order_by, 'date_updated');
    assert.equal(q._limit, 100);
    assert.equal(expr.render(q._skip, { page: { offset: 200 } }), 200);
    assert.equal(s.def.incremental.cursor, 'date_updated');
    assert.equal(s.def.incremental.sorted, true);
    assert.equal(expr.render(s.def.incremental.lookback, { config }), '24h');
    assert.equal(s.def.paginate.type, 'offset');
    assert.equal(expr.render(s.def.paginate.stop, { response: { has_more: false } }), true);
    assert.equal(expr.render(s.def.paginate.stop, { response: { has_more: true } }), false);
  }
  assert.equal(streams.find((x) => x.name === 'tasks').def.request.query._type, 'all');
});

test('leads come newest change first: the read stops at the start and keeps nothing older', async () => {
  const streams = await source().streams(config);
  const leads = streams.find((x) => x.name === 'leads');
  assert.equal(leads.def.incremental.cursor, 'date_updated');
  assert.equal(leads.def.incremental.filter, true);
  assert.equal(Object.keys(leads.def.request.query).some((k) => k.startsWith('date_')), false, 'the lead list takes no date filter');
  const stop = (data, start, hasMore = true) => expr.render(leads.def.paginate.stop, { start, response: { data, has_more: hasMore } });
  assert.equal(stop([{ date_updated: '2025-02-01T00:00:00.000000+00:00' }, { date_updated: '2024-12-31T23:00:00.000000+00:00' }], '2025-01-01'), true);
  assert.equal(stop([{ date_updated: '2025-02-01T00:00:00.000000+00:00' }], '2025-01-01'), false);
  assert.equal(stop([{ date_updated: '2025-02-01T00:00:00.000000+00:00' }], '2025-01-01', false), true);
  assert.ok(!stop([{ date_updated: '2020-01-01T00:00:00+00:00' }], null));
  const keep = (record, start) => selectRecords({ data: [record] }, leads.def.records, { start }, {}, {}).length;
  assert.equal(keep({ date_updated: '2024-12-31T23:59:59.000000+00:00' }, '2025-01-01'), 0);
  assert.equal(keep({ date_updated: '2025-01-01T00:00:00.000000+00:00' }, '2025-01-01'), 1);
  assert.equal(keep({ date_updated: '2001-01-01T00:00:00+00:00' }, null), 1);
});

test('activities: made since the cursor and before the sync started; contacts and lookups are full refresh', async () => {
  const streams = await source().streams(config);
  const acts = streams.find((x) => x.name === 'activities');
  assert.equal(expr.render(acts.def.request.query.date_created__gte, { start: '2025-01-01' }), '2025-01-01T00:00:00.000Z');
  assert.equal(expr.render(acts.def.request.query.date_created__lt, { now: '2026-01-02T03:04:05.000Z' }), '2026-01-02T03:04:05.000Z');
  assert.equal(acts.def.request.query._order_by, undefined);
  assert.equal(acts.def.incremental.cursor, 'date_created');
  for (const name of ['contacts', 'users', 'pipelines', 'lead_statuses', 'opportunity_statuses']) assert.equal(streams.find((x) => x.name === name).def.incremental, undefined, name);
  for (const name of ['pipelines', 'lead_statuses', 'opportunity_statuses']) {
    const s = streams.find((x) => x.name === name);
    assert.equal(s.def.paginate, undefined, `${name} comes whole`);
    assert.equal(s.def.request.query, undefined);
  }
});

test('rows: activity details kept whole, custom fields, first email and phone', async () => {
  const streams = await source().streams(config);
  const acts = streams.find((x) => x.name === 'activities');
  const call = { id: 'acti_1', _type: 'Call', lead_id: 'lead_1', direction: 'outbound', duration: 91, disposition: 'answered', date_created: '2025-01-01T10:00:00.123000+00:00', extra: 1 };
  const row = acts.toRow(call, {});
  assert.deepEqual([row.id, row.type, row.direction, row.duration], ['acti_1', 'Call', 'outbound', 91]);
  assert.equal(row.date_created, '2025-01-01T10:00:00.123Z');
  assert.equal(row.details.disposition, 'answered');
  assert.equal('extra' in row, false);
  const contacts = streams.find((x) => x.name === 'contacts');
  const c = contacts.toRow({ id: 'cont_1', emails: [{ email: 'a@example.com', type: 'office' }], phones: [], 'custom.cf_x': 'y' }, {});
  assert.deepEqual([c.email, c.phone, c.custom_fields], ['a@example.com', null, { cf_x: 'y' }]);
  const leads = streams.find((x) => x.name === 'leads');
  const l = leads.toRow({ id: 'lead_1', contacts: [{}, {}], opportunities: [] }, {});
  assert.deepEqual([l.contact_count, l.opportunity_count, l.custom_fields], [2, 0, null]);
  const opps = streams.find((x) => x.name === 'opportunities');
  const o = opps.toRow({ id: 'oppo_1', value: 5000, date_won: '2025-02-03', status_type: 'won' }, {});
  assert.deepEqual([o.value, o.date_won, o.status_type], [5000, '2025-02-03', 'won']);
});

test('Test source: signed in, a refused key, an empty key', async () => {
  await withApi(async (api, server) => {
    const ok = await source().check({ api_key: api.apiKey });
    assert.equal(ok.connectionStatus.status, 'SUCCEEDED', ok.connectionStatus.message);
    assert.equal(ok.connectionStatus.message, 'Signed in to Close as First0 Last0 (user0@example.com), organization Rosetta Test.');
    assert.equal(server.requests[0].path, '/api/v1/me/');
    assert.equal(server.requests[0].headers.authorization, `Basic ${Buffer.from(`${api.apiKey}:`).toString('base64')}`);
    const refused = await source().check({ api_key: 'nope' });
    assert.equal(refused.connectionStatus.status, 'FAILED');
    assert.match(refused.connectionStatus.message, /Close refused the API key \(The API key or OAuth token is not valid\.\)/);
    const empty = await source().check({ api_key: ' ' });
    assert.match(empty.connectionStatus.message, /Paste a Close API key/);
  });
});

test('Test source: an inactive key or a missing scope is named', () => {
  const rule = definition.check.errors.find((e) => e.status === 403);
  assert.equal(expr.render(rule.message, { error: 'API key is not active', response: { error_code: 'inactive_api_key' } }), 'Close signed in, but the API key may not read this (API key is not active); the key is switched off.');
  assert.equal(expr.render(rule.message, { error: 'Insufficient scope', response: { error_code: 'insufficient_scope', required_scope: 'leads:read' } }), 'Close signed in, but the API key may not read this (Insufficient scope); it needs the leads:read scope.');
});

test('the recorded API answers like Close: lead tasks by default, no date filter on leads, a bad order refused', () => {
  const api = createCloseApi();
  const req = (p, q = {}) => ({ method: 'GET', path: `/api/v1${p}`, query: new URLSearchParams(q), headers: { authorization: `Basic ${Buffer.from(`${api.apiKey}:`).toString('base64')}` } });
  assert.ok(api.handler(req('/task/')).json.data.every((t) => t._type === 'lead'));
  assert.equal(api.handler(req('/lead/', { date_updated__gte: '2025-01-01' })).status, 400);
  assert.equal(api.handler(req('/opportunity/', { _order_by: 'name' })).status, 400);
  assert.equal(api.handler(req('/activity/', { _order_by: 'date_created' })).status, 400);
  const leads = api.handler(req('/lead/')).json;
  assert.equal(leads.has_more, true);
  assert.ok(leads.data[0].date_updated > leads.data[1].date_updated, 'most recently updated first');
  assert.equal(api.handler(req('/pipeline/')).json.has_more, false);
  assert.equal(api.handler(req('/user/')).status, 429, 'the seventh call is rate limited');
  assert.equal(api.handler({ ...req('/me/'), headers: {} }).status, 401);
});

test('the connector registers with the core and lists its streams', async () => {
  const coreApi = fakeApi();
  const inlet = core.activate(coreApi);
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', inlet);
  connector.activate(api);
  assert.ok(inlet.listConnectors().some((c) => c.type === 'source-close'));
  const catalog = await coreApi.invoke('inlet:discover', 'source-close', config);
  assert.deepEqual(catalog.streams.map((s) => s.name), STREAMS);
  assert.deepEqual(catalog.streams.filter((s) => s.sourceDefinedCursor).map((s) => s.name), ['leads', 'opportunities', 'activities', 'tasks']);
  api.dispose();
  coreApi.dispose();
});

test('without core 0.2.0 the connector says what to install', () => {
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', { apiVersion: 1, registerSource() {} });
  assert.throws(() => connector.activate(api), /0\.2\.0 or later/);
});
