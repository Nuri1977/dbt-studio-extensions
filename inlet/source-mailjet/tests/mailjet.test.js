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
const { createMailjetApi, ORIGIN } = require('./recorded/mailjetApi');

const source = () => loadConfigSource(path.join(__dirname, '..', 'connector.json'));
const config = { api_key: 'k', secret_key: 's', start_date: '2025-01-01' };
const STREAMS = ['messages', 'campaigns', 'contacts', 'contact_lists', 'senders'];
const varsOf = (cfg) => {
  const scope = { config: cfg, vars: {} };
  for (const [name, template] of Object.entries(definition.vars)) scope.vars[name] = expr.render(template, scope);
  return scope.vars;
};

test('the connector config has no problems', () => {
  assert.deepEqual(validateDefinition(definition), []);
});

test('sign-in: basic with the API key and secret key; the US host when picked', () => {
  assert.deepEqual(definition.requester.auth, { type: 'basic', username: '{{ vars.key }}', password: '{{ vars.secret }}' });
  assert.equal(definition.spec.properties.secret_key.secret, true);
  assert.deepEqual(definition.spec.required, ['api_key', 'secret_key']);
  assert.deepEqual(varsOf({ api_key: ' a ', secret_key: 'b\n' }), { key: 'a', secret: 'b', host: 'api.mailjet.com' });
  assert.equal(varsOf({ api_host: 'api.us.mailjet.com' }).host, 'api.us.mailjet.com');
  assert.equal(varsOf({ api_host: 'evil.example.com' }).host, 'api.mailjet.com', 'only the two Mailjet hosts');
});

test('streams: messages incremental on arrived_at from FromTS in seconds; 1,000 a page', async () => {
  const streams = await source().streams(config);
  assert.deepEqual(streams.map((s) => s.name), STREAMS);
  assert.deepEqual(streams.filter((s) => s.def.incremental).map((s) => s.name), ['messages']);
  const m = streams[0].def;
  assert.equal(expr.render(m.request.query.FromTS, { start: '2025-01-01' }), 1735689600);
  assert.equal(expr.render(m.request.query.FromTS, { start: null }), null);
  for (const s of streams) assert.deepEqual(s.def.paginate, { type: 'offset', size: 1000 }, s.name);
  const where = (start, ArrivedAt) => expr.truthy(expr.render(m.records.where, { start, record: { ArrivedAt } }));
  assert.equal(where('2025-01-01', '2024-12-31T23:59:59Z'), false);
  assert.equal(where('2025-01-01', '2025-01-01T00:00:00Z'), true);
});

test('rows: Mailjet PascalCase fields as snake_case columns', async () => {
  const by = Object.fromEntries((await source().streams(config)).map((s) => [s.name, s]));
  const r = by.messages.toRow({ ID: 5, ArrivedAt: '2025-01-01T00:00:00Z', IsHTMLPartIncluded: true, SpamassassinScore: 0.4 }, {});
  assert.deepEqual([r.id, r.arrived_at, r.is_html_part_included, r.spamassassin_score], [5, '2025-01-01T00:00:00.000Z', true, 0.4]);
  assert.equal(by.senders.toRow({ ID: 1, DNSID: 9 }, {}).dns_id, 9);
});

test('Test source: signed in, refused keys and missing ones', async () => {
  const api = createMailjetApi();
  const server = await startApi(api.handler);
  redirect({ [ORIGIN]: server });
  try {
    const ok = await source().check({ api_key: api.key, secret_key: api.secret });
    assert.equal(ok.connectionStatus.message, 'Signed in to Mailjet (Acme Ltd).');
    assert.equal(server.requests[0].path, '/v3/REST/myprofile');
    const refused = await source().check({ api_key: api.key, secret_key: 'nope' });
    assert.match(refused.connectionStatus.message, /Mailjet refused the API key and secret key/);
    assert.match((await source().check({ api_key: 'a' })).connectionStatus.message, /Paste the Mailjet API key and its secret key/);
  } finally {
    await server.close();
    delete process.env.INLET_HTTP_REDIRECT;
  }
});

test('the recorded API answers like Mailjet: { Count, Data, Total }, Limit up to 1000, FromTS', () => {
  const api = createMailjetApi();
  const auth = `Basic ${Buffer.from(`${api.key}:${api.secret}`).toString('base64')}`;
  const req = (p, q = {}) => ({ method: 'GET', path: `/v3/REST/${p}`, query: new URLSearchParams(q), headers: { authorization: auth } });
  assert.equal(api.handler(req('contact', { Limit: '1001' })).status, 400);
  const page = api.handler(req('message', { Limit: '1000', FromTS: '1735689600', Sort: 'ArrivedAt' })).json;
  assert.deepEqual([page.Count, page.Total], [1000, 2308]);
  assert.equal(page.Data[0].Subject, undefined, 'subjects only with ShowSubject');
  assert.equal(api.handler(req('sender')).json.Count, 4);
  assert.equal(api.handler(req('sender')).status, 429, 'the fourth request is rate limited');
});

test('the connector registers with the core and lists its streams', async () => {
  const coreApi = fakeApi();
  const inlet = core.activate(coreApi);
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', inlet);
  connector.activate(api);
  const catalog = await coreApi.invoke('inlet:discover', 'source-mailjet', config);
  assert.deepEqual(catalog.streams.map((s) => s.name), STREAMS);
  assert.deepEqual(catalog.streams.filter((s) => s.sourceDefinedCursor).map((s) => s.name), ['messages']);
  api.dispose();
  coreApi.dispose();
});

test('without core 0.2.0 the connector says what to install', () => {
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', { apiVersion: 1, registerSource() {} });
  assert.throws(() => connector.activate(api), /0\.2\.0 or later/);
});
