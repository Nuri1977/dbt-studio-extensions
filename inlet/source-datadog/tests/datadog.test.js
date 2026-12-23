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
const { createDatadogApi, ORIGIN } = require('./recorded/datadogApi');

const source = () => loadConfigSource(path.join(__dirname, '..', 'connector.json'));
const config = { site: 'datadoghq.com', api_key: 'a', application_key: 'b', start_date: '2025-01-01', lookback_minutes: 15, include_audit_logs: false };
const STREAMS = ['monitors', 'dashboards', 'synthetic_tests', 'slos', 'downtimes', 'incidents', 'users', 'roles', 'teams', 'hosts', 'events'];
const NOW = '2026-12-23T10:00:00.000Z';

// The connector's vars for a config, worked out in order as the engine does.
const varsOf = (cfg, now = NOW) => {
  const scope = { config: cfg, vars: {}, now };
  for (const [name, template] of Object.entries(definition.vars)) scope.vars[name] = expr.render(template, scope);
  return scope.vars;
};

const withApi = async (fn) => {
  const api = createDatadogApi();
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

test('the site picks the API host; every documented site is offered', () => {
  assert.deepEqual(definition.spec.properties.site.enum, ['datadoghq.com', 'us3.datadoghq.com', 'us5.datadoghq.com', 'datadoghq.eu', 'ap1.datadoghq.com', 'ap2.datadoghq.com', 'ddog-gov.com']);
  assert.equal(definition.requester.base, 'https://api.{{ vars.site }}');
  assert.equal(varsOf({ site: 'datadoghq.eu' }).site, 'datadoghq.eu');
  assert.equal(varsOf({ site: 'ddog-gov.com' }).site, 'ddog-gov.com');
  assert.equal(varsOf({}).site, 'datadoghq.com');
});

test('sign-in: the API key as DD-API-KEY and the application key as DD-APPLICATION-KEY, trimmed; both secrets', () => {
  assert.deepEqual(definition.requester.auth, { type: 'header', name: 'DD-API-KEY', value: '{{ vars.api_key }}' });
  assert.deepEqual(definition.requester.headers, { 'DD-APPLICATION-KEY': '{{ vars.app_key }}' });
  const v = varsOf({ api_key: ' k1 ', application_key: '\tk2\n' });
  assert.deepEqual([v.api_key, v.app_key], ['k1', 'k2']);
  assert.equal(definition.spec.properties.api_key.secret, true);
  assert.equal(definition.spec.properties.application_key.secret, true);
  assert.deepEqual(definition.spec.required, ['site', 'api_key', 'application_key']);
});

test('error text: a list of strings (v1) or JSON:API error objects (v2)', () => {
  const [strings, objects] = definition.requester.error;
  assert.equal(expr.render(strings, { response: { errors: ['Forbidden'] } }), 'Forbidden');
  assert.equal(expr.render(strings, { response: { errors: ['a', 'b'] } }), 'a; b');
  assert.equal(expr.render(strings, { response: { errors: [{ detail: 'x' }] } }), null);
  assert.equal(expr.render(objects, { response: { errors: [{ status: '400', title: 'Bad Request', detail: 'page[size] is too large' }] } }), 'page[size] is too large');
  assert.equal(expr.render(objects, { response: { errors: [{ status: '429', title: 'Too many requests' }] } }), 'Too many requests');
  assert.equal(expr.render(objects, { response: {} }), null);
});

test('streams: Audit Trail events only when chosen; events and Audit Trail events incremental', async () => {
  assert.deepEqual((await source().streams(config)).map((s) => s.name), STREAMS);
  const streams = await source().streams({ ...config, include_audit_logs: true });
  assert.deepEqual(streams.map((s) => s.name), [...STREAMS, 'audit_logs']);
  assert.deepEqual(streams.filter((s) => s.def.incremental).map((s) => s.name), ['events', 'audit_logs']);
  for (const name of ['events', 'audit_logs']) {
    const s = streams.find((x) => x.name === name);
    assert.equal(s.def.incremental.cursor, 'timestamp');
    assert.equal(s.def.incremental.sorted, true);
    assert.equal(expr.render(s.def.incremental.lookback, { config }), '15m');
    assert.deepEqual(s.def.paginate, { type: 'token', token: '{{ response.meta.page.after }}' });
    assert.equal(s.def.request.query.sort, 'timestamp');
    assert.equal(s.def.request.query['page[limit]'], 1000);
  }
});

test('events: from and to in milliseconds, the search query or *; the start date or the last 30 days', async () => {
  const events = (await source().streams(config)).find((s) => s.name === 'events');
  const q = events.def.request.query;
  assert.equal(expr.render(q['filter[from]'], { start: '2025-01-01' }), '1735689600000');
  assert.equal(expr.render(q['filter[from]'], { start: '2026-12-01T08:00:00.123Z' }), String(Date.parse('2026-12-01T08:00:00.123Z')));
  assert.equal(expr.render(q['filter[to]'], { now: NOW }), String(Date.parse(NOW)));
  assert.equal(expr.render(q['filter[query]'], { config: { events_query: '' } }), '*');
  assert.equal(expr.render(q['filter[query]'], { config: { events_query: 'source:alert' } }), 'source:alert');
  assert.equal(varsOf({ start_date: '2025-05-05' }).events_start, '2025-05-05');
  assert.equal(varsOf({}).events_start, '2026-11-23');
});

test('Audit Trail events: ISO times, never more than 89 days back', async () => {
  const audit = (await source().streams({ ...config, include_audit_logs: true })).find((s) => s.name === 'audit_logs');
  const q = audit.def.request.query;
  const vars = varsOf(config);
  assert.equal(vars.audit_floor, '2026-09-25T10:00:00.000Z');
  assert.equal(expr.render(q['filter[from]'], { start: '2025-01-01', vars }), '2026-09-25T10:00:00.000Z');
  assert.equal(expr.render(q['filter[from]'], { start: '2026-12-01T08:00:00.123Z', vars }), '2026-12-01T08:00:00.123Z');
  assert.equal(expr.render(q['filter[to]'], { now: NOW }), NOW);
});

test('paging: page numbers from 0, offsets, a short synthetic tests page goes on', async () => {
  const streams = await source().streams(config);
  const by = Object.fromEntries(streams.map((s) => [s.name, s.def]));
  assert.deepEqual(by.monitors.paginate, { type: 'page_number', size: 100, startAt: 0 });
  assert.equal(by.monitors.request.query.page, '{{ page.number }}');
  assert.equal(by.monitors.records, '');
  for (const name of ['users', 'roles', 'teams']) {
    assert.deepEqual(by[name].paginate, { type: 'page_number', size: 100, startAt: 0 }, name);
    assert.deepEqual(by[name].request.query, { 'page[size]': 100, 'page[number]': '{{ page.number }}' }, name);
  }
  assert.equal(by.synthetic_tests.paginate.size, undefined, 'Datadog can answer a short page before the last one, so only an empty page stops');
  assert.deepEqual(by.dashboards.request.query, { count: 100, start: '{{ page.offset }}' });
  assert.deepEqual(by.slos.request.query, { limit: 100, offset: '{{ page.offset }}' });
  assert.deepEqual(by.downtimes.request.query, { 'page[limit]': 100, 'page[offset]': '{{ page.offset }}' });
  assert.deepEqual(by.incidents.request.query, { 'page[size]': 100, 'page[offset]': '{{ page.offset }}' });
  assert.equal(by.hosts.request.query.count, 1000);
  assert.equal(by.hosts.request.query.sort_field, 'name', 'a stable order while paging');
  assert.equal(varsOf(config).hosts_from, Date.parse('2026-12-16T10:00:00.000Z') / 1000);
});

test('rows: JSON:API attributes and relationships, nested event attributes, hosts keyed by name', async () => {
  const streams = await source().streams({ ...config, include_audit_logs: true });
  const by = Object.fromEntries(streams.map((s) => [s.name, s]));
  const d = by.downtimes.toRow({ id: 'dt1', attributes: { status: 'active', monitor_identifier: { monitor_tags: ['team:core'] }, created: '2025-01-01T00:00:00Z' }, relationships: { created_by: { data: { id: 'u1' } } } }, {});
  assert.deepEqual([d.id, d.status, d.monitor_id, d.monitor_tags, d.created_by_id, d.created], ['dt1', 'active', null, ['team:core'], 'u1', '2025-01-01T00:00:00.000Z']);
  const u = by.users.toRow({ id: 'u1', attributes: { email: 'a@example.com', status: 'Active' }, relationships: { roles: { data: [{ id: 'r1', type: 'roles' }, { id: 'r2', type: 'roles' }] } } }, {});
  assert.deepEqual([u.email, u.role_ids], ['a@example.com', ['r1', 'r2']]);
  assert.deepEqual(by.users.toRow({ id: 'u2', attributes: {} }, {}).role_ids, []);
  const s = by.slos.toRow({ id: 's1', created_at: 1735689600, modified_at: 1735693200 }, {});
  assert.deepEqual([s.created_at, s.modified_at], ['2025-01-01T00:00:00.000Z', '2025-01-01T01:00:00.000Z'], 'SLO times in seconds');
  const h = by.hosts.toRow({ aws_id: 'i-1', name: 'web-1', meta: { agent_version: '7.60.0', cpuCores: 4 }, last_reported_time: 1735689600 }, {});
  assert.deepEqual([h.name, h.id, h.aws_id, h.agent_version, h.cpu_cores, h.last_reported_time], ['web-1', null, 'i-1', '7.60.0', 4, '2025-01-01T00:00:00.000Z']);
  assert.equal(by.hosts.def.primaryKey, 'name');
  const e = by.events.toRow({ id: 'e1', attributes: { timestamp: '2025-01-01T00:00:00Z', message: 'm', tags: ['a:b'], attributes: { title: 'T', monitor_id: 5, evt: { id: '99' } } } }, {});
  assert.deepEqual([e.id, e.title, e.message, e.monitor_id, e.evt_id, e.tags, e.attributes.title], ['e1', 'T', 'm', 5, '99', ['a:b'], 'T']);
  const a = by.audit_logs.toRow({ id: 'a1', attributes: { timestamp: '2025-01-01T00:00:00Z', attributes: { evt: { name: 'Monitor' }, action: 'deleted', usr: { email: 'x@example.com' } } } }, {});
  assert.deepEqual([a.evt_name, a.action, a.usr_email], ['Monitor', 'deleted', 'x@example.com']);
  assert.equal(by.synthetic_tests.def.primaryKey, 'public_id');
});

test('Test source: signed in, refused keys and bad settings', async () => {
  await withApi(async (api, server) => {
    const cfg = { site: 'datadoghq.eu', api_key: api.apiKey, application_key: api.appKey };
    const ok = await source().check(cfg);
    assert.equal(ok.connectionStatus.status, 'SUCCEEDED', ok.connectionStatus.message);
    assert.equal(ok.connectionStatus.message, 'Signed in to Datadog (datadoghq.eu) as reader@example.com.');
    assert.equal(server.requests[0].path, '/api/v2/current_user');
    assert.equal(server.requests[0].headers['dd-api-key'], api.apiKey);
    assert.equal(server.requests[0].headers['dd-application-key'], api.appKey);
    const refused = await source().check({ ...cfg, api_key: 'nope' });
    assert.equal(refused.connectionStatus.status, 'FAILED');
    assert.match(refused.connectionStatus.message, /Datadog \(datadoghq\.eu\) refused the keys \(Forbidden\)\. Check that the API key and the application key belong to an organization on the datadoghq\.eu site/);
    const noApp = await source().check({ ...cfg, application_key: ' ' });
    assert.match(noApp.connectionStatus.message, /Paste a Datadog application key/);
    const noApi = await source().check({ ...cfg, api_key: '' });
    assert.match(noApi.connectionStatus.message, /Paste a Datadog API key/);
  });
});

test('the recorded API answers like Datadog: both keys, page sizes, short synthetic pages, cursors, 90 days of Audit Trail', () => {
  const api = createDatadogApi();
  const req = (p, q = {}, headers = { 'dd-api-key': api.apiKey, 'dd-application-key': api.appKey }) => ({ method: 'GET', path: p, query: new URLSearchParams(q), headers });
  assert.equal(api.handler(req('/api/v1/monitor', {}, { 'dd-api-key': api.apiKey })).status, 403, 'the application key is needed');
  assert.equal(api.handler(req('/api/v1/monitor')).json.length, 230, 'without page, every monitor');
  assert.equal(api.handler(req('/api/v2/users', { 'page[size]': '500' })).status, 400, 'page[size] at most 100');
  assert.equal(api.handler(req('/api/v1/synthetics/tests', { page_size: '100', page_number: '0' })).json.tests.length, 98, 'tests the key may not see are left out of a page');
  const first = api.handler(req('/api/v2/events', { 'filter[from]': '0', 'filter[to]': String(Date.now()), sort: 'timestamp', 'page[limit]': '1000' }));
  assert.equal(first.json.data.length, 1000);
  assert.ok(first.json.meta.page.after);
  assert.ok(Date.parse(first.json.data[0].attributes.timestamp) < Date.parse(first.json.data[1].attributes.timestamp), 'oldest first');
  assert.equal(api.handler(req('/api/v2/events', { 'filter[from]': '0', 'page[limit]': '2000' })).status, 400);
  assert.equal(api.handler(req('/api/v1/dashboard')).status, 429, 'the sixth request is rate limited');
  assert.equal(api.handler(req('/api/v2/audit/events', { 'filter[from]': '2025-01-01T00:00:00.000Z' })).status, 400, 'older than 90 days is refused');
});

test('the connector registers with the core and lists its streams', async () => {
  const coreApi = fakeApi();
  const inlet = core.activate(coreApi);
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', inlet);
  connector.activate(api);
  assert.ok(inlet.listConnectors().some((c) => c.type === 'source-datadog'));
  const catalog = await coreApi.invoke('inlet:discover', 'source-datadog', { ...config, include_audit_logs: true });
  assert.deepEqual(catalog.streams.map((s) => s.name), [...STREAMS, 'audit_logs']);
  assert.deepEqual(catalog.streams.filter((s) => s.sourceDefinedCursor).map((s) => s.name), ['events', 'audit_logs']);
  api.dispose();
  coreApi.dispose();
});

test('without core 0.2.0 the connector says what to install', () => {
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', { apiVersion: 1, registerSource() {} });
  assert.throws(() => connector.activate(api), /0\.2\.0 or later/);
});
