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
const { createRecurlyApi } = require('./recorded/recurlyApi');

const source = () => loadConfigSource(path.join(__dirname, '..', 'connector.json'));
const config = { api_key: 'k', region: 'us', include_line_items: true };
const ALL = ['accounts', 'subscriptions', 'invoices', 'line_items', 'transactions', 'plans', 'add_ons', 'coupons', 'credit_payments'];

test('the connector config has no problems', () => {
  assert.deepEqual(validateDefinition(definition), []);
});

test('the data center picks the host', () => {
  assert.equal(expr.render(definition.vars.base, { config: { region: 'us' } }), 'https://v3.recurly.com');
  assert.equal(expr.render(definition.vars.base, { config: {} }), 'https://v3.recurly.com');
  assert.equal(expr.render(definition.vars.base, { config: { region: 'eu' } }), 'https://v3.eu.recurly.com');
});

test('rows: account, plan and invoice references become columns, times stay ISO', async () => {
  const streams = await source().streams(config);
  const subscriptions = streams.find((s) => s.name === 'subscriptions');
  const row = subscriptions.toRow({ id: 's1', account: { id: 'a1', code: 'customer-1' }, plan: { id: 'p1', code: 'gold' }, state: 'active', unit_amount: 19.99, quantity: 2, add_ons: [{ id: 'x' }], updated_at: '2025-02-01T10:00:00Z', extra: 1 }, {});
  assert.deepEqual([row.id, row.account_id, row.account_code, row.plan_id, row.plan_code, row.state, row.unit_amount, row.quantity, row.updated_at], ['s1', 'a1', 'customer-1', 'p1', 'gold', 'active', 19.99, 2, '2025-02-01T10:00:00.000Z']);
  assert.deepEqual(row.add_ons, [{ id: 'x' }]);
  assert.equal('extra' in row, false);
  const payments = streams.find((s) => s.name === 'credit_payments');
  const p = payments.toRow({ id: 'c1', applied_to_invoice: { id: 'i1', number: '1001' }, original_invoice: { id: 'i0', number: '900' }, refund_transaction: { id: 't1' }, amount: 5 }, {});
  assert.deepEqual([p.applied_to_invoice_number, p.original_invoice_id, p.refund_transaction_id], ['1001', 'i0', 't1']);
});

test('sign-in: the private key as the Basic user name with no password, and the API version in Accept', () => {
  assert.deepEqual(definition.requester.auth, { type: 'basic', username: '{{ config.api_key | trim }}', password: '' });
  assert.equal(definition.requester.headers.accept, 'application/vnd.recurly.v2021-02-25+json');
  assert.equal(definition.spec.properties.api_key.secret, true);
});

test('every list is read by updated_at, oldest first, from the saved cursor (inclusive), following next', () => {
  const q = definition.defaults.request.query;
  assert.deepEqual([q.limit, q.sort, q.order], [200, 'updated_at', 'asc']);
  assert.equal(expr.render(q.begin_time, { start: '2025-01-01' }), '2025-01-01T00:00:00.000Z');
  assert.equal(expr.render(q.begin_time, { start: null }), null);
  assert.deepEqual(definition.defaults.paginate, { type: 'next_url', url: '{{ response.next }}', stop: '{{ not response.has_more }}' });
  assert.equal(definition.defaults.incremental.sorted, true);
});

test('line items can be switched off', async () => {
  assert.deepEqual((await source().streams(config)).map((s) => s.name), ALL);
  assert.deepEqual((await source().streams({ ...config, include_line_items: false })).map((s) => s.name), ALL.filter((n) => n !== 'line_items'));
});

test('a 406 for the API version is reported with Recurly\'s message', async () => {
  const api = createRecurlyApi();
  const server = await startApi((req) => api.handler({ ...req, headers: { ...req.headers, accept: 'application/json' } }));
  redirect({ 'https://v3.recurly.com': server });
  try {
    const status = await source().check({ ...config, api_key: api.apiKey });
    assert.equal(status.connectionStatus.status, 'FAILED');
    assert.match(status.connectionStatus.message, /406: A valid API version was not supplied/);
    assert.equal(server.requests[0].headers.accept, 'application/vnd.recurly.v2021-02-25+json');
  } finally {
    await server.close();
    delete process.env.INLET_HTTP_REDIRECT;
  }
});

test('the connector registers with the core and lists its streams', async () => {
  const coreApi = fakeApi();
  const inlet = core.activate(coreApi);
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', inlet);
  connector.activate(api);
  assert.ok(inlet.listConnectors().some((c) => c.type === 'source-recurly'));
  const catalog = await coreApi.invoke('inlet:discover', 'source-recurly', config);
  assert.deepEqual(catalog.streams.map((s) => s.name), ALL);
  assert.deepEqual(catalog.streams.filter((s) => s.sourceDefinedCursor).map((s) => s.name), ALL);
  api.dispose();
  coreApi.dispose();
});

test('without core 0.2.0 the connector says what to install', () => {
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', { apiVersion: 1, registerSource() {} });
  assert.throws(() => connector.activate(api), /0\.2\.0 or later/);
});
