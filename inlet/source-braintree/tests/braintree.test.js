'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { fakeApi } = require('../../core/tests/support/studio');
const core = require('../../core/main');
const { validateDefinition, loadConfigSource } = require('../../core/lib/declarative');
const hooks = require('../hooks');
const connector = require('../main');
const definition = require('../connector.json');

const config = { environment: 'production', public_key: 'recorded-public', private_key: 'recorded-braintree-private-key' };

test('the connector config has no problems', () => {
  assert.deepEqual(validateDefinition(definition, { hooks }), []);
});

test('rows: a transaction takes its amount as a number, the card from either snapshot shape, and the ids of its refunds', async () => {
  const source = loadConfigSource(path.join(__dirname, '..', 'connector.json'));
  const streams = await source.streams(config);
  const transactions = streams.find((s) => s.name === 'transactions');
  const row = transactions.toRow({ id: 'dHJhbnNhY3Rpb25fMQ', legacyId: 't1', createdAt: '2025-01-01T10:00:00.123456Z', status: 'SETTLED', amount: { value: '12.50', currencyCode: 'EUR' }, customer: { id: 'c1' }, paymentMethodSnapshot: { __typename: 'CreditCardTransactionDetails', creditCard: { brandCode: 'VISA', last4: '1111' } }, refunds: [{ id: 'r1' }], disbursementDetails: { date: '2025-01-03' } }, {});
  assert.deepEqual([row.amount, row.currency_code, row.customer_id, row.card_brand, row.card_last4, row.refund_ids, row.disbursement_date, row.created_at], [12.5, 'EUR', 'c1', 'VISA', '1111', ['r1'], '2025-01-03', '2025-01-01T10:00:00.123Z']);
  const vaulted = transactions.toRow({ id: 'x', paymentMethodSnapshot: { __typename: 'CreditCardDetails', brandCode: 'MASTERCARD', last4: '4444' }, refunds: null }, {});
  assert.deepEqual([vaulted.card_brand, vaulted.card_last4, vaulted.refund_ids], ['MASTERCARD', '4444', []]);
  const disputes = streams.find((s) => s.name === 'disputes');
  const d = disputes.toRow({ id: 'd1', receivedDate: '2025-02-01', statusHistory: [{ status: 'WON', effectiveDate: '2025-03-01' }, { status: 'OPEN', effectiveDate: '2025-02-01' }], amountDisputed: { value: '20.00', currencyCode: 'USD' } }, {});
  assert.deepEqual([d.last_status_date, d.amount_disputed, d.currency_code], ['2025-03-01', 20, 'USD']);
});

test('requests: searches page 50 at a time with after, inside a createdAt window', () => {
  for (const s of definition.streams) {
    assert.match(s.request.json.query, /first: 50, after: \$after/, s.name);
    assert.equal(s.request.json.variables.after, '{{ page.token }}', s.name);
  }
  for (const name of ['transactions', 'refunds', 'customers']) {
    const s = definition.streams.find((x) => x.name === name);
    assert.deepEqual(s.request.json.variables.input.createdAt, { greaterThanOrEqualTo: '{{ slice.start }}', lessThanOrEqualTo: '{{ slice.end }}' });
    assert.equal(s.slices.type, 'time_windows');
  }
});

test('hooks: btData turns an errors list into an error; latestDate takes the newest status day', () => {
  assert.deepEqual(hooks.btData({ data: { transactions: { edges: [] } } }), { transactions: { edges: [] } });
  assert.throws(() => hooks.btData({ errors: [{ message: 'Unknown or expired', extensions: { errorClass: 'AUTHORIZATION' } }] }), (e) => /AUTHORIZATION/.test(e.message) && e.failureType === 'config_error');
  assert.throws(() => hooks.btData({ data: { transactions: null }, errors: [{ message: 'Field is invalid', extensions: { errorClass: 'VALIDATION' } }] }), (e) => /VALIDATION/.test(e.message) && !e.failureType);
  assert.equal(hooks.latestDate([{ effectiveDate: '2025-01-02' }, { effectiveDate: '2025-03-04' }, { effectiveDate: null }]), '2025-03-04');
  assert.equal(hooks.latestDate([], '2025-01-01'), '2025-01-01');
});

test('sign-in: Basic with the public and private key, the version header, and the sandbox host', async (t) => {
  assert.deepEqual([definition.requester.auth.type, definition.spec.properties.private_key.secret, !!definition.spec.properties.public_key.secret], ['basic', true, false]);
  const sent = [];
  const realFetch = global.fetch;
  global.fetch = async (url, options) => {
    sent.push({ url: String(url), headers: options.headers, body: JSON.parse(options.body) });
    return new Response(JSON.stringify({ data: { ping: 'pong', viewer: { merchant: { id: 'm1', companyName: 'Shop' }, user: { name: 'Ana' } } } }), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  t.after(() => { global.fetch = realFetch; });
  const source = loadConfigSource(path.join(__dirname, '..', 'connector.json'));
  const [ok, message] = await source.checkConnection({ ...config, environment: 'sandbox', api_version: '2026-12-22' });
  assert.equal(ok, true, message);
  assert.match(message, /sandbox.*Shop as Ana/);
  assert.equal(sent[0].url, 'https://payments.sandbox.braintree-api.com/graphql');
  const headers = Object.fromEntries(Object.entries(sent[0].headers).map(([k, v]) => [k.toLowerCase(), v]));
  assert.equal(headers.authorization, `Basic ${Buffer.from('recorded-public:recorded-braintree-private-key').toString('base64')}`);
  assert.equal(headers['braintree-version'], '2026-12-22');
});

test('the connector registers with the core and lists its streams', async () => {
  const coreApi = fakeApi();
  const inlet = core.activate(coreApi);
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', inlet);
  connector.activate(api);
  const catalog = await coreApi.invoke('inlet:discover', 'source-braintree', config);
  assert.deepEqual(catalog.streams.map((s) => s.name), ['merchant_accounts', 'transactions', 'refunds', 'disputes', 'customers', 'subscriptions']);
  assert.deepEqual(catalog.streams.filter((s) => s.sourceDefinedCursor).map((s) => s.name), ['transactions', 'refunds', 'disputes', 'customers']);
  api.dispose();
  coreApi.dispose();
});

test('without core 0.2.0 the connector says what to install', () => {
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', { apiVersion: 1, registerSource() {} });
  assert.throws(() => connector.activate(api), /0\.2\.0 or later/);
});
