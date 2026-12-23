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
const { createCalendlyApi } = require('./recorded/calendlyApi');

const source = () => loadConfigSource(path.join(__dirname, '..', 'connector.json'));
const config = { access_token: 't', scope: 'organization', start_date: '2025-01-01', activity_log: false, lookback_minutes: 10 };
const streamOf = async (cfg, name) => (await source().streams(cfg)).find((s) => s.name === name);

// The connector's vars for a config, worked out in order as the engine does.
const varsOf = (cfg) => {
  const scope = { config: cfg, vars: {} };
  for (const [name, template] of Object.entries(definition.vars)) scope.vars[name] = expr.render(template, scope);
  return scope.vars;
};

// Runs fn with the recorded API answering for api.calendly.com.
const withApi = async (fn) => {
  const api = createCalendlyApi();
  const server = await startApi(api.handler);
  redirect({ 'https://api.calendly.com': server });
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

test('sign-in: the personal access token as a Bearer token, kept as a secret', () => {
  assert.deepEqual(definition.requester.auth, { type: 'bearer', token: '{{ config.access_token | trim }}' });
  assert.equal(definition.spec.properties.access_token.secret, true);
  assert.equal(definition.requester.base, 'https://api.calendly.com');
  assert.deepEqual(definition.spec.required, ['access_token']);
});

test('scope: organization by default, user on request; the activity log only when asked, for an organization', () => {
  assert.deepEqual(varsOf({}), { org: true, activity: false });
  assert.deepEqual(varsOf({ scope: 'user', activity_log: true }), { org: false, activity: false });
  assert.deepEqual(varsOf({ scope: 'organization', activity_log: true }), { org: true, activity: true });
});

test('streams for an organization, for one user, and with the activity log', async () => {
  const names = async (cfg) => (await source().streams(cfg)).map((s) => s.name);
  assert.deepEqual(await names(config), ['current_user', 'organization_memberships', 'groups', 'event_types', 'scheduled_events', 'scheduled_event_invitees', 'routing_forms', 'routing_form_submissions']);
  assert.deepEqual(await names({ ...config, scope: 'user' }), ['current_user', 'organization_memberships', 'event_types', 'scheduled_events', 'scheduled_event_invitees']);
  assert.deepEqual((await names({ ...config, activity_log: true })).slice(-1), ['activity_log_entries']);
});

test('organization or user: the query names one of them from the signed-in user', async () => {
  const parent = { uri: 'https://api.calendly.com/users/U1', current_organization: 'https://api.calendly.com/organizations/O1' };
  const events = await streamOf(config, 'scheduled_events');
  const q = events.def.request.query;
  const scope = (cfg) => ({ config: cfg, vars: varsOf(cfg), slice: { parent } });
  assert.equal(expr.render(q.organization, scope(config)), parent.current_organization);
  assert.equal(expr.render(q.user, scope(config)), null);
  assert.equal(expr.render(q.organization, scope({ ...config, scope: 'user' })), null);
  assert.equal(expr.render(q.user, scope({ ...config, scope: 'user' })), parent.uri);
  assert.equal(expr.render(q.min_start_time, scope(config)), '2025-01-01T00:00:00.000Z');
  assert.equal(expr.render(q.min_start_time, scope({ ...config, start_date: '' })), null);
  assert.equal(q.sort, 'start_time:asc');
  assert.equal(q.count, 100);
});

test('paging follows pagination.next_page until it is null', async () => {
  const events = await streamOf(config, 'scheduled_events');
  assert.deepEqual(events.def.paginate, { type: 'next_url', url: '{{ response.pagination.next_page }}' });
  assert.equal(expr.render(events.def.paginate.url, { response: { pagination: { next_page: null } } }), null);
  const me = await streamOf(config, 'current_user');
  assert.deepEqual(me.def.paginate, { type: 'none' });
  assert.equal(me.def.request.query.count, null, 'no count on /users/me');
});

test('rows: an event with its counts and cancellation, an invitee with its event and no-show', async () => {
  const events = await streamOf(config, 'scheduled_events');
  const body = {
    collection: [{ uri: 'https://api.calendly.com/scheduled_events/EV1', name: 'Demo', status: 'canceled', start_time: '2025-02-03T10:00:00.000000Z', end_time: '2025-02-03T10:30:00.000000Z', event_type: 'https://api.calendly.com/event_types/ET1', location: { type: 'zoom', location: 'https://zoom.us/j/1' }, invitees_counter: { total: 2, active: 0, limit: 5 }, created_at: '2025-01-30T08:00:00.123456Z', updated_at: '2025-02-01T08:00:00.123456Z', cancellation: { canceler_type: 'host' }, extra: 1 }],
    pagination: { count: 1, next_page: null },
  };
  const found = selectRecords(body, events.def.records, {}, {}, {});
  const row = events.toRow(found[0].record, {});
  assert.deepEqual([row.uuid, row.status, row.start_time, row.location_type, row.invitees_total, row.invitees_active, row.invitees_limit, row.created_at], ['EV1', 'canceled', '2025-02-03T10:00:00.000Z', 'zoom', 2, 0, 5, '2025-01-30T08:00:00.123Z']);
  assert.deepEqual(row.cancellation, { canceler_type: 'host' });
  assert.equal('extra' in row, false);
  const invitees = await streamOf(config, 'scheduled_event_invitees');
  assert.equal(invitees.def.request.path, '/scheduled_events/{{ slice.parent.uuid }}/invitees');
  const inv = invitees.toRow({ uri: 'https://api.calendly.com/scheduled_events/EV1/invitees/I1', email: 'a@example.org', no_show: { uri: 'x' }, tracking: { utm_source: 'ads' } }, { slice: { parent: { uri: 'https://api.calendly.com/scheduled_events/EV1', uuid: 'EV1' } } });
  assert.deepEqual([inv.event, inv.no_show, inv.utm_source], ['https://api.calendly.com/scheduled_events/EV1', true, 'ads']);
  assert.equal(invitees.toRow({ uri: 'u', no_show: null }, { slice: { parent: { uri: 'e' } } }).no_show, false);
});

test('only the activity log is incremental, on occurred_at with a look-back, oldest first', async () => {
  const streams = await source().streams({ ...config, activity_log: true });
  assert.deepEqual(streams.filter((s) => s.def.incremental).map((s) => s.name), ['activity_log_entries']);
  const log = streams.find((s) => s.name === 'activity_log_entries');
  assert.equal(log.def.incremental.cursor, 'occurred_at');
  assert.equal(log.def.incremental.sorted, true);
  assert.equal(expr.toSeconds(expr.render(log.def.incremental.lookback, { config: { lookback_minutes: 15 } })), 900);
  assert.equal(expr.render(log.def.request.query.min_occurred_at, { start: '2025-03-01T00:00:00.000Z' }), '2025-03-01T00:00:00.000Z');
  assert.equal(expr.render(log.def.request.query.min_occurred_at, { start: null }), null);
  assert.equal(log.def.request.query.count, 1000);
});

test('Test source: signed in, a refused token, and a token without users:read', async () => {
  await withApi(async (api, server) => {
    const ok = await source().check({ ...config, access_token: api.token });
    assert.equal(ok.connectionStatus.status, 'SUCCEEDED');
    assert.match(ok.connectionStatus.message, /Signed in to Calendly as Rosetta Admin \(admin@example\.com\); reading the whole organization/);
    const mine = await source().check({ ...config, access_token: api.token, scope: 'user' });
    assert.match(mine.connectionStatus.message, /only your own events/);
    const bad = await source().check({ ...config, access_token: 'nope' });
    assert.equal(bad.connectionStatus.status, 'FAILED');
    assert.match(bad.connectionStatus.message, /Calendly refused the personal access token: The access token is invalid\./);
    assert.equal(server.requests[0].path, '/users/me');
    assert.equal(server.requests[0].headers.authorization, `Bearer ${api.token}`);
  });
  const scoped = await startApi(() => ({ status: 403, json: { title: 'Permission Denied', message: 'The token does not have the required scope: users:read' } }));
  redirect({ 'https://api.calendly.com': scoped });
  try {
    const status = await source().check(config);
    assert.equal(status.connectionStatus.status, 'FAILED');
    assert.match(status.connectionStatus.message, /may not read your user: The token does not have the required scope: users:read\. Give the token the users:read scope/);
  } finally {
    await scoped.close();
    delete process.env.INLET_HTTP_REDIRECT;
  }
});

test('one user: events and event types are asked for with user=, not organization=', async () => {
  await withApi(async (api, server) => {
    const cfg = { ...config, access_token: api.token, scope: 'user' };
    const events = await streamOf(cfg, 'scheduled_events');
    const rows = [];
    for await (const slice of events.streamSlices({ syncMode: 'full_refresh', streamState: null })) {
      for await (const row of events.readRecords({ syncMode: 'full_refresh', streamSlice: slice, streamState: null })) rows.push(row);
    }
    assert.equal(rows.length, 20, 'the 20 events of member 0 since the start date');
    const asked = server.requests.filter((r) => r.path === '/scheduled_events');
    assert.ok(asked.every((r) => r.query.get('user') === 'https://api.calendly.com/users/USRREC000000000' && !r.query.has('organization')));
  });
});

test('a 400 from Calendly carries its message into the error', async () => {
  const bad = await startApi(() => ({ status: 400, json: { title: 'Invalid Argument', message: 'The supplied parameters are invalid.', details: [{ parameter: 'count', message: 'must be between 1 and 100' }] } }));
  redirect({ 'https://api.calendly.com': bad });
  try {
    const status = await source().check(config);
    assert.equal(status.connectionStatus.status, 'FAILED');
    assert.match(status.connectionStatus.message, /The supplied parameters are invalid/);
  } finally {
    await bad.close();
    delete process.env.INLET_HTTP_REDIRECT;
  }
});

test('the connector registers with the core and lists its streams', async () => {
  const coreApi = fakeApi();
  const inlet = core.activate(coreApi);
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', inlet);
  connector.activate(api);
  assert.ok(inlet.listConnectors().some((c) => c.type === 'source-calendly'));
  const catalog = await coreApi.invoke('inlet:discover', 'source-calendly', { ...config, activity_log: true });
  assert.equal(catalog.streams.length, 9);
  assert.deepEqual(catalog.streams.filter((s) => s.sourceDefinedCursor).map((s) => s.name), ['activity_log_entries']);
  assert.ok(catalog.streams.every((s) => JSON.stringify(s.sourceDefinedPrimaryKey) === JSON.stringify([['uri']])));
  api.dispose();
  coreApi.dispose();
});

test('without core 0.2.0 the connector says what to install', () => {
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', { apiVersion: 1, registerSource() {} });
  assert.throws(() => connector.activate(api), /0\.2\.0 or later/);
});
