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
const { createActiveCampaignApi, ORIGIN } = require('./recorded/activecampaignApi');

const source = () => loadConfigSource(path.join(__dirname, '..', 'connector.json'));
const config = { api_url: 'https://acme.api-us1.com', api_key: 'k', start_date: '2025-01-01' };
const STREAMS = ['contacts', 'contact_lists', 'deals', 'pipelines', 'deal_stages', 'accounts', 'lists', 'tags', 'campaigns', 'automations', 'users'];

// The connector's vars for a config, worked out in order as the engine does.
const varsOf = (cfg) => {
  const scope = { config: cfg, vars: {} };
  for (const [name, template] of Object.entries(definition.vars)) scope.vars[name] = expr.render(template, scope);
  return scope.vars;
};

const withApi = async (fn) => {
  const api = createActiveCampaignApi();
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

test('the API URL: the whole address, the host, the account name or the activehosted address', () => {
  for (const url of ['https://acme.api-us1.com', 'https://ACME.api-us1.com/api/3/', 'acme.api-us1.com', ' acme ', 'https://acme.activehosted.com/app/contacts']) assert.equal(varsOf({ api_url: url }).host, 'acme.api-us1.com', url);
  assert.equal(varsOf({ api_url: 'https://acme.api-us2.com' }).host, 'acme.api-us2.com', 'another API host is kept');
  assert.equal(varsOf({ api_url: 'not an address' }).host, null);
  assert.equal(varsOf({ api_url: 'https://example.com' }).host, null);
  assert.equal(varsOf({}).host, null);
});

test('sign-in: the key in the Api-Token header; the key is a secret', () => {
  assert.deepEqual(definition.requester.auth, { type: 'header', name: 'Api-Token', value: '{{ vars.key }}' });
  assert.equal(varsOf({ api_key: ' k1 ' }).key, 'k1');
  assert.equal(definition.spec.properties.api_key.secret, true);
  assert.equal(definition.requester.base, 'https://{{ vars.host }}/api/3');
});

test('error text: the detail or title of the first error, else the message', () => {
  const [errors, message] = definition.requester.error;
  assert.equal(expr.render(errors, { response: { errors: [{ title: 'Invalid date', detail: 'Not a date', code: 'invalid' }] } }), 'Not a date');
  assert.equal(expr.render(errors, { response: { errors: [{ title: 'Invalid date', detail: '' }] } }), 'Invalid date');
  assert.equal(expr.render(errors, { response: { message: 'Forbidden' } }), null);
  assert.equal(expr.render(message, { response: { message: 'Forbidden' } }), 'Forbidden');
});

test('contacts: changed since a day before the cursor, ordered by id and paged with id_greater; older rows dropped', async () => {
  const streams = await source().streams(config);
  assert.deepEqual(streams.map((s) => s.name), STREAMS);
  const contacts = streams.find((s) => s.name === 'contacts');
  const q = contacts.def.request.query;
  assert.equal(expr.render(q['filters[updated_after]'], { start: '2025-03-05T01:00:00.000Z' }), '2025-03-04');
  assert.equal(expr.render(q['filters[updated_after]'], { start: '2025-01-01' }), '2024-12-31');
  assert.equal(expr.render(q['filters[updated_after]'], { start: null }), null);
  assert.equal(q['orders[id]'], 'ASC');
  assert.equal(q.limit, 100);
  assert.equal('offset' in q, false, 'contacts page with id_greater, not offset');
  assert.equal(expr.render(q.id_greater, { page: { token: null } }), null);
  assert.equal(expr.render(contacts.def.paginate.token, { response: { contacts: [{ id: '7' }, { id: '9' }] } }), '9');
  assert.equal(expr.truthy(expr.render(contacts.def.paginate.stop, { response: { contacts: [{ id: '1' }] } })), true);
  assert.equal(contacts.def.paginate.stopOnEmpty, false, 'a page whose rows are all older still pages on');
  const keep = (record, start) => selectRecords({ contacts: [record] }, contacts.def.records, { start }, {}, {}).length;
  assert.equal(keep({ id: '1', udate: '2024-12-31T18:59:59-05:00' }, '2025-01-01'), 0);
  assert.equal(keep({ id: '1', udate: '2024-12-31T19:00:00-05:00' }, '2025-01-01'), 1);
  assert.equal(keep({ id: '1', udate: '2001-01-01T00:00:00-05:00' }, null), 1);
  assert.equal(contacts.def.incremental.cursor, 'udate');
});

test('deals: changed since a day before the cursor, paged by offset on the whole page', async () => {
  const deals = (await source().streams(config)).find((s) => s.name === 'deals');
  const q = deals.def.request.query;
  assert.equal(expr.render(q['filters[updated_after]'], { start: '2025-06-01T00:00:00Z' }), '2025-05-31');
  assert.equal(expr.render(q.offset, { page: { token: null } }), 0);
  assert.equal(expr.render(deals.def.paginate.token, { page: { token: 100 }, response: { deals: new Array(100).fill({}) } }), 200);
  assert.equal(expr.render(deals.def.paginate.token, { page: { token: null }, response: { deals: new Array(100).fill({}) } }), 100);
  assert.equal(deals.def.incremental.cursor, 'mdate');
});

test('rows: text numbers stay as given, zero dates become null, nested names become columns', async () => {
  const streams = await source().streams(config);
  const contacts = streams.find((s) => s.name === 'contacts');
  const c = contacts.toRow({ id: '42', email: 'a@example.com', firstName: 'Ana', lastName: 'Lee', orgid: '3', bounced_date: '0000-00-00', last_open_date: '2025-02-01T10:00:00-05:00', last_click_date: null, cdate: '2025-01-01T09:00:00-05:00', udate: '2025-02-02T10:00:00-05:00', extra: 1 }, {});
  assert.deepEqual([c.id, c.first_name, c.last_name, c.orgid, c.bounced_date, c.last_click_date], ['42', 'Ana', 'Lee', '3', null, null]);
  assert.equal(c.last_open_date, '2025-02-01T15:00:00.000Z');
  assert.equal(c.udate, '2025-02-02T15:00:00.000Z');
  assert.equal('extra' in c, false);
  const deals = streams.find((s) => s.name === 'deals');
  const d = deals.toRow({ id: '5', title: 'Big', value: '150000', currency: 'usd', status: '1', winProbability: 60, nextdate: null, edate: '0000-00-00 00:00:00', mdate: '2025-03-01T00:00:00-05:00' }, {});
  assert.deepEqual([d.id, d.value, d.status, d.win_probability, d.edate, d.nextdate], ['5', '150000', '1', 60, null, null]);
  const accounts = streams.find((s) => s.name === 'accounts');
  const a = accounts.toRow({ id: '1', name: 'Acme', accountUrl: 'https://acme.example.com', contactCount: '4', createdTimestamp: '2025-01-01T00:00:00-05:00' }, {});
  assert.deepEqual([a.account_url, a.contact_count, a.created_timestamp], ['https://acme.example.com', '4', '2025-01-01T05:00:00.000Z']);
  assert.equal(streams.find((s) => s.name === 'lists').def.request.query['filters[channel]'], 'all');
  assert.equal(streams.find((s) => s.name === 'pipelines').def.records, 'dealGroups');
});

test('Test source: signed in, a refused key and bad settings', async () => {
  await withApi(async (api, server) => {
    const ok = await source().check({ api_url: `https://${api.host}`, api_key: api.apiKey });
    assert.equal(ok.connectionStatus.status, 'SUCCEEDED', ok.connectionStatus.message);
    assert.equal(ok.connectionStatus.message, 'Signed in to ActiveCampaign at rosetta-test.api-us1.com as admin@example.com.');
    assert.equal(server.requests[0].path, '/api/3/users/me');
    assert.equal(server.requests[0].headers['api-token'], api.apiKey);
    const refused = await source().check({ api_url: 'rosetta-test', api_key: 'nope' });
    assert.equal(refused.connectionStatus.status, 'FAILED');
    assert.match(refused.connectionStatus.message, /ActiveCampaign refused the API key for rosetta-test\.api-us1\.com \(Forbidden\)/);
    const badUrl = await source().check({ api_url: 'https://example.com', api_key: 'k' });
    assert.match(badUrl.connectionStatus.message, /Settings → Developer page, like https:\/\/acme\.api-us1\.com/);
    const noKey = await source().check({ api_url: 'acme', api_key: ' ' });
    assert.match(noKey.connectionStatus.message, /Paste the API key/);
  });
});

test('the recorded API answers like ActiveCampaign: 20 a page by default, email lists by default, a bad date refused', () => {
  const api = createActiveCampaignApi();
  const req = (p, q = {}) => ({ method: 'GET', path: `/api/3${p}`, query: new URLSearchParams(q), headers: { 'api-token': api.apiKey } });
  const first = api.handler(req('/contacts'));
  assert.equal(first.json.contacts.length, 20);
  assert.equal(first.json.meta.total, '260');
  assert.equal(api.handler(req('/lists')).json.lists.length, 5);
  assert.equal(api.handler(req('/contacts', { 'filters[updated_after]': 'soon' })).status, 400);
  assert.equal(api.handler(req('/tags', { limit: '500' })).json.tags.length, 100, 'at most 100 a page');
  assert.equal(api.handler(req('/users')).json.users.length, 4);
  const limited = api.handler(req('/users'));
  assert.equal(limited.status, 429, 'the sixth request is rate limited');
  assert.equal(limited.headers['retry-after'], '1');
  assert.equal(api.handler({ ...req('/users'), headers: {} }).status, 403);
});

test('the connector registers with the core and lists its streams', async () => {
  const coreApi = fakeApi();
  const inlet = core.activate(coreApi);
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', inlet);
  connector.activate(api);
  assert.ok(inlet.listConnectors().some((c) => c.type === 'source-activecampaign'));
  const catalog = await coreApi.invoke('inlet:discover', 'source-activecampaign', config);
  assert.deepEqual(catalog.streams.map((s) => s.name), STREAMS);
  assert.deepEqual(catalog.streams.filter((s) => s.sourceDefinedCursor).map((s) => s.name), ['contacts', 'deals']);
  api.dispose();
  coreApi.dispose();
});

test('without core 0.2.0 the connector says what to install', () => {
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', { apiVersion: 1, registerSource() {} });
  assert.throws(() => connector.activate(api), /0\.2\.0 or later/);
});
