'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { fakeApi } = require('../../core/tests/support/studio');
const core = require('../../core/main');
const { validateDefinition, loadConfigSource } = require('../../core/lib/declarative');
const expr = require('../../core/lib/expr');
const hooks = require('../hooks');
const connector = require('../main');
const definition = require('../connector.json');

const config = { username: 'u', secret: 's', project_id: '42', region: 'us', window_days: 7, lookback_days: 3 };

test('the connector config has no problems', () => {
  assert.deepEqual(validateDefinition(definition, { hooks }), []);
});

test('parseExport: one event a line, $insert_id as the key, a key from the line without one', () => {
  const body = '{"event":"A","properties":{"time":1700000000,"distinct_id":"d1","$insert_id":"i1"}}\n\n{"event":"B","properties":{"time":1700000001,"distinct_id":2}}\n';
  const [a, b] = hooks.parseExport(body);
  assert.deepEqual([a.event, a.insert_id, b.event, b.insert_id.length], ['A', 'i1', 'B', 40]);
  assert.equal(hooks.parseExport(body)[1].insert_id, b.insert_id, 'the same line gives the same key');
  assert.deepEqual(hooks.parseExport(''), []);
  assert.equal(hooks.parseExport({ event: 'C', properties: { $insert_id: 'i3' } })[0].insert_id, 'i3', 'an answer of one line that was read as JSON');
  assert.throws(() => hooks.parseExport('{"event":"A"}\nnot json'), /not JSON/);
});

test('utc: Mixpanel times without a zone are UTC', () => {
  assert.equal(hooks.utc('2024-03-01T10:00:00'), '2024-03-01T10:00:00Z');
  assert.equal(hooks.utc('2019-03-19 23:49:51'), '2019-03-19T23:49:51Z');
  assert.equal(hooks.utc('2024-03-01T10:00:00+02:00'), '2024-03-01T10:00:00+02:00');
  assert.equal(hooks.utc(null), null);
});

test('rows: an event takes its time and ids from properties; a profile its fields from $properties', async () => {
  const source = loadConfigSource(path.join(__dirname, '..', 'connector.json'));
  const streams = await source.streams(config);
  const event = streams.find((s) => s.name === 'events').toRow({ event: 'Purchased', insert_id: 'i1', properties: { time: 1735689600, distinct_id: 7, $user_id: 'u7', mp_processing_time_ms: 1735689601500 } }, {});
  assert.deepEqual([event.time, event.distinct_id, event.user_id, event.processed_at], ['2025-01-01T00:00:00.000Z', '7', 'u7', '2025-01-01T00:00:01.500Z']);
  const profile = streams.find((s) => s.name === 'profiles').toRow({ $distinct_id: 4, $properties: { $email: 'a@example.com', $last_seen: '2008-06-09T23:08:40' } }, {});
  assert.deepEqual([profile.distinct_id, profile.email, profile.last_seen], ['4', 'a@example.com', '2008-06-09T23:08:40.000Z']);
});

test('profiles: the where filter on $last_seen only once something was read, and paging by session_id and page', () => {
  const profiles = definition.streams.find((s) => s.name === 'profiles');
  assert.equal(expr.render(profiles.request.form.where, { start: null }, hooks), null);
  assert.equal(expr.render(profiles.request.form.where, { start: '2026-12-20T10:00:00.000Z' }, hooks), 'properties["$last_seen"] >= datetime("2026-12-20T10:00:00")');
  const token = expr.render(profiles.paginate.token, { response: { page: 0, page_size: 2, session_id: 'S1', results: [{}, {}] } }, hooks);
  assert.equal(token, 'S1|1');
  assert.deepEqual([expr.render(profiles.request.form.session_id, { page: { token } }), expr.render(profiles.request.form.page, { page: { token } })], ['S1', '1']);
  assert.equal(expr.render(profiles.paginate.token, { response: { page: 1, page_size: 2, session_id: 'S1', results: [{}] } }, hooks), null);
});

test('sign-in: a service account as Basic, the region picks the hosts', () => {
  assert.equal(definition.requester.auth.type, 'basic');
  assert.equal(definition.spec.properties.secret.secret, true);
  const hosts = (region) => ['query_host', 'data_host'].map((v) => expr.render(definition.vars[v], { config: { region } }));
  assert.deepEqual(hosts('us'), ['mixpanel.com', 'data.mixpanel.com']);
  assert.deepEqual(hosts('eu'), ['eu.mixpanel.com', 'data-eu.mixpanel.com']);
  assert.deepEqual(hosts('in'), ['in.mixpanel.com', 'data-in.mixpanel.com']);
});

test('the connector registers with the core and lists its streams', async () => {
  const coreApi = fakeApi();
  const inlet = core.activate(coreApi);
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', inlet);
  connector.activate(api);
  const catalog = await coreApi.invoke('inlet:discover', 'source-mixpanel', config);
  assert.deepEqual(catalog.streams.map((s) => s.name), ['events', 'profiles', 'cohorts', 'annotations']);
  assert.deepEqual(catalog.streams.filter((s) => s.sourceDefinedCursor).map((s) => s.name), ['events', 'profiles']);
  api.dispose();
  coreApi.dispose();
});

test('without core 0.2.0 the connector says what to install', () => {
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', { apiVersion: 1, registerSource() {} });
  assert.throws(() => connector.activate(api), /0\.2\.0 or later/);
});
