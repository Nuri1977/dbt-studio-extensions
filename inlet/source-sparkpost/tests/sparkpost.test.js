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
const { createSparkpostApi, ORIGIN } = require('./recorded/sparkpostApi');

const source = () => loadConfigSource(path.join(__dirname, '..', 'connector.json'));
const config = { api_key: 'k', start_date: '2025-01-01' };
const STREAMS = ['message_events', 'templates', 'sending_domains', 'recipient_lists', 'suppression_list'];
const host = (region) => expr.render(definition.vars.host, { config: { region } });

test('the connector config has no problems', () => {
  assert.deepEqual(validateDefinition(definition), []);
});

test('sign-in: the API key as the Authorization header; the EU host when picked', () => {
  assert.deepEqual(definition.requester.auth, { type: 'header', name: 'authorization', value: '{{ vars.key }}' });
  assert.equal(definition.spec.properties.api_key.secret, true);
  assert.equal(expr.render(definition.vars.key, { config: { api_key: ' k\n' } }), 'k');
  assert.deepEqual([host('us'), host('eu'), host('x')], ['api.sparkpost.com', 'api.eu.sparkpost.com', 'api.sparkpost.com']);
});

test('error text: message and description of the first error', () => {
  assert.equal(expr.render(definition.requester.error, { response: { errors: [{ message: 'Invalid parameter', description: 'from is bad' }] } }), 'Invalid parameter: from is bad');
  assert.equal(expr.render(definition.requester.error, { response: { errors: [{ message: 'Unauthorized.' }] } }), 'Unauthorized.');
  assert.equal(expr.render(definition.requester.error, { response: {} }), null);
});

test('message events: from to the minute, no earlier than 10 days ago; incremental on timestamp', async () => {
  const streams = await source().streams(config);
  assert.deepEqual(streams.map((s) => s.name), STREAMS);
  assert.deepEqual(streams.filter((s) => s.def.incremental).map((s) => s.name), ['message_events']);
  const ev = streams[0].def;
  const now = '2026-12-24T12:00:30.000Z';
  const from = (start) => expr.render(ev.request.query.from, { start, now });
  assert.equal(from('2025-01-01'), '2026-12-14T12:01', 'clamped to 10 days ago');
  assert.equal(from(null), '2026-12-14T12:01');
  assert.equal(from('2026-12-24T10:15:42.000Z'), '2026-12-24T10:15', 'the saved timestamp, to the minute');
  assert.equal(expr.render(ev.paginate.url, { vars: { host: 'api.eu.sparkpost.com' }, response: { links: { next: '/api/v1/events/message?cursor=x' } } }), 'https://api.eu.sparkpost.com/api/v1/events/message?cursor=x');
  assert.equal(expr.render(ev.paginate.url, { vars: { host: 'h' }, response: { links: {} } }), null);
});

test('rows: domain status fields, suppression key', async () => {
  const by = Object.fromEntries((await source().streams(config)).map((s) => [s.name, s]));
  const d = by.sending_domains.toRow({ domain: 'example.com', status: { ownership_verified: true, dkim_status: 'valid' } }, {});
  assert.deepEqual([d.ownership_verified, d.dkim_status], [true, 'valid']);
  assert.deepEqual(by.suppression_list.def.primaryKey, ['recipient', 'type']);
});

test('Test source: signed in, refused key and an empty one', async () => {
  const api = createSparkpostApi();
  const server = await startApi(api.handler);
  redirect({ [ORIGIN]: server });
  try {
    const ok = await source().check({ api_key: api.key });
    assert.match(ok.connectionStatus.message, /^Signed in to SparkPost; the key reads message events \(\d+ in the last day\)\.$/);
    assert.equal(server.requests[0].path, '/api/v1/events/message');
    const refused = await source().check({ api_key: 'nope' });
    assert.match(refused.connectionStatus.message, /SparkPost refused the API key \(Unauthorized\.\)/);
    assert.match((await source().check({ api_key: '' })).connectionStatus.message, /Paste a SparkPost API key/);
  } finally {
    await server.close();
    delete process.env.INLET_HTTP_REDIRECT;
  }
});

test('the recorded API answers like SparkPost: 10 days back at most, links.next', () => {
  const api = createSparkpostApi();
  const req = (p, q = {}) => ({ method: 'GET', path: p, query: new URLSearchParams(q), headers: { authorization: api.key } });
  assert.equal(api.handler(req('/api/v1/events/message', { from: '2025-01-01T00:00' })).status, 400);
  const sup = api.handler(req('/api/v1/suppression-list', { per_page: '10000', cursor: 'initial' })).json;
  assert.equal(sup.results.length, 10000);
  assert.match(sup.links.next, /^\/api\/v1\/suppression-list\?.*cursor=10000/);
  assert.equal(api.handler(req('/api/v1/templates')).json.results.length, 5);
  assert.equal(api.handler(req('/api/v1/templates')).status, 429, 'the fourth request is rate limited');
});

test('the connector registers with the core and lists its streams', async () => {
  const coreApi = fakeApi();
  const inlet = core.activate(coreApi);
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', inlet);
  connector.activate(api);
  const catalog = await coreApi.invoke('inlet:discover', 'source-sparkpost', config);
  assert.deepEqual(catalog.streams.map((s) => s.name), STREAMS);
  assert.deepEqual(catalog.streams.filter((s) => s.sourceDefinedCursor).map((s) => s.name), ['message_events']);
  api.dispose();
  coreApi.dispose();
});

test('without core 0.2.0 the connector says what to install', () => {
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', { apiVersion: 1, registerSource() {} });
  assert.throws(() => connector.activate(api), /0\.2\.0 or later/);
});
