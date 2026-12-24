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
const { createOpsgenieApi, ORIGIN } = require('./recorded/opsgenieApi');

const source = () => loadConfigSource(path.join(__dirname, '..', 'connector.json'));
const config = { region: 'us', api_key: 'k', start_date: '2025-01-01', lookback_minutes: 5, include_incidents: true };
const STREAMS = ['alerts', 'incidents', 'users', 'teams', 'team_members', 'schedules', 'schedule_rotations', 'escalations', 'services', 'integrations', 'heartbeats'];

// The connector's vars for a config, worked out in order as the engine does.
const varsOf = (cfg) => {
  const scope = { config: cfg, vars: {}, now: '2026-12-23T10:00:00.000Z' };
  for (const [name, template] of Object.entries(definition.vars)) scope.vars[name] = expr.render(template, scope);
  return scope.vars;
};

const withApi = async (fn) => {
  const api = createOpsgenieApi();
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

test('the region picks the API host: api.opsgenie.com or api.eu.opsgenie.com', () => {
  assert.deepEqual(definition.spec.properties.region.enum, ['us', 'eu']);
  assert.equal(definition.requester.base, 'https://{{ vars.host }}');
  assert.equal(varsOf({ region: 'us' }).host, 'api.opsgenie.com');
  assert.equal(varsOf({ region: 'eu' }).host, 'api.eu.opsgenie.com');
  assert.equal(varsOf({}).host, 'api.opsgenie.com');
});

test('sign-in: the key as Authorization: GenieKey, trimmed, a pasted GenieKey word dropped; a secret', () => {
  assert.deepEqual(definition.requester.auth, { type: 'header', name: 'authorization', value: 'GenieKey {{ vars.api_key }}' });
  assert.equal(varsOf({ api_key: ' abc-123 \n' }).api_key, 'abc-123');
  assert.equal(varsOf({ api_key: 'GenieKey abc-123' }).api_key, 'abc-123');
  assert.equal(definition.spec.properties.api_key.secret, true);
  assert.deepEqual(definition.spec.required, ['region', 'api_key']);
});

test('error text: Opsgenie\'s message, else its result', () => {
  const [message, result] = definition.requester.error;
  assert.equal(expr.render(message, { response: { message: 'Could not authenticate', took: 0, requestId: 'r' } }), 'Could not authenticate');
  assert.equal(expr.render(message, { response: { result: 'x' } }), null);
  assert.equal(expr.render(result, { response: { result: 'Request will be processed' } }), 'Request will be processed');
});

test('streams: incidents and services only when chosen; alerts and incidents incremental on updated_at', async () => {
  assert.deepEqual((await source().streams(config)).map((s) => s.name), STREAMS);
  const without = await source().streams({ ...config, include_incidents: false });
  assert.deepEqual(without.map((s) => s.name), STREAMS.filter((s) => s !== 'incidents' && s !== 'services'));
  const streams = await source().streams(config);
  assert.deepEqual(streams.filter((s) => s.def.incremental).map((s) => s.name), ['alerts', 'incidents']);
  for (const name of ['alerts', 'incidents']) {
    const s = streams.find((x) => x.name === name);
    assert.equal(s.def.incremental.cursor, 'updated_at');
    assert.equal(s.def.incremental.sorted, undefined, 'newest first, so state is saved when the read ends');
    assert.equal(expr.render(s.def.incremental.start, { config }), '2025-01-01');
    assert.equal(expr.render(s.def.incremental.lookback, { config }), '5m');
    assert.equal(expr.render(s.def.incremental.lookback, { config: {} }), '5m');
    assert.deepEqual(s.def.paginate, { type: 'offset', size: 100 });
    assert.equal(s.def.dedupe, true, 'a change while paging moves a record to the front, so a page can repeat one');
    assert.deepEqual({ sort: s.def.request.query.sort, order: s.def.request.query.order, limit: s.def.request.query.limit }, { sort: 'updatedAt', order: 'desc', limit: 100 });
  }
});

test('alerts: only those changed since where the read starts are kept, so a page reaching older ones stops the read; the search query when set', async () => {
  const alerts = (await source().streams(config)).find((s) => s.name === 'alerts');
  const where = alerts.def.records.where;
  assert.equal(expr.truthy(expr.render(where, { start: '2025-01-01', record: { updatedAt: '2025-01-01T00:00:00.000Z' } })), true);
  assert.equal(expr.truthy(expr.render(where, { start: '2025-01-01', record: { updatedAt: '2024-12-31T23:59:59.999Z' } })), false);
  assert.equal(expr.truthy(expr.render(where, { start: null, record: { updatedAt: '2020-01-01T00:00:00Z' } })), true, 'no start date: every alert');
  assert.equal(expr.render(alerts.def.request.query.query, { config: { alerts_query: '' } }), null);
  assert.equal(expr.render(alerts.def.request.query.query, { config: { alerts_query: 'teams:ops' } }), 'teams:ops');
});

test('lists: users and services by offset, 100 a page, in a stable order; schedules with their rotations', async () => {
  const by = Object.fromEntries((await source().streams(config)).map((s) => [s.name, s.def]));
  assert.deepEqual(by.users.request.query, { limit: 100, offset: '{{ page.offset }}', order: 'asc', sort: 'username' });
  assert.deepEqual(by.services.request.query, { limit: 100, offset: '{{ page.offset }}', order: 'asc', sort: 'name' });
  for (const name of ['teams', 'schedules', 'escalations', 'integrations', 'heartbeats', 'team_members']) assert.equal(by[name].paginate, undefined, `${name} comes whole`);
  assert.equal(by.schedules.request.query.expand, 'rotation');
  assert.deepEqual(by.schedule_rotations.records, { path: 'data', each: 'rotations' });
  assert.deepEqual(by.team_members.slices, { type: 'parent', stream: 'teams' });
  assert.deepEqual(by.team_members.primaryKey, ['team_id', 'user_id']);
  assert.equal(by.heartbeats.records, 'data.heartbeats');
  assert.equal(by.heartbeats.primaryKey, 'name');
});

test('rows: camelCase fields to columns, reports, owner teams, rotations with their schedule, member roles', async () => {
  const by = Object.fromEntries((await source().streams(config)).map((s) => [s.name, s]));
  const a = by.alerts.toRow({ id: 'a1', tinyId: '7', isSeen: true, snoozedUntil: '2025-01-02T00:00:00Z', integration: { name: 'Datadog' }, report: { ackTime: 15000, closedBy: 'x@example.com' }, updatedAt: '2025-01-01T00:00:00Z' }, {});
  assert.deepEqual([a.tiny_id, a.is_seen, a.snoozed_until, a.integration_name, a.ack_time, a.close_time, a.closed_by, a.updated_at], ['7', true, '2025-01-02T00:00:00.000Z', 'Datadog', 15000, null, 'x@example.com', '2025-01-01T00:00:00.000Z']);
  const u = by.users.toRow({ id: 'u1', fullName: 'A B', role: { id: 'Admin', name: 'Admin' }, userAddress: { city: 'Skopje' } }, {});
  assert.deepEqual([u.full_name, u.role_name, u.user_address.city], ['A B', 'Admin', 'Skopje']);
  const r = by.schedule_rotations.toRow({ id: 'r1', startDate: '2025-01-01T00:00:00Z', timeRestriction: { type: 'time-of-day' } }, { parent: { id: 's1', name: 'Primary' } });
  assert.deepEqual([r.schedule_id, r.schedule_name, r.start_date, r.time_restriction.type], ['s1', 'Primary', '2025-01-01T00:00:00.000Z', 'time-of-day']);
  const m = by.team_members.toRow({ user: { id: 'u1', username: 'a@example.com' } }, { slice: { parent: { id: 't1', name: 'ops' } } });
  assert.deepEqual(m, { team_id: 't1', team_name: 'ops', user_id: 'u1', username: 'a@example.com', role: 'user' });
  const s = by.schedules.toRow({ id: 's1', ownerTeam: { id: 't1', name: 'ops' }, rotations: [{}, {}] }, {});
  assert.deepEqual([s.owner_team_id, s.rotation_count], ['t1', 2]);
  assert.equal(by.schedules.toRow({ id: 's2' }, {}).rotation_count, 0);
  const h = by.heartbeats.toRow({ name: 'hb', intervalUnit: 'minutes', alertTags: ['a'] }, {});
  assert.deepEqual([h.interval_unit, h.alert_tags, h.owner_team_id], ['minutes', ['a'], null]);
});

test('Test source: signed in, refused key and bad settings', async () => {
  await withApi(async (api, server) => {
    const cfg = { region: 'eu', api_key: api.apiKey };
    const ok = await source().check(cfg);
    assert.equal(ok.connectionStatus.status, 'SUCCEEDED', ok.connectionStatus.message);
    assert.equal(ok.connectionStatus.message, 'Signed in to the Opsgenie account rosetta-test (eu, Standard plan).');
    assert.equal(server.requests[0].path, '/v2/account');
    assert.equal(server.requests[0].headers.authorization, `GenieKey ${api.apiKey}`);
    const refused = await source().check({ ...cfg, api_key: 'nope' });
    assert.equal(refused.connectionStatus.status, 'FAILED');
    assert.match(refused.connectionStatus.message, /Opsgenie \(eu\) refused the API key \(Could not authenticate\)\. Check that the key belongs to an enabled API integration of an account in the eu region/);
    const noKey = await source().check({ ...cfg, api_key: ' ' });
    assert.match(noKey.connectionStatus.message, /Paste the API key of an Opsgenie API integration/);
    const badRegion = await source().check({ ...cfg, region: 'ap' });
    assert.match(badRegion.connectionStatus.message, /The region is us/);
  });
});

test('the recorded API answers like Opsgenie: GenieKey, limit at most 100, under 20K, sort and order, paging links, one 429', () => {
  const api = createOpsgenieApi();
  const req = (p, q = {}, auth = `GenieKey ${api.apiKey}`) => ({ method: 'GET', path: p, query: new URLSearchParams(q), headers: { authorization: auth } });
  assert.equal(api.handler(req('/v2/alerts', {}, `Bearer ${api.apiKey}`)).status, 401);
  assert.equal(api.handler(req('/v2/alerts', { limit: '200' })).status, 422, 'limit at most 100');
  const capped = api.handler(req('/v2/alerts', { offset: '19900', limit: '100' }));
  assert.equal(capped.status, 422);
  assert.match(capped.json.message, /lower than 20K/);
  const first = api.handler(req('/v2/alerts', { sort: 'updatedAt', order: 'desc', limit: '100' }));
  assert.equal(first.json.data.length, 100);
  assert.ok(first.json.data[0].updatedAt > first.json.data[1].updatedAt, 'newest change first');
  assert.ok(first.json.paging.next);
  assert.equal(api.handler(req('/v2/alerts', { query: 'priority:P1', limit: '100' })).json.data.length, 100, 'a search query');
  assert.equal(api.handler(req('/v2/alerts', { sort: 'nope' })).status, 429, 'the fifth request is rate limited');
  assert.equal(api.handler(req('/v2/alerts', { sort: 'nope' })).status, 422);
  assert.equal(api.handler(req('/v2/users')).json.data.length, 100, 'users: 100 by default');
  assert.equal(api.handler(req('/v2/users', { offset: '200' })).json.paging.next, undefined, 'no next link on the last page');
  assert.equal(api.handler(req('/v2/schedules')).json.data[2].rotations.length, 0, 'rotations only with expand=rotation');
  assert.equal(api.handler(req('/v2/schedules', { expand: 'rotation' })).json.data[2].rotations.length, 3);
  assert.equal(api.handler(req('/v2/teams/nope')).status, 404);
});

test('the connector registers with the core and lists its streams', async () => {
  const coreApi = fakeApi();
  const inlet = core.activate(coreApi);
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', inlet);
  connector.activate(api);
  assert.ok(inlet.listConnectors().some((c) => c.type === 'source-opsgenie'));
  const catalog = await coreApi.invoke('inlet:discover', 'source-opsgenie', config);
  assert.deepEqual(catalog.streams.map((s) => s.name), STREAMS);
  assert.deepEqual(catalog.streams.filter((s) => s.sourceDefinedCursor).map((s) => s.name), ['alerts', 'incidents']);
  api.dispose();
  coreApi.dispose();
});

test('without core 0.2.0 the connector says what to install', () => {
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', { apiVersion: 1, registerSource() {} });
  assert.throws(() => connector.activate(api), /0\.2\.0 or later/);
});
