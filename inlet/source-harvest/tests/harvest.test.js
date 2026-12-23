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
const { createHarvestApi } = require('./recorded/harvestApi');

const source = () => loadConfigSource(path.join(__dirname, '..', 'connector.json'));
const config = { account_id: '1234567', access_token: 'recorded-harvest-token', lookback_minutes: 5 };
const STREAMS = ['clients', 'contacts', 'projects', 'tasks', 'users', 'task_assignments', 'time_entries', 'expenses', 'invoices', 'estimates'];

const withApi = async (fn) => {
  const api = createHarvestApi();
  const server = await startApi(api.handler);
  redirect({ [api.origin]: server });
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

test('the account ID is a number, typed with or without spaces', () => {
  const account = (v) => expr.render(definition.vars.account, { config: { account_id: v } });
  assert.equal(String(account(' 1234567 ')), '1234567');
  assert.equal(String(account(1234567)), '1234567');
  assert.equal(account('acme'), null);
  assert.equal(account(''), null);
  assert.equal(account(undefined), null);
});

test('sign-in: a bearer token (a secret), the account ID and a User-Agent on every request', () => {
  assert.deepEqual(definition.requester.auth, { type: 'bearer', token: '{{ config.access_token | trim }}' });
  assert.equal(definition.spec.properties.access_token.secret, true);
  assert.equal(definition.spec.properties.account_id.secret, undefined);
  assert.equal(definition.requester.headers['Harvest-Account-Id'], '{{ vars.account }}');
  assert.match(definition.requester.headers['User-Agent'], /^Rosetta Studio Inlet \(https:\/\//);
  assert.equal(definition.requester.base, 'https://api.harvestapp.com/v2');
});

test('incremental reads ask for updated_since to the second, in UTC, and nothing on a first read without a start', async () => {
  const streams = await source().streams(config);
  assert.deepEqual(streams.map((s) => s.name), STREAMS);
  for (const s of streams) {
    assert.equal(s.def.incremental.cursor, 'updated_at', s.name);
    assert.equal(s.def.request.query.per_page, 2000, s.name);
    assert.equal(s.def.dedupe, true, s.name);
  }
  const q = streams[0].def.request.query.updated_since;
  assert.equal(expr.render(q, { start: '2025-01-01' }), '2025-01-01T00:00:00Z');
  assert.equal(expr.render(q, { start: '2025-03-04T05:06:07.890Z' }), '2025-03-04T05:06:07Z');
  assert.equal(expr.render(q, { start: null }), null);
  assert.equal(expr.render(streams[0].def.incremental.lookback, { config: {} }), '5m');
  assert.equal(expr.render(streams[0].def.incremental.lookback, { config: { lookback_minutes: 0 } }), '0m');
});

test('paging follows links.next and stops when it is null', () => {
  assert.deepEqual(definition.defaults.paginate, { type: 'next_url', url: '{{ response.links.next }}' });
  assert.equal(expr.render(definition.defaults.paginate.url, { response: { links: { next: null } } }), null);
  assert.equal(expr.render(definition.defaults.paginate.url, { response: { links: { next: 'https://api.harvestapp.com/v2/clients?cursor=abc&per_page=2000' } } }), 'https://api.harvestapp.com/v2/clients?cursor=abc&per_page=2000');
});

test('rows: nested client, project, user and invoice as ids, dates and times typed, unknown fields left out', async () => {
  const entries = (await source().streams(config)).find((s) => s.name === 'time_entries');
  const body = createHarvestApi().handler({ method: 'GET', path: '/v2/time_entries', query: new URLSearchParams('per_page=1'), headers: { authorization: 'Bearer recorded-harvest-token', 'harvest-account-id': '1234567', 'user-agent': 'x' } }).json;
  const found = selectRecords(body, entries.def.records, {}, {}, {});
  assert.equal(found.length, 1);
  const row = entries.toRow(found[0].record, entries.scope({}));
  assert.equal(row.id, 636704499);
  assert.equal(row.project_id, 14307000 + (4499 % 120));
  assert.equal(row.user_name, `User ${4499 % 18}`);
  assert.match(row.spent_date, /^\d{4}-\d{2}-\d{2}$/);
  assert.match(row.updated_at, /Z$/);
  assert.deepEqual([row.invoice_id, row.invoice_number, row.is_billed], [13150000 + (4499 % 240), String(1000 + (4499 % 240)), true]);
  assert.equal('user_assignment' in row, false);
  const projects = (await source().streams(config)).find((s) => s.name === 'projects');
  const p = projects.toRow({ id: 1, name: 'Site', client: { id: 9, name: 'ABC Corp', currency: 'USD' }, budget: null, starts_on: '2017-06-01', over_budget_notification_date: '', tags: [{ id: 1, name: 'x' }], updated_at: '2017-06-26T21:52:18Z' }, projects.scope({}));
  assert.deepEqual([p.client_id, p.client_name, p.budget, p.starts_on, p.over_budget_notification_date, p.updated_at], [9, 'ABC Corp', null, '2017-06-01', null, '2017-06-26T21:52:18.000Z']);
  assert.deepEqual(p.tags, [{ id: 1, name: 'x' }]);
});

test('Test source: signed in, a refused token, the wrong account, and a missing account ID', async () => {
  await withApi(async (api, server) => {
    const ok = await source().check(config);
    assert.equal(ok.connectionStatus.status, 'SUCCEEDED', ok.connectionStatus.message);
    assert.match(ok.connectionStatus.message, /Signed in to Harvest account 1234567 as User 0 \(administrator\)/);
    assert.equal(server.requests[0].path, '/v2/users/me');
    assert.equal(server.requests[0].headers['harvest-account-id'], '1234567');
    assert.equal(server.requests[0].headers.authorization, 'Bearer recorded-harvest-token');
    const refused = await source().check({ ...config, access_token: ' nope ' });
    assert.equal(refused.connectionStatus.status, 'FAILED');
    assert.match(refused.connectionStatus.message, /Harvest refused the personal access token: The access token provided is expired/);
    const other = await source().check({ ...config, account_id: '999' });
    assert.equal(other.connectionStatus.status, 'FAILED');
    assert.match(other.connectionStatus.message, /may not read account 999; check the account ID/);
  });
  const missing = await source().check({ ...config, account_id: 'my account' });
  assert.equal(missing.connectionStatus.status, 'FAILED');
  assert.match(missing.connectionStatus.message, /account ID is a number/);
});

test('the recorded API refuses too large pages and requests with no User-Agent, as Harvest documents', () => {
  const api = createHarvestApi();
  const headers = { authorization: 'Bearer recorded-harvest-token', 'harvest-account-id': '1234567', 'user-agent': 'x' };
  assert.equal(api.handler({ method: 'GET', path: '/v2/clients', query: new URLSearchParams('per_page=2001'), headers }).status, 422);
  assert.equal(api.handler({ method: 'GET', path: '/v2/clients', query: new URLSearchParams(), headers: { ...headers, 'user-agent': '' } }).status, 400);
});

test('the connector registers with the core and lists its streams, all incremental', async () => {
  const coreApi = fakeApi();
  const inlet = core.activate(coreApi);
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', inlet);
  connector.activate(api);
  assert.ok(inlet.listConnectors().some((c) => c.type === 'source-harvest'));
  const catalog = await coreApi.invoke('inlet:discover', 'source-harvest', config);
  assert.deepEqual(catalog.streams.map((s) => s.name), STREAMS);
  assert.deepEqual(catalog.streams.filter((s) => s.sourceDefinedCursor).map((s) => s.name), STREAMS);
  assert.deepEqual(catalog.streams.map((s) => s.sourceDefinedPrimaryKey), STREAMS.map(() => [['id']]));
  api.dispose();
  coreApi.dispose();
});

test('without core 0.2.0 the connector says what to install', () => {
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', { apiVersion: 1, registerSource() {} });
  assert.throws(() => connector.activate(api), /0\.2\.0 or later/);
});
