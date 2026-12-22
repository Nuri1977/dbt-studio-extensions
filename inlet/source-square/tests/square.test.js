'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { fakeApi } = require('../../core/tests/support/studio');
const core = require('../../core/main');
const { validateDefinition, loadConfigSource } = require('../../core/lib/declarative');
const connector = require('../main');
const definition = require('../connector.json');

const config = { access_token: 't', environment: 'production', api_version: '2026-11-18' };

test('the connector config has no problems', () => {
  assert.deepEqual(validateDefinition(definition), []);
});

test('rows: a payment takes its money and card from the nested objects', async () => {
  const source = loadConfigSource(path.join(__dirname, '..', 'connector.json'));
  const payments = (await source.streams(config)).find((s) => s.name === 'payments');
  const row = payments.toRow({ id: 'P1', amount_money: { amount: 1250, currency: 'USD' }, total_money: { amount: 1350, currency: 'USD' }, card_details: { status: 'CAPTURED', card: { card_brand: 'VISA', last_4: '1111' }, entry_method: 'EMV' }, updated_at: '2025-01-01T10:00:00.123Z' }, {});
  assert.deepEqual([row.id, row.currency, row.amount, row.total_amount, row.card_brand, row.card_last_4, row.updated_at], ['P1', 'USD', 1250, 1350, 'VISA', '1111', '2025-01-01T10:00:00.123Z']);
});

test('rows: a catalog object takes its name and data from its type', async () => {
  const source = loadConfigSource(path.join(__dirname, '..', 'connector.json'));
  const catalog = (await source.streams(config)).find((s) => s.name === 'catalog_objects');
  const row = catalog.toRow({ id: 'V1', type: 'ITEM_VARIATION', item_variation_data: { name: 'Large', item_id: 'I1' }, is_deleted: false }, {});
  assert.deepEqual([row.type, row.name, row.data], ['ITEM_VARIATION', 'Large', { name: 'Large', item_id: 'I1' }]);
});

test('sign-in: a bearer access token and the Square-Version header, on the production or sandbox host', () => {
  assert.equal(definition.requester.auth.type, 'bearer');
  assert.match(definition.requester.headers['Square-Version'], /2026-11-18/);
  assert.equal(definition.spec.properties.access_token.secret, true);
  assert.match(definition.vars.host, /connect\.squareupsandbox\.com/);
  assert.match(definition.vars.host, /connect\.squareup\.com/);
});

test('orders are sorted by the field they are filtered on', () => {
  const orders = definition.streams.find((s) => s.name === 'orders');
  assert.ok(orders.request.json.query.filter.date_time_filter.updated_at);
  assert.equal(orders.request.json.query.sort.sort_field, 'UPDATED_AT');
});

test('the connector registers with the core and lists its streams', async () => {
  const coreApi = fakeApi();
  const inlet = core.activate(coreApi);
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', inlet);
  connector.activate(api);
  const catalog = await coreApi.invoke('inlet:discover', 'source-square', config);
  assert.deepEqual(catalog.streams.filter((s) => s.sourceDefinedCursor).map((s) => s.name), ['payments', 'refunds', 'orders', 'customers', 'catalog_objects', 'inventory_counts']);
  api.dispose();
  coreApi.dispose();
});

test('without core 0.2.0 the connector says what to install', () => {
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', { apiVersion: 1, registerSource() {} });
  assert.throws(() => connector.activate(api), /0\.2\.0 or later/);
});
