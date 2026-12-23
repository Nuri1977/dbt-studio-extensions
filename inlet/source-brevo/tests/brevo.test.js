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
const { createBrevoApi, ORIGIN } = require('./recorded/brevoApi');

const source = () => loadConfigSource(path.join(__dirname, '..', 'connector.json'));
const config = { api_key: 'xkeysib-abc', start_date: '2025-01-01', event_days: 30 };
const STREAMS = ['contacts', 'lists', 'folders', 'email_campaigns', 'sms_campaigns', 'email_templates', 'senders', 'email_events', 'deals', 'companies'];

const withApi = async (fn) => {
  const api = createBrevoApi();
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

test('sign-in: the key in the api-key header; the key is a secret; rate limits retried longer', () => {
  assert.deepEqual(definition.requester.auth, { type: 'header', name: 'api-key', value: '{{ vars.key }}' });
  assert.equal(definition.requester.base, 'https://api.brevo.com/v3');
  assert.equal(definition.spec.properties.api_key.secret, true);
  assert.equal(definition.requester.retry.max, 8, 'email events allow 5 requests a minute');
});

test('error text: the message, else the code', () => {
  const [message, code] = definition.requester.error;
  assert.equal(expr.render(message, { response: { code: 'unauthorized', message: 'Key not found' } }), 'Key not found');
  assert.equal(expr.render(code, { response: { code: 'unauthorized' } }), 'unauthorized');
});

test('contacts, deals and companies ask for rows modified since the cursor, oldest created first', async () => {
  const streams = await source().streams(config);
  assert.deepEqual(streams.map((s) => s.name), STREAMS);
  for (const [name, cursor] of [['contacts', 'modified_at'], ['deals', 'last_updated_date'], ['companies', 'last_updated_at']]) {
    const s = streams.find((x) => x.name === name);
    const q = s.def.request.query;
    assert.equal(expr.render(q.modifiedSince, { start: '2025-01-01' }), '2025-01-01T00:00:00.000Z', name);
    assert.equal(expr.render(q.modifiedSince, { start: null }), null);
    assert.equal(q.sort, 'asc');
    assert.equal(s.def.incremental.cursor, cursor);
    assert.equal(s.def.incremental.filter, true);
  }
  const contacts = streams.find((s) => s.name === 'contacts');
  assert.equal(contacts.def.request.query.limit, 1000);
  assert.equal(contacts.def.paginate.size, 1000);
  const companies = streams.find((s) => s.name === 'companies');
  assert.equal(companies.def.paginate.type, 'page_number');
  assert.equal(companies.def.request.query.offset, null, 'companies page with page, not offset');
  assert.equal(expr.render(companies.def.request.query.page, { page: { number: 2 } }), 2);
});

test('email events: days of 30-day windows, from the start date or the last days on the first sync', async () => {
  const events = (await source().streams(config)).find((s) => s.name === 'email_events');
  const now = '2026-12-23T10:00:00.000Z';
  assert.equal(expr.render(events.def.incremental.start, { config, now }), '2026-11-23T10:00:00.000Z');
  assert.equal(expr.render(events.def.incremental.start, { config: { start_date: '2026-12-20' }, now }), '2026-12-20T00:00:00.000Z');
  assert.equal(expr.render(events.def.incremental.start, { config: {}, now }), '2026-11-23T10:00:00.000Z');
  assert.equal(expr.render(events.def.incremental.start, { config: { event_days: 90 }, now }), '2026-09-24T10:00:00.000Z');
  const q = events.def.request.query;
  assert.equal(expr.render(q.startDate, { slice: { start: '2026-11-23T10:00:00.000Z' } }), '2026-11-23');
  assert.equal(expr.render(q.endDate, { slice: { end: now } }), '2026-12-23');
  assert.equal(expr.render(events.def.slices.step, {}), '30d');
  assert.deepEqual(events.def.primaryKey, ['message_id', 'event', 'date', 'email', 'link']);
  assert.equal(events.def.dedupe, true, 'windows meet on a day that is asked for twice');
  const row = events.toRow({ email: 'a@example.com', date: '2026-12-01T10:00:00.000Z', messageId: '<m1>', event: 'delivered', templateId: 3 }, {});
  assert.deepEqual([row.message_id, row.link, row.template_id, row.date], ['<m1>', '', 3, '2026-12-01T10:00:00.000Z']);
});

test('rows: nested statistics, sender and attributes become columns; empty times are null', async () => {
  const streams = await source().streams(config);
  const campaigns = streams.find((s) => s.name === 'email_campaigns');
  assert.equal(campaigns.def.request.query.excludeHtmlContent, 'true');
  assert.equal(campaigns.def.request.query.statistics, 'globalStats');
  const c = campaigns.toRow({ id: 4, name: 'News', status: 'sent', scheduledAt: '', sentDate: '2025-02-01T10:00:00.000Z', sender: { id: 1, name: 'Shop', email: 's@example.com' }, statistics: { globalStats: { sent: 10, delivered: 9, uniqueViews: 5, opensRate: 50.5 } }, htmlContent: '<p>x</p>', createdAt: '2025-01-01T00:00:00.000Z' }, {});
  assert.deepEqual([c.id, c.sender_email, c.sent, c.delivered, c.unique_views, c.opens_rate, c.scheduled_at, c.sent_date], [4, 's@example.com', 10, 9, 5, 50.5, null, '2025-02-01T10:00:00.000Z']);
  assert.equal('htmlContent' in c || 'html_content' in c, false);
  const deals = streams.find((s) => s.name === 'deals');
  const d = deals.toRow({ id: 'd1', attributes: { deal_name: 'Big', amount: 12.5, last_updated_date: '2025-03-01T00:00:00.000Z', custom: 'x' }, linkedContactsIds: [1], linkedCompaniesIds: ['c1'] }, {});
  assert.deepEqual([d.id, d.deal_name, d.amount, d.last_updated_date, d.attributes.custom, d.linked_companies_ids], ['d1', 'Big', 12.5, '2025-03-01T00:00:00.000Z', 'x', ['c1']]);
  const senders = streams.find((s) => s.name === 'senders');
  assert.deepEqual(expr.renderDeep(senders.def.request.query, {}, {}, { dropNull: true }), {}, 'senders take no paging parameters');
});

test('Test source: signed in, a refused key and bad settings', async () => {
  await withApi(async (api, server) => {
    const ok = await source().check({ api_key: api.apiKey });
    assert.equal(ok.connectionStatus.status, 'SUCCEEDED', ok.connectionStatus.message);
    assert.equal(ok.connectionStatus.message, 'Signed in to Brevo as owner@example.com (Rosetta Shop).');
    assert.equal(server.requests[0].path, '/v3/account');
    assert.equal(server.requests[0].headers['api-key'], api.apiKey);
    const refused = await source().check({ api_key: 'xkeysib-nope' });
    assert.equal(refused.connectionStatus.status, 'FAILED');
    assert.match(refused.connectionStatus.message, /Brevo refused the API key \(Key not found\)/);
    const smtp = await source().check({ api_key: 'xsmtpsib-123' });
    assert.match(smtp.connectionStatus.message, /That is an SMTP key/);
    const none = await source().check({ api_key: ' ' });
    assert.match(none.connectionStatus.message, /Paste a Brevo API key/);
  });
});

test('the recorded API answers like Brevo: newest first by default, limits enforced, 90 days of events at most', () => {
  const api = createBrevoApi();
  const req = (p, q = {}) => ({ method: 'GET', path: `/v3${p}`, query: new URLSearchParams(q), headers: { 'api-key': api.apiKey } });
  const first = api.handler(req('/contacts'));
  assert.equal(first.json.contacts.length, 50);
  assert.equal(first.json.count, 1250);
  assert.equal(first.json.contacts[0].id, 1250, 'newest first without sort');
  assert.equal(api.handler(req('/contacts/lists', { limit: '100' })).status, 400, 'lists take 50 at most');
  assert.equal(api.handler(req('/contacts/folders')).json.folders.length, 4);
  const limited = api.handler(req('/senders'));
  assert.equal(limited.status, 429, 'the fourth request is rate limited');
  assert.equal(limited.headers['x-sib-ratelimit-reset'], '1');
  const day = (t) => new Date(t).toISOString().slice(0, 10);
  assert.equal(api.handler(req('/smtp/statistics/events', { startDate: day(api.today - 100 * 86400000), endDate: day(api.today) })).status, 400);
  assert.equal(api.handler(req('/smtp/statistics/events')).json.events.length, 2500, 'the last 30 days without dates');
  assert.equal(api.handler({ ...req('/account'), headers: {} }).status, 401);
});

test('the connector registers with the core and lists its streams', async () => {
  const coreApi = fakeApi();
  const inlet = core.activate(coreApi);
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', inlet);
  connector.activate(api);
  assert.ok(inlet.listConnectors().some((c) => c.type === 'source-brevo'));
  const catalog = await coreApi.invoke('inlet:discover', 'source-brevo', config);
  assert.deepEqual(catalog.streams.map((s) => s.name), STREAMS);
  assert.deepEqual(catalog.streams.filter((s) => s.sourceDefinedCursor).map((s) => s.name), ['contacts', 'email_events', 'deals', 'companies']);
  api.dispose();
  coreApi.dispose();
});

test('without core 0.2.0 the connector says what to install', () => {
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', { apiVersion: 1, registerSource() {} });
  assert.throws(() => connector.activate(api), /0\.2\.0 or later/);
});
