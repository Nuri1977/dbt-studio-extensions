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
const { createIterableApi, US, EU } = require('./recorded/iterableApi');

const source = () => loadConfigSource(path.join(__dirname, '..', 'connector.json'));
const config = { api_key: 'k', region: 'us', start_date: '2025-01-01', window_days: 7, lookback_days: 1 };
const EXPORTS = ['email_sends', 'email_opens', 'email_clicks', 'email_bounces', 'email_unsubscribes', 'push_sends', 'sms_sends', 'purchases', 'custom_events', 'users'];
const STREAMS = ['campaigns', 'lists', 'templates', 'channels', 'message_types', 'journeys', ...EXPORTS];

// The connector's vars for a config, worked out in order as the engine does.
const varsOf = (cfg) => {
  const scope = { config: cfg, vars: {} };
  for (const [name, template] of Object.entries(definition.vars)) scope.vars[name] = expr.render(template, scope);
  return scope.vars;
};

const withApi = async (fn) => {
  const api = createIterableApi();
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
  assert.deepEqual(validateDefinition(definition, { hooks }), []);
});

test('data center: us goes to api.iterable.com, eu to api.eu.iterable.com; us when empty', () => {
  assert.equal(varsOf({ region: 'us' }).host, 'api.iterable.com');
  assert.equal(varsOf({ region: 'EU ' }).host, 'api.eu.iterable.com');
  assert.equal(varsOf({}).host, 'api.iterable.com');
  assert.equal(definition.requester.base, 'https://{{ vars.host }}');
});

test('sign-in: the key in the Api-Key header, trimmed; the key is a secret; exports may take long', () => {
  assert.equal(varsOf({ api_key: ' abc\n' }).api_key, 'abc');
  assert.deepEqual(definition.requester.auth, { type: 'header', name: 'Api-Key', value: '{{ vars.api_key }}' });
  assert.equal(definition.spec.properties.api_key.secret, true);
  assert.equal(definition.requester.timeoutSeconds, 300);
  assert.equal(definition.requester.retry.max, 8);
});

test('error text: msg with its code, or msg alone', () => {
  const [withCode, msg] = definition.requester.error;
  assert.equal(expr.render(withCode, { response: { msg: 'Invalid API key', code: 'BadApiKey', params: null } }), 'Invalid API key (BadApiKey)');
  assert.equal(expr.render(withCode, { response: { msg: 'Oops' } }), null);
  assert.equal(expr.render(msg, { response: { msg: 'Oops' } }), 'Oops');
});

test('exportTime: ISO, dates and Unix times become yyyy-MM-dd HH:mm:ss +00:00', () => {
  assert.equal(hooks.exportTime('2025-01-01T00:00:00.000Z'), '2025-01-01 00:00:00 +00:00');
  assert.equal(hooks.exportTime('2025-03-04'), '2025-03-04 00:00:00 +00:00');
  assert.equal(hooks.exportTime('2025-03-04T05:06:07+02:00'), '2025-03-04 03:06:07 +00:00');
  assert.equal(hooks.exportTime(1735689600), '2025-01-01 00:00:00 +00:00');
  assert.equal(hooks.exportTime(1735689600000), '2025-01-01 00:00:00 +00:00');
  assert.equal(hooks.exportTime(null), null);
  assert.equal(hooks.exportTime('soon'), null);
});

test('parseExport: one record a line, times as ISO, a stable key; a single line or nothing', () => {
  const text = '{"createdAt":"2026-07-08 19:50:00 +00:00","email":"a@example.com","messageId":"m1","campaignId":7}\n\n{"email":"b@example.com","createdAt":"2026-07-08 19:51:00 -05:00","profileUpdatedAt":"2026-07-08 19:52:00"}\n';
  const rows = hooks.parseExport(text);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].createdAt, '2026-07-08T19:50:00+00:00');
  assert.equal(rows[1].createdAt, '2026-07-08T19:51:00-05:00');
  assert.equal(rows[1].profileUpdatedAt, '2026-07-08T19:52:00Z', 'a time without a zone is UTC');
  assert.match(rows[0].event_key, /^[0-9a-f]{40}$/);
  assert.notEqual(rows[0].event_key, rows[1].event_key);
  const one = hooks.parseExport({ campaignId: 7, messageId: 'm1', email: 'a@example.com', createdAt: '2026-07-08 19:50:00 +00:00' });
  assert.equal(one[0].event_key, rows[0].event_key, 'the same record keys the same, parsed or not, in any field order');
  assert.deepEqual(hooks.parseExport(''), []);
  assert.deepEqual(hooks.parseExport(null), []);
  assert.throws(() => hooks.parseExport('{"a":1}\nnot json'), /not JSON: not json/);
  assert.equal(hooks.isoTime(1700000000000), 1700000000000);
});

test('exports: windows from the start, the data type, the incremental cursor and the day read again', async () => {
  const streams = await source().streams(config);
  assert.deepEqual(streams.map((s) => s.name), STREAMS);
  const types = {};
  for (const name of EXPORTS) {
    const s = streams.find((x) => x.name === name);
    types[name] = s.def.request.query.dataTypeName;
    assert.equal(s.def.request.path, '/api/export/data.json');
    assert.deepEqual(s.def.records, { hook: 'parseExport' });
    assert.equal(expr.render(s.def.slices.step, { config }), '7d');
    assert.equal(expr.render(s.def.incremental.lookback, { config }), '1d');
    assert.equal(expr.render(s.def.incremental.floor, { config }), '2025-01-01');
  }
  assert.deepEqual(types, { email_sends: 'emailSend', email_opens: 'emailOpen', email_clicks: 'emailClick', email_bounces: 'emailBounce', email_unsubscribes: 'emailUnSubscribe', push_sends: 'pushSend', sms_sends: 'smsSend', purchases: 'purchase', custom_events: 'customEvent', users: 'user' });
  const sends = streams.find((s) => s.name === 'email_sends');
  assert.equal(sends.def.incremental.cursor, 'created_at');
  assert.deepEqual(sends.primaryKey, ['event_key']);
  const fns = hooks;
  assert.equal(expr.render(sends.def.request.query.startDateTime, { slice: { start: '2025-01-01T00:00:00.000Z' } }, fns), '2025-01-01 00:00:00 +00:00');
  assert.equal(expr.render(sends.def.incremental.start, { config: {}, now: '2025-03-31T12:00:00.000Z' }), '2025-03-01', 'empty start date: the last 30 days');
  const users = streams.find((s) => s.name === 'users');
  assert.equal(users.def.incremental.cursor, 'profile_updated_at');
  assert.deepEqual(users.primaryKey, ['user_key']);
});

test('rows: camelCase fields become columns, the whole record stays in data', async () => {
  const streams = await source().streams(config);
  const clicks = streams.find((s) => s.name === 'email_clicks');
  const [found] = selectRecords('{"createdAt":"2026-07-08 19:50:00 +00:00","email":"a@example.com","userId":"u1","campaignId":7,"templateId":8,"messageId":"m1","url":"https://example.com","userAgent":"UA","hrefIndex":2}\n', clicks.def.records, {}, hooks, hooks);
  const row = clicks.toRow(found.record, {});
  assert.deepEqual([row.email, row.user_id, row.campaign_id, row.template_id, row.message_id, row.url, row.user_agent], ['a@example.com', 'u1', 7, 8, 'm1', 'https://example.com', 'UA']);
  assert.equal(row.created_at, '2026-07-08T19:50:00.000Z');
  assert.equal(row.data.hrefIndex, 2);
  const users = streams.find((s) => s.name === 'users');
  assert.equal(users.toRow({ email: 'a@example.com', userId: 'u1' }, {}).user_key, 'u1');
  assert.equal(users.toRow({ email: 'a@example.com' }, {}).user_key, 'a@example.com');
  assert.equal(users.toRow({ email: 'a@example.com', userId: '' }, {}).user_key, 'a@example.com');
  const campaigns = streams.find((s) => s.name === 'campaigns');
  const c = campaigns.toRow({ id: 5, name: 'C', campaignState: 'Finished', messageMedium: 'Email', createdAt: 1735689600000, listIds: [1], type: 'Blast' }, {});
  assert.deepEqual([c.id, c.campaign_state, c.message_medium, c.created_at, c.list_ids], [5, 'Finished', 'Email', '2025-01-01T00:00:00.000Z', [1]]);
  assert.equal(campaigns.def.request.query.pageSize, 1000);
  assert.equal(campaigns.def.paginate.url, '{{ response.nextPageUrl }}');
  const templates = streams.find((s) => s.name === 'templates');
  assert.equal(templates.toRow({ templateId: 9, createdAt: '2025-01-01T00:00:00Z' }, { slice: { value: 'Blast' } }).template_type, 'Blast');
  assert.equal(streams.find((s) => s.name === 'journeys').def.request.query.pageSize, 100);
});

test('Test source: a US key, the wrong data center, a refused key and bad settings', async () => {
  await withApi(async (api, { us }) => {
    const ok = await source().check({ api_key: api.apiKey, region: 'us' });
    assert.equal(ok.connectionStatus.status, 'SUCCEEDED', ok.connectionStatus.message);
    assert.equal(ok.connectionStatus.message, 'Iterable project (US) answered with 4 channels.');
    assert.equal(us.requests[0].path, '/api/channels');
    assert.equal(us.requests[0].headers['api-key'], api.apiKey);
    const wrong = await source().check({ api_key: api.apiKey, region: 'eu' });
    assert.equal(wrong.connectionStatus.status, 'FAILED');
    assert.match(wrong.connectionStatus.message, /a key of a US project is refused by the EU servers/);
    const refused = await source().check({ api_key: 'nope' });
    assert.match(refused.connectionStatus.message, /Iterable refused the API key \(Invalid API key \(BadApiKey\)\)\..*an EU \(EDC\) project is refused by the US servers/);
    const noKey = await source().check({ api_key: '' });
    assert.match(noKey.connectionStatus.message, /Paste a server-side API key/);
    const badRegion = await source().check({ api_key: 'k', region: 'ap' });
    assert.match(badRegion.connectionStatus.message, /The data center is us or eu/);
  });
});

test('the recorded API answers like Iterable: pages, NDJSON exports, bad dates refused', () => {
  const api = createIterableApi();
  const req = (p, q = {}) => ({ method: 'GET', path: p, query: new URLSearchParams(q), headers: { 'api-key': api.apiKey } });
  assert.equal(api.eu(req('/api/channels')).status, 401);
  assert.equal(api.us(req('/api/campaigns')).json.campaigns.length, 2350, 'without paging, all campaigns');
  const page = api.us(req('/api/campaigns', { page: '3', pageSize: '1000' })).json;
  assert.equal(page.campaigns.length, 350);
  assert.equal(page.nextPageUrl, undefined);
  assert.equal(api.us(req('/api/export/data.json', { dataTypeName: 'emailSend', startDateTime: '2025-01-01T00:00:00Z' })).status, 400);
  assert.equal(api.us(req('/api/export/data.json', { dataTypeName: 'nope' })).status, 400);
  const day = new Date(api.today - 86400000).toISOString().slice(0, 10);
  const out = api.us(req('/api/export/data.json', { dataTypeName: 'emailBounce', startDateTime: `${day} 00:00:00 +00:00`, endDateTime: `${day} 23:59:59 +00:00` }));
  assert.equal(out.headers['content-type'], 'application/x-json-stream');
  assert.equal(out.text.trim().split('\n').length, 1);
  assert.equal(api.us(req('/api/export/data.json', { dataTypeName: 'emailClick' })).status, 429, 'the first click export is rate limited');
});

test('the connector registers with the core and lists its streams', async () => {
  const coreApi = fakeApi();
  const inlet = core.activate(coreApi);
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', inlet);
  connector.activate(api);
  assert.ok(inlet.listConnectors().some((c) => c.type === 'source-iterable'));
  const catalog = await coreApi.invoke('inlet:discover', 'source-iterable', config);
  assert.deepEqual(catalog.streams.map((s) => s.name), STREAMS);
  assert.deepEqual(catalog.streams.filter((s) => s.sourceDefinedCursor).map((s) => s.name), EXPORTS);
  api.dispose();
  coreApi.dispose();
});

test('without core 0.2.0 the connector says what to install', () => {
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', { apiVersion: 1, registerSource() {} });
  assert.throws(() => connector.activate(api), /0\.2\.0 or later/);
});
