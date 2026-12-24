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
const hooks = require('../hooks');
const definition = require('../connector.json');
const { createCampaignMonitorApi, ORIGIN } = require('./recorded/campaignMonitorApi');

const source = () => loadConfigSource(path.join(__dirname, '..', 'connector.json'));
const config = { api_key: 'sample-key-for-tests', start_date: '2025-01-01', campaign_activity_days: 60 };
const STREAMS = ['clients', 'lists', 'segments', 'templates', 'campaigns', 'campaign_summaries', 'campaign_opens', 'campaign_clicks', 'campaign_bounces', 'subscribers', 'unsubscribed_subscribers', 'suppression_list'];

const withApi = async (fn) => {
  const api = createCampaignMonitorApi();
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
  assert.deepEqual(validateDefinition(definition, { hooks }), []);
});

test('sign-in: HTTP Basic with the API key as the username and a dummy password; the key is a secret', () => {
  assert.deepEqual(definition.requester.auth, { type: 'basic', username: '{{ vars.api_key }}', password: 'x' });
  assert.equal(expr.render(definition.vars.api_key, { config: { api_key: ' abc ' } }), 'abc');
  assert.equal(definition.spec.properties.api_key.secret, true);
  assert.equal(definition.spec.properties.client_ids.secret, undefined);
  assert.equal(definition.requester.base, 'https://api.createsend.com/api/v3.3');
});

test('client IDs: split on commas, spaces and empty parts dropped', () => {
  assert.deepEqual(expr.render(definition.vars.client_ids, { config: { client_ids: ' a1, b2 ,,' } }), ['a1', 'b2']);
  assert.deepEqual(expr.render(definition.vars.client_ids, { config: {} }), []);
  assert.equal(expr.render(definition.vars.activity_seconds, { config: { campaign_activity_days: 2 } }), 172800);
  assert.equal(expr.render(definition.vars.activity_seconds, { config: {} }), 60 * 86400);
});

test('error text: the Message with its Code', () => {
  const [message, lower] = definition.requester.error;
  assert.equal(expr.render(message, { response: { Code: 100, Message: 'Invalid API Key' } }), 'Invalid API Key (code 100)');
  assert.equal(expr.render(message, { response: { Message: 'Oops' } }), 'Oops');
  assert.equal(expr.render(message, { response: {} }), null);
  assert.equal(expr.render(lower, { response: { message: 'x' } }), 'x');
});

test('Test source asks for the clients, or for the first client given', () => {
  const p = definition.check.request.path;
  assert.equal(expr.render(p, { vars: { client_ids: [] } }), '/clients.json');
  assert.equal(expr.render(p, { vars: { client_ids: ['a1', 'b2'] } }), '/clients/a1.json');
});

test('campaigns: sent since the cursor day, oldest first, 1,000 a page until the last page', async () => {
  const streams = await source().streams(config);
  assert.deepEqual(streams.map((s) => s.name), STREAMS);
  const s = streams.find((x) => x.name === 'campaigns');
  const q = s.def.request.query;
  assert.equal(expr.render(q.sentFromDate, { start: '2025-03-14T14:00:00.000Z' }), '2025-03-14');
  assert.equal(expr.render(q.sentFromDate, { start: null }), null);
  assert.equal(q.orderdirection, 'asc');
  assert.equal(q.pagesize, 1000);
  assert.equal(expr.render(q.page, { page: { number: 3 } }), 3);
  assert.equal(s.def.paginate.type, 'page_number');
  assert.equal(expr.render(s.def.paginate.stop, { response: { PageNumber: 2, NumberOfPages: 2 } }), true);
  assert.equal(expr.render(s.def.paginate.stop, { response: { PageNumber: 1, NumberOfPages: 2 } }), false);
  assert.deepEqual([s.def.incremental.cursor, s.def.incremental.filter], ['sent_date', true]);
  assert.equal(expr.render(s.def.request.path, { slice: { parent: { client_id: 'a1' } } }), '/clients/a1/campaigns.json');
});

test('opens, clicks and bounces: since the cursor to the minute, by date, for campaigns sent within the activity days', async () => {
  const streams = await source().streams(config);
  for (const name of ['campaign_opens', 'campaign_clicks', 'campaign_bounces']) {
    const s = streams.find((x) => x.name === name);
    const q = s.def.request.query;
    assert.equal(expr.render(q.date, { start: '2025-03-14T14:00:59.000Z' }), '2025-03-14 14:00', name);
    assert.equal(expr.render(q.date, { start: '2025-01-01' }), '2025-01-01 00:00');
    assert.equal(expr.render(q.date, { start: null }), null);
    assert.deepEqual([q.orderfield, q.orderdirection, q.pagesize], ['date', 'asc', 1000]);
    assert.equal(s.def.incremental.cursor, 'date');
    assert.equal(s.def.slices.stream, 'campaigns');
    const keep = (sent, start) => expr.truthy(expr.render(s.def.slices.where, { start, vars: { activity_seconds: 60 * 86400 }, record: { sent_date: sent } }));
    assert.equal(keep('2025-01-13T15:00:00.000Z', '2025-03-14T14:00:00.000Z'), true);
    assert.equal(keep('2025-01-12T13:00:00.000Z', '2025-03-14T14:00:00.000Z'), false);
    assert.equal(keep('2001-01-01T00:00:00.000Z', null), true, 'every campaign when there is no start');
  }
  assert.deepEqual(streams.find((x) => x.name === 'campaign_clicks').pk, ['campaign_id', 'list_id', 'email_address', 'date', 'url']);
});

test('subscribers: from the day before the cursor (active ones come after the day), dropping what is older', async () => {
  const streams = await source().streams(config);
  for (const name of ['subscribers', 'unsubscribed_subscribers']) {
    const s = streams.find((x) => x.name === name);
    const q = s.def.request.query;
    assert.equal(expr.render(q.date, { start: '2025-02-07T06:15:00.000Z' }), '2025-02-06');
    assert.equal(expr.render(q.date, { start: null }), null);
    assert.deepEqual([q.orderfield, q.includetrackingpreference, q.includesmspreference], ['date', 'true', 'true']);
    assert.deepEqual([s.def.incremental.cursor, s.def.incremental.filter], ['date', true]);
    assert.deepEqual(s.pk, ['list_id', 'email_address']);
    assert.equal(s.def.slices.stream, 'lists');
  }
  for (const name of ['clients', 'lists', 'segments', 'templates', 'campaign_summaries', 'suppression_list']) assert.equal(streams.find((x) => x.name === name).def.incremental, undefined, name);
});

test('rows: names in snake case, times without a zone read as written, IDs from the parent', async () => {
  const streams = await source().streams(config);
  const camp = streams.find((x) => x.name === 'campaigns');
  const c = camp.toRow({ CampaignID: 'c1', Subject: 'Hi', SentDate: '2025-01-22 09:00:00', TotalRecipients: 12, Tags: ['a'], Extra: 1 }, { slice: { parent: { client_id: 'a1' } } });
  assert.deepEqual([c.campaign_id, c.client_id, c.subject, c.total_recipients, c.tags, c.sent_date], ['c1', 'a1', 'Hi', 12, ['a'], '2025-01-22T09:00:00.000Z']);
  assert.equal('Extra' in c, false);
  const subs = streams.find((x) => x.name === 'subscribers');
  const s = subs.toRow({ EmailAddress: 'x@example.com', Date: '2025-01-01 00:20:30', ListJoinedDate: null, CustomFields: [{ Key: 'Plan', Value: 'Pro' }], ConsentToTrack: 'Yes' }, { slice: { parent: { list_id: 'l1' } } });
  assert.deepEqual([s.list_id, s.email_address, s.date, s.list_joined_date, s.consent_to_track], ['l1', 'x@example.com', '2025-01-01T00:20:30.000Z', null, 'Yes']);
  assert.deepEqual(s.custom_fields, [{ Key: 'Plan', Value: 'Pro' }]);
  const sum = streams.find((x) => x.name === 'campaign_summaries');
  const r = sum.toRow({ Recipients: 9, TotalOpened: 4, UniqueOpened: 3 }, { slice: { parent: { campaign_id: 'c1', client_id: 'a1' } } });
  assert.deepEqual([r.campaign_id, r.client_id, r.recipients, r.total_opened, r.unique_opened], ['c1', 'a1', 9, 4, 3]);
});

test('readClients: the clients the key sees, or only the IDs given, with their details and never their API key', async () => {
  const sent = [];
  const send = async (req, local) => {
    sent.push(expr.render(req.path, local || {}));
    if (req.path === '/clients.json') return { body: [{ ClientID: 'a1', Name: 'A' }, { ClientID: 'b2', Name: 'B' }] };
    const id = local.client.id;
    return { body: { ApiKey: 'sample-client-key', BasicDetails: { ClientID: id, CompanyName: `Co ${id}`, Country: 'X', TimeZone: '(GMT) UTC', PrimaryContactName: 'P', PrimaryContactEmail: 'p@example.com' } } };
  };
  const all = [];
  for await (const row of hooks.readClients({ vars: { client_ids: [] }, send })) all.push(row);
  assert.deepEqual(sent, ['/clients.json', '/clients/a1.json', '/clients/b2.json']);
  assert.deepEqual(all.map((r) => [r.client_id, r.name, r.time_zone]), [['a1', 'Co a1', '(GMT) UTC'], ['b2', 'Co b2', '(GMT) UTC']]);
  assert.ok(all.every((r) => !JSON.stringify(r).includes('sample-client-key')), 'the client API key is not kept');
  sent.length = 0;
  const some = [];
  for await (const row of hooks.readClients({ vars: { client_ids: ['b2'] }, send })) some.push(row);
  assert.deepEqual(sent, ['/clients/b2.json']);
  assert.equal(some.length, 1);
});

test('Test source: signed in, with client IDs, a refused key, an empty key, an unknown client', async () => {
  await withApi(async (api, server) => {
    const ok = await source().check({ api_key: api.apiKey });
    assert.equal(ok.connectionStatus.status, 'SUCCEEDED', ok.connectionStatus.message);
    assert.equal(ok.connectionStatus.message, 'Signed in to Campaign Monitor; the key sees 2 client(s), first Rosetta Agency Client.');
    assert.equal(server.requests[0].path, '/api/v3.3/clients.json');
    assert.equal(server.requests[0].headers.authorization, `Basic ${Buffer.from(`${api.apiKey}:x`).toString('base64')}`);
    const one = await source().check({ api_key: api.apiKey, client_ids: `${api.clients[1].id}` });
    assert.equal(one.connectionStatus.message, 'Signed in to Campaign Monitor; client Second Client.');
    const refused = await source().check({ api_key: 'nope' });
    assert.equal(refused.connectionStatus.status, 'FAILED');
    assert.match(refused.connectionStatus.message, /Campaign Monitor refused the API key \(Invalid API Key \(code 100\)\)/);
    const empty = await source().check({ api_key: ' ' });
    assert.match(empty.connectionStatus.message, /Paste a Campaign Monitor API key/);
    const unknown = await source().check({ api_key: api.apiKey, client_ids: 'not-a-client' });
    assert.equal(unknown.connectionStatus.status, 'FAILED');
    assert.match(unknown.connectionStatus.message, /did not find the client \(Invalid ClientID \(code 102\)\)/);
  });
});

test('Test source: a client key that may not list clients is told to fill in Client IDs', () => {
  const rule = definition.check.errors.find((e) => e.status === 403);
  assert.match(expr.render(rule.message, { error: 'Forbidden (code 403)' }), /may not read this \(Forbidden \(code 403\)\)\. A client's own API key cannot list clients: fill in Client IDs/);
});

test('the recorded API answers like Campaign Monitor: newest campaigns first by default, active subscribers after the day, page size limits', () => {
  const api = createCampaignMonitorApi();
  const auth = `Basic ${Buffer.from(`${api.apiKey}:x`).toString('base64')}`;
  const req = (p, q = {}) => ({ method: 'GET', path: `/api/v3.3${p}`, query: new URLSearchParams(q), headers: { authorization: auth } });
  const [a] = api.clients;
  const camps = api.handler(req(`/clients/${a.id}/campaigns.json`)).json;
  assert.ok(camps.Results[0].SentDate > camps.Results[1].SentDate, 'newest first');
  assert.equal(camps.NumberOfPages, 1);
  const l1 = `l1${'0'.repeat(29)}1`;
  const active = api.handler(req(`/lists/${l1}/active.json`, { date: '2024-12-31' })).json;
  assert.equal(active.TotalNumberOfRecords, 1580);
  assert.equal(active.NumberOfPages, 2);
  assert.ok(active.Results.every((s) => s.Date >= '2025-01-01'));
  assert.equal(api.handler(req(`/lists/${l1}/active.json`, { pagesize: '5' })).status, 400);
  assert.equal(api.handler(req(`/lists/${l1}/active.json`, { date: '2025-01-01 10:00' })).status, 400, 'subscriber dates are days');
  assert.equal(api.handler(req(`/clients/${a.id}/segments.json`)).json.length, 2);
  assert.equal(api.handler(req('/clients/nope/templates.json')).json.Code, 102);
  assert.equal(api.handler(req(`/clients/${a.id}/lists.json`)).status, 429, 'the seventh call is rate limited');
  assert.equal(api.handler({ ...req('/clients.json'), headers: {} }).status, 401);
});

test('the connector registers with the core and lists its streams', async () => {
  const coreApi = fakeApi();
  const inlet = core.activate(coreApi);
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', inlet);
  connector.activate(api);
  assert.ok(inlet.listConnectors().some((c) => c.type === 'source-campaign-monitor'));
  const catalog = await coreApi.invoke('inlet:discover', 'source-campaign-monitor', config);
  assert.deepEqual(catalog.streams.map((s) => s.name), STREAMS);
  assert.deepEqual(catalog.streams.filter((s) => s.sourceDefinedCursor).map((s) => s.name), ['campaigns', 'campaign_opens', 'campaign_clicks', 'campaign_bounces', 'subscribers', 'unsubscribed_subscribers']);
  api.dispose();
  coreApi.dispose();
});

test('without core 0.2.0 the connector says what to install', () => {
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', { apiVersion: 1, registerSource() {} });
  assert.throws(() => connector.activate(api), /0\.2\.0 or later/);
});
