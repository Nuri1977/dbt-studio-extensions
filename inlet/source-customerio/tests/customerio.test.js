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
const { createCustomerioApi, US, EU } = require('./recorded/customerioApi');

const source = () => loadConfigSource(path.join(__dirname, '..', 'connector.json'));
const config = { api_key: 'k', region: 'us', start_date: '2025-01-01', window_days: 30, lookback_days: 3 };
const STREAMS = ['campaigns', 'campaign_actions', 'newsletters', 'broadcasts', 'segments', 'segment_members', 'transactional_messages', 'sender_identities', 'snippets', 'messages', 'activities'];

// The connector's vars for a config, worked out in order as the engine does.
const varsOf = (cfg) => {
  const scope = { config: cfg, vars: {} };
  for (const [name, template] of Object.entries(definition.vars)) scope.vars[name] = expr.render(template, scope);
  return scope.vars;
};

const withApi = async (fn) => {
  const api = createCustomerioApi();
  const us = await startApi(api.us);
  const eu = await startApi(api.eu);
  redirect({ [US]: us, [EU]: eu });
  try {
    await fn(api, { us, eu });
  } finally {
    await us.close();
    await eu.close();
    delete process.env.INLET_HTTP_REDIRECT;
  }
};

test('the connector config has no problems', () => {
  assert.deepEqual(validateDefinition(definition), []);
});

test('region: us goes to api.customer.io, eu to api-eu.customer.io; us when empty', () => {
  assert.equal(varsOf({ region: 'us' }).host, 'api.customer.io');
  assert.equal(varsOf({ region: ' EU ' }).host, 'api-eu.customer.io');
  assert.equal(varsOf({}).region, 'us');
  assert.equal(varsOf({ region: '' }).host, 'api.customer.io');
  assert.equal(definition.requester.base, 'https://{{ vars.host }}/v1');
  assert.deepEqual(definition.spec.properties.region.enum, ['us', 'eu']);
});

test('sign-in: the App API key as a Bearer token, trimmed; the key is a secret', () => {
  assert.equal(varsOf({ api_key: '  sk_abc \n' }).api_key, 'sk_abc');
  assert.deepEqual(definition.requester.auth, { type: 'bearer', token: '{{ vars.api_key }}' });
  assert.equal(definition.spec.properties.api_key.secret, true);
  assert.deepEqual(definition.spec.required, ['api_key']);
});

test('error text: meta.error, else the first error detail or message', () => {
  const [meta, detail, message] = definition.requester.error;
  assert.equal(expr.render(meta, { response: { meta: { error: 'Unauthorized request' } } }), 'Unauthorized request');
  assert.equal(expr.render(meta, { response: { errors: [{ detail: 'x' }] } }), null);
  assert.equal(expr.render(detail, { response: { errors: [{ detail: 'invalid segment id', status: '400' }] } }), 'invalid segment id');
  assert.equal(expr.render(message, { response: { errors: [{ message: 'not found' }] } }), 'not found');
});

test('deliveries are asked for in time windows as Unix seconds; without a start, the last 6 months', async () => {
  const streams = await source().streams(config);
  assert.deepEqual(streams.map((s) => s.name), STREAMS);
  const m = streams.find((s) => s.name === 'messages');
  const q = m.def.request.query;
  assert.equal(expr.render(q.start_ts, { slice: { start: '2025-01-01T00:00:00.000Z' } }), 1735689600);
  assert.equal(expr.render(q.end_ts, { slice: { end: '2025-01-31T00:00:00.000Z' } }), 1738281600);
  assert.equal(expr.render(q.start_ts, { slice: { start: null } }), null, 'no start_ts: Customer.io answers the last 6 months');
  assert.equal(q.limit, 1000);
  assert.equal(expr.render(m.def.slices.step, { config }), '30d');
  assert.equal(expr.render(m.def.slices.step, { config: {} }), '30d');
  assert.equal(m.def.incremental.cursor, 'created');
  assert.equal(expr.render(m.def.incremental.lookback, { config }), '3d');
  assert.equal(expr.render(m.def.incremental.floor, { config }), '2025-01-01');
  assert.equal(m.def.dedupe, true);
  assert.equal(definition.spec.properties.window_days.maximum, 180, 'at most 6 months a request');
});

test('activities come newest first: the read stops at the start and keeps nothing older', async () => {
  const a = (await source().streams(config)).find((s) => s.name === 'activities');
  const t = (iso) => Date.parse(iso) / 1000;
  const stop = (activities, start) => expr.render(a.def.paginate.stop, { start, response: { activities } });
  assert.equal(stop([{ timestamp: t('2025-02-01T00:00:00Z') }, { timestamp: t('2024-12-31T23:00:00Z') }], '2025-01-01'), true);
  assert.equal(stop([{ timestamp: t('2025-02-01T00:00:00Z') }], '2025-01-01'), false);
  assert.equal(stop([], '2025-01-01'), false);
  assert.ok(!stop([{ timestamp: 1 }], null));
  const keep = (record, start) => selectRecords({ activities: [record] }, a.def.records, { start, vars: {} }, {}, {}).length;
  assert.equal(keep({ id: 'a', timestamp: t('2024-12-31T23:59:59Z') }, '2025-01-01'), 0);
  assert.equal(keep({ id: 'a', timestamp: t('2025-01-01T00:00:00Z') }, '2025-01-01'), 1);
  assert.equal(keep({ id: 'a', timestamp: 1 }, null), 1);
  assert.equal(a.def.incremental.filter, true);
  assert.equal(a.def.request.query.limit, 100, 'activities page at most 100');
  assert.equal(a.def.request.query.start, '{{ page.token }}');
  assert.equal(a.def.paginate.token, '{{ response.next }}');
});

test('rows: Unix times become timestamps, metrics get their own columns, parents give IDs', async () => {
  const streams = await source().streams(config);
  const m = streams.find((s) => s.name === 'messages');
  const body = { messages: [{ id: 'ag1=', created: 1619137767, recipient: 'person@example.com', campaign_id: 23, action_id: 215, metrics: { delivered: 1619137768, sent: 1619137768 }, type: 'email', forgotten: false, extra: 1 }] };
  const [found] = selectRecords(body, m.def.records, {}, {}, {});
  const row = m.toRow(found.record, {});
  assert.equal(row.created, '2021-04-23T00:29:27.000Z');
  assert.equal(row.sent_at, '2021-04-23T00:29:28.000Z');
  assert.equal(row.opened_at, null);
  assert.deepEqual(row.metrics, { delivered: 1619137768, sent: 1619137768 });
  assert.deepEqual([row.id, row.campaign_id, row.type, row.forgotten], ['ag1=', 23, 'email', false]);
  assert.equal('extra' in row, false);
  const members = streams.find((s) => s.name === 'segment_members');
  const member = members.toRow({ email: 'test@example.com', id: 2, cio_id: 'a3000001' }, { slice: { parent: { id: 7 } } });
  assert.deepEqual(member, { segment_id: 7, cio_id: 'a3000001', customer_id: '2', email: 'test@example.com' });
  assert.deepEqual(members.def.primaryKey, ['segment_id', 'cio_id']);
  assert.equal(members.def.request.query.limit, 1000);
  const actions = streams.find((s) => s.name === 'campaign_actions');
  const action = actions.toRow({ id: 96, name: 'Opening Message', type: 'email', created: 1552341937, campaign_id: 5 }, { slice: { parent: { id: 3 } } });
  assert.deepEqual([action.campaign_id, action.id, action.created], [3, 96, '2019-03-11T22:05:37.000Z']);
  const snippets = streams.find((s) => s.name === 'snippets');
  assert.deepEqual(snippets.primaryKey, ['name']);
});

test('Test source: an EU key, the wrong region, a refused key and bad settings', async () => {
  await withApi(async (api, { eu }) => {
    const ok = await source().check({ api_key: api.apiKey, region: 'eu' });
    assert.equal(ok.connectionStatus.status, 'SUCCEEDED', ok.connectionStatus.message);
    assert.equal(ok.connectionStatus.message, 'Customer.io workspace (EU) answered with 5 segments.');
    assert.equal(eu.requests[0].path, '/v1/segments');
    assert.equal(eu.requests[0].headers.authorization, `Bearer ${api.apiKey}`);
    const wrongRegion = await source().check({ api_key: api.apiKey, region: 'us' });
    assert.equal(wrongRegion.connectionStatus.status, 'FAILED');
    assert.match(wrongRegion.connectionStatus.message, /a key of an EU account is refused by the US servers/);
    const refused = await source().check({ api_key: 'nope', region: 'eu' });
    assert.match(refused.connectionStatus.message, /Customer\.io refused the App API key \(Unauthorized request\)/);
    const noKey = await source().check({ api_key: ' ', region: 'eu' });
    assert.match(noKey.connectionStatus.message, /Paste an App API key/);
    const badRegion = await source().check({ api_key: 'k', region: 'au' });
    assert.match(badRegion.connectionStatus.message, /The account region is us or eu/);
  });
});

test('the recorded API answers like Customer.io: 6 months at most, limits, empty next at the end', () => {
  const api = createCustomerioApi();
  const req = (p, q = {}) => ({ method: 'GET', path: `/v1${p}`, query: new URLSearchParams(q), headers: { authorization: `Bearer ${api.apiKey}` } });
  assert.equal(api.us(req('/segments')).status, 401);
  assert.equal(api.eu(req('/segments')).json.segments.length, 5);
  const now = Math.floor(Date.now() / 1000);
  assert.equal(api.eu(req('/messages', { start_ts: String(now - 200 * 86400), end_ts: String(now) })).status, 400);
  assert.equal(api.eu(req('/activities', { limit: '500' })).status, 400);
  assert.equal(api.eu(req('/sender_identities', { limit: '100' })).json.next, '');
  const first = api.eu(req('/campaigns/1/actions'));
  assert.equal(first.json.actions.length, 10);
  assert.ok(first.json.next);
  assert.equal(api.eu(req('/campaigns')).status, 429, 'the sixth request is rate limited');
  assert.equal(api.eu(req('/campaigns')).json.campaigns.length, 4);
});

test('the connector registers with the core and lists its streams', async () => {
  const coreApi = fakeApi();
  const inlet = core.activate(coreApi);
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', inlet);
  connector.activate(api);
  assert.ok(inlet.listConnectors().some((c) => c.type === 'source-customerio'));
  const catalog = await coreApi.invoke('inlet:discover', 'source-customerio', config);
  assert.deepEqual(catalog.streams.map((s) => s.name), STREAMS);
  assert.deepEqual(catalog.streams.filter((s) => s.sourceDefinedCursor).map((s) => s.name), ['messages', 'activities']);
  api.dispose();
  coreApi.dispose();
});

test('without core 0.2.0 the connector says what to install', () => {
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', { apiVersion: 1, registerSource() {} });
  assert.throws(() => connector.activate(api), /0\.2\.0 or later/);
});
