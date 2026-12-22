'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const zlib = require('node:zlib');
const { fakeApi } = require('../../core/tests/support/studio');
const core = require('../../core/main');
const { validateDefinition, loadConfigSource } = require('../../core/lib/declarative');
const expr = require('../../core/lib/expr');
const http = require('../../core/lib/http');
const hooks = require('../hooks');
const connector = require('../main');
const definition = require('../connector.json');
const { zip } = require('./recorded/amplitudeApi');

const config = { api_key: 'k', secret_key: 's', region: 'standard', window_hours: 24, include_cohorts: false };

test('the connector config has no problems', () => {
  assert.deepEqual(validateDefinition(definition, { hooks }), []);
});

test('unzip: stored and deflated entries, data descriptors, folders left out', () => {
  const a = Buffer.from('first file');
  const b = Buffer.from('second file '.repeat(50));
  const archive = zip([{ name: 'p/', data: Buffer.alloc(0), method: 0 }, { name: 'p/a.txt', data: a, method: 0 }, { name: 'p/b.txt', data: b, method: 8, descriptor: true }]);
  const entries = hooks.unzip(archive);
  assert.deepEqual(entries.map((e) => e.name), ['p/a.txt', 'p/b.txt']);
  assert.deepEqual([entries[0].data.toString(), entries[1].data.toString()], [a.toString(), b.toString()]);
  assert.throws(() => hooks.unzip(Buffer.from('not a zip at all, just some text that is long enough')), /not a zip archive/);
});

test('eventsOfArchive: every gzipped file of the archive, one event a line', () => {
  const file = (rows) => zlib.gzipSync(rows.map((r) => JSON.stringify(r)).join('\n'));
  const archive = zip([{ name: '1/1_2025-01-01_0#0.json.gz', data: file([{ uuid: 'a' }, { uuid: 'b' }]), method: 0 }, { name: '1/1_2025-01-01_0#1.json.gz', data: file([{ uuid: 'c' }]), method: 8 }]);
  assert.deepEqual([...hooks.eventsOfArchive(archive)].map((e) => e.uuid), ['a', 'b', 'c']);
});

test('readEvents: one export of the window\'s whole hours, 404 is no data, 403 says to check the keys', async (t) => {
  const asked = [];
  let status = 404;
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    asked.push({ url: new URL(url), auth: options.headers.authorization });
    return new Response(status === 404 ? 'Raw data files were not found.' : 'Invalid API key', { status });
  });
  const read = async (slice) => {
    const out = [];
    for await (const e of hooks.readEvents({ config: { api_key: 'key', secret_key: 'secret' }, vars: { host: 'analytics.eu.amplitude.com' }, slice, http })) out.push(e);
    return out;
  };
  assert.deepEqual(await read({ start: '2025-01-01T00:00:00Z', end: '2025-01-02T00:00:00Z' }), []);
  assert.equal(asked[0].url.host, 'analytics.eu.amplitude.com');
  assert.deepEqual([asked[0].url.searchParams.get('start'), asked[0].url.searchParams.get('end')], ['20250101T00', '20250101T23']);
  assert.equal(asked[0].auth, `Basic ${Buffer.from('key:secret').toString('base64')}`);
  assert.deepEqual(await read({ start: '2025-01-01T00:00:00Z', end: '2025-01-01T00:30:00Z' }), [], 'less than an hour asks nothing');
  assert.equal(asked.length, 1);
  status = 403;
  await assert.rejects(read({ start: '2025-01-01T00:00:00Z', end: '2025-01-01T05:00:00Z' }), (error) => /403.*check the API key and secret key/.test(error.message) && error.failureType === 'config_error');
});

test('events: windows of whole hours that end two hours ago', () => {
  const { slices } = definition.streams.find((s) => s.name === 'events');
  assert.equal(expr.render(slices.from, { start: '2025-01-01T09:59:59.123Z' }), '2025-01-01T09:00:00Z');
  assert.equal(expr.render(slices.to, { now: '2025-01-01T12:34:00.000Z' }), '2025-01-01T10:00:00Z');
  assert.equal(expr.render(slices.step, { config }), '24h');
});

test('dailySeries and utc', () => {
  assert.deepEqual(hooks.dailySeries({ data: { series: [[5, 7]], seriesMeta: ['All users'], xValues: ['2025-01-01', '2025-01-02'] } }), [{ date: '2025-01-01', value: 5 }, { date: '2025-01-02', value: 7 }]);
  assert.deepEqual(hooks.dailySeries({}), []);
  assert.equal(hooks.utc('2025-01-01 10:11:12.345678'), '2025-01-01T10:11:12.345Z');
  assert.equal(hooks.utc('2025-01-01 10:11:12'), '2025-01-01T10:11:12Z');
  assert.equal(hooks.utc('2025-11-10T07:00:00+01:00'), '2025-11-10T07:00:00+01:00');
});

test('rows: an event\'s times are UTC; a cohort\'s times are Unix seconds', async () => {
  const source = loadConfigSource(path.join(__dirname, '..', 'connector.json'));
  const streams = await source.streams({ ...config, include_cohorts: true });
  const event = streams.find((s) => s.name === 'events').toRow({ uuid: 'u1', event_type: 'Song Played', event_time: '2025-01-01 10:00:00.250000', server_upload_time: '2025-01-01 10:00:05.000000', $insert_id: 'i1', event_properties: { a: 1 } }, {});
  assert.deepEqual([event.event_time, event.server_upload_time, event.insert_id, event.event_properties], ['2025-01-01T10:00:00.250Z', '2025-01-01T10:00:05.000Z', 'i1', { a: 1 }]);
  const cohort = streams.find((s) => s.name === 'cohorts').toRow({ id: 'c1', appId: 9, createdAt: 1735689600 }, {});
  assert.deepEqual([cohort.app_id, cohort.created_at], [9, '2025-01-01T00:00:00.000Z']);
  const day = streams.find((s) => s.name === 'average_session_length').toRow({ date: '2025-01-01', value: 312.5 }, {});
  assert.deepEqual([day.date, day.seconds], ['2025-01-01', 312.5]);
});

test('sign-in: the API key and secret key as Basic; the region picks the host', () => {
  assert.equal(definition.requester.auth.type, 'basic');
  assert.equal(definition.spec.properties.secret_key.secret, true);
  assert.equal(expr.render(definition.vars.host, { config: { region: 'eu' } }), 'analytics.eu.amplitude.com');
  assert.equal(expr.render(definition.vars.host, { config: { region: 'standard' } }), 'amplitude.com');
});

test('the connector registers with the core and lists its streams', async () => {
  const coreApi = fakeApi();
  const inlet = core.activate(coreApi);
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', inlet);
  connector.activate(api);
  const catalog = await coreApi.invoke('inlet:discover', 'source-amplitude', config);
  assert.deepEqual(catalog.streams.map((s) => s.name), ['events', 'event_types', 'annotations', 'active_users', 'new_users', 'average_session_length'], 'cohorts only when asked for');
  assert.deepEqual(catalog.streams.filter((s) => s.sourceDefinedCursor).map((s) => s.name), ['events', 'active_users', 'new_users', 'average_session_length']);
  api.dispose();
  coreApi.dispose();
});

test('without core 0.2.0 the connector says what to install', () => {
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', { apiVersion: 1, registerSource() {} });
  assert.throws(() => connector.activate(api), /0\.2\.0 or later/);
});
