'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { fakeApi } = require('../../core/tests/support/studio');
const core = require('../../core/main');
const { validateDefinition, loadConfigSource } = require('../../core/lib/declarative');
const connector = require('../main');
const definition = require('../connector.json');

const config = { client_id: 'c', client_secret: 's', environment: 'live', window_days: 7, lookback_hours: 6 };

test('the connector config has no problems', () => {
  assert.deepEqual(validateDefinition(definition), []);
});

test('rows: a transaction takes its amounts, payer and dates from the nested objects', async () => {
  const source = loadConfigSource(path.join(__dirname, '..', 'connector.json'));
  const transactions = (await source.streams(config)).find((s) => s.name === 'transactions');
  const row = transactions.toRow(
    { transaction_info: { transaction_id: 'RX1', transaction_event_code: 'T0006', transaction_initiation_date: '2025-01-01T10:00:00+0000', transaction_amount: { currency_code: 'EUR', value: '12.50' }, fee_amount: { currency_code: 'EUR', value: '-0.93' }, transaction_status: 'S' }, payer_info: { email_address: 'b@example.com', payer_name: { given_name: 'Ana', surname: 'K' } }, cart_info: { item_details: [] } },
    { response: { account_number: 'ACC1' } },
  );
  assert.deepEqual([row.transaction_id, row.account_number, row.event_code, row.currency, row.amount, row.fee_amount, row.payer_name, row.transaction_initiation_date], ['RX1', 'ACC1', 'T0006', 'EUR', '12.50', '-0.93', 'Ana K', '2025-01-01T10:00:00.000Z']);
  assert.deepEqual(row.cart_info, { item_details: [] });
});

test('rows: a balance takes the account and times from the answer', async () => {
  const source = loadConfigSource(path.join(__dirname, '..', 'connector.json'));
  const balances = (await source.streams(config)).find((s) => s.name === 'balances');
  const row = balances.toRow({ currency: 'USD', primary: true, total_balance: { currency_code: 'USD', value: '10.00' } }, { response: { account_id: 'ACC1', as_of_time: '2025-01-01T00:00:00Z' } });
  assert.deepEqual([row.currency, row.account_id, row.total_balance, row.as_of_time], ['USD', 'ACC1', '10.00', '2025-01-01T00:00:00.000Z']);
});

test('sign-in: OAuth client credentials, client ID and secret as Basic, on the live or sandbox host', () => {
  const auth = definition.requester.auth;
  assert.deepEqual([auth.type, auth.tokenUrl, auth.sendAs], ['client_credentials', '{{ vars.base }}/v1/oauth2/token', 'basic']);
  assert.equal(definition.spec.properties.client_secret.secret, true);
  assert.match(definition.vars.base, /api-m\.sandbox\.paypal\.com/);
  assert.match(definition.vars.base, /api-m\.paypal\.com/);
});

test('transactions are read in windows of at most 31 days, never more than three years back', () => {
  const s = definition.streams.find((x) => x.name === 'transactions');
  assert.equal(definition.spec.properties.window_days.maximum, 31);
  assert.equal(s.slices.type, 'time_windows');
  assert.match(s.incremental.floor, /vars\.earliest/);
  assert.match(definition.vars.earliest, /minus_days\(1090\)/);
});

test('the connector registers with the core and lists its streams', async () => {
  const coreApi = fakeApi();
  const inlet = core.activate(coreApi);
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', inlet);
  connector.activate(api);
  const catalog = await coreApi.invoke('inlet:discover', 'source-paypal', config);
  assert.deepEqual(catalog.streams.map((s) => s.name), ['transactions', 'balances', 'disputes', 'invoices', 'products', 'plans', 'subscriptions']);
  assert.deepEqual(catalog.streams.filter((s) => s.sourceDefinedCursor).map((s) => s.name), ['transactions', 'disputes']);
  api.dispose();
  coreApi.dispose();
});

test('without core 0.2.0 the connector says what to install', () => {
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', { apiVersion: 1, registerSource() {} });
  assert.throws(() => connector.activate(api), /0\.2\.0 or later/);
});
