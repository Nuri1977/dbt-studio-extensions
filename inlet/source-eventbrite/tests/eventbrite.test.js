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
const hooks = require('../hooks');
const { createEventbriteApi, ORIGIN } = require('./recorded/eventbriteApi');

const source = () => loadConfigSource(path.join(__dirname, '..', 'connector.json'), { hooks });
const config = { private_token: 't', organization_ids: '', start_date: '2025-01-01', lookback_minutes: 10 };
const STREAMS = ['organizations', 'events', 'venues', 'ticket_classes', 'attendees', 'orders', 'categories'];
const varsOf = (cfg) => {
  const scope = { config: cfg, vars: {} };
  for (const [name, template] of Object.entries(definition.vars)) scope.vars[name] = expr.render(template, scope);
  return scope.vars;
};
const withApi = async (fn) => {
  const api = createEventbriteApi();
  const server = await startApi(api.handler);
  redirect({ [ORIGIN]: server });
  try { await fn(api, server); } finally { await server.close(); delete process.env.INLET_HTTP_REDIRECT; }
};

test('the connector config has no problems', () => {
  assert.deepEqual(validateDefinition(definition, { hooks }), []);
});

test('sign-in: the private token as a bearer token, trimmed; a secret', () => {
  assert.deepEqual(definition.requester.auth, { type: 'bearer', token: '{{ vars.token }}' });
  assert.equal(varsOf({ private_token: ' abc\n' }).token, 'abc');
  assert.equal(definition.spec.properties.private_token.secret, true);
  assert.deepEqual(varsOf({ organization_ids: '1, 2,' }).org_ids, ['1', '2']);
  assert.deepEqual(varsOf({}).org_ids, []);
});

test('changed_since: whole seconds in UTC with a Z', () => {
  assert.equal(hooks.eventbriteTime('2025-01-01'), '2025-01-01T00:00:00Z');
  assert.equal(hooks.eventbriteTime('2025-03-04T10:20:30.999Z'), '2025-03-04T10:20:30Z');
  assert.equal(hooks.eventbriteTime('2025-03-04T10:20:30+02:00'), '2025-03-04T08:20:30Z');
  assert.equal(hooks.eventbriteTime(null), null);
});

test('streams: continuation paging everywhere; attendees and orders incremental on changed', async () => {
  const streams = await source().streams(config);
  assert.deepEqual(streams.map((s) => s.name), STREAMS);
  const pg = definition.defaults.paginate;
  assert.equal(expr.render(pg.token, { response: { pagination: { has_more_items: true, continuation: 'abc' } } }), 'abc');
  assert.equal(expr.render(pg.token, { response: { pagination: { has_more_items: false } } }), null);
  for (const s of streams) assert.equal(s.def.request.query.continuation, '{{ page.token }}', s.name);
  assert.deepEqual(streams.filter((s) => s.def.incremental).map((s) => s.name), ['attendees', 'orders']);
  const by = Object.fromEntries(streams.map((s) => [s.name, s.def]));
  assert.equal(by.attendees.request.query.status, 'all');
  assert.equal(expr.render(by.attendees.incremental.lookback, { config }), '10m');
  assert.equal(by.events.request.query.status, 'all');
});

test('rows: money in major units, nested names and times', async () => {
  const by = Object.fromEntries((await source().streams(config)).map((s) => [s.name, s]));
  const t = by.ticket_classes.toRow({ id: 'tc', cost: { currency: 'USD', value: 2599 }, fee: { currency: 'USD', value: 199 } }, { slice: { parent: { id: 'e1' } } });
  assert.deepEqual([t.event_id, t.cost, t.fee, t.currency], ['e1', 25.99, 1.99, 'USD']);
  const free = by.ticket_classes.toRow({ id: 'tc2', free: true, cost: null }, { slice: { parent: { id: 'e1' } } });
  assert.deepEqual([free.cost, free.currency], [null, null]);
  const e = by.events.toRow({ id: '1', name: { text: 'N' }, start: { utc: '2025-01-01T10:00:00Z', timezone: 'Europe/Berlin', local: '2025-01-01T11:00:00' } }, {});
  assert.deepEqual([e.name, e.start_utc, e.timezone], ['N', '2025-01-01T10:00:00.000Z', 'Europe/Berlin']);
});

test('Test source: signed in, refused token, bad settings', async () => {
  await withApi(async (api, server) => {
    const ok = await source().check({ ...config, private_token: api.token });
    assert.equal(ok.connectionStatus.status, 'SUCCEEDED', ok.connectionStatus.message);
    assert.equal(ok.connectionStatus.message, 'Signed in to Eventbrite as Acme Events (events@example.com).');
    assert.equal(server.requests[0].path, '/v3/users/me/');
    const refused = await source().check({ ...config, private_token: 'nope' });
    assert.equal(refused.connectionStatus.status, 'FAILED');
    assert.match(refused.connectionStatus.message, /Eventbrite refused the private token \(The OAuth token you provided was invalid\.\)/);
    assert.match((await source().check({ ...config, private_token: '' })).connectionStatus.message, /Paste your Eventbrite private token/);
    assert.match((await source().check({ ...config, private_token: api.token, organization_ids: 'abc' })).connectionStatus.message, /Organization IDs are numbers/);
  });
});

test('the connector registers with the core and lists its streams', async () => {
  const coreApi = fakeApi();
  const inlet = core.activate(coreApi);
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', inlet);
  connector.activate(api);
  assert.ok(inlet.listConnectors().some((c) => c.type === 'source-eventbrite'));
  const catalog = await coreApi.invoke('inlet:discover', 'source-eventbrite', config);
  assert.deepEqual(catalog.streams.map((s) => s.name), STREAMS);
  api.dispose();
  coreApi.dispose();
});

test('without core 0.2.0 the connector says what to install', () => {
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', { apiVersion: 1, registerSource() {} });
  assert.throws(() => connector.activate(api), /0\.2\.0 or later/);
});
