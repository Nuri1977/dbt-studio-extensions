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
const { createWooCommerceApi } = require('./recorded/woocommerceApi');

const source = () => loadConfigSource(path.join(__dirname, '..', 'connector.json'));
const config = { store_url: 'https://shop.example.com', consumer_key: 'k', consumer_secret: 's' };

test('the connector config has no problems', () => {
  assert.deepEqual(validateDefinition(definition, { hooks }), []);
});

test('the store address is cleaned up, and only https is taken', async () => {
  const store = (v) => expr.render(definition.vars.store, { config: { store_url: v } });
  assert.equal(store(' https://shop.example.com/ '), 'https://shop.example.com');
  assert.equal(store('https://example.com/shop/wp-json/wc/v3/'), 'https://example.com/shop');
  assert.equal(store('http://shop.example.com'), null);
  const status = await source().check({ ...config, store_url: 'http://shop.example.com' });
  assert.equal(status.connectionStatus.status, 'FAILED');
  assert.match(status.connectionStatus.message, /https only/);
});

test('rows: times from the _gmt fields as UTC, money as numbers, line items carry their order', async () => {
  const streams = await source().streams(config);
  const orders = streams.find((s) => s.name === 'orders');
  const row = orders.toRow({ id: 727, total: '29.35', date_created: '2017-03-22T16:28:02', date_created_gmt: '2017-03-22T19:28:02', date_paid_gmt: null, billing: { country: 'US', email: 'a@example.com' }, coupon_lines: [{ code: 'save5' }], line_items: [{}, {}] }, {});
  assert.deepEqual([row.total, row.date_created, row.date_paid, row.billing_country, row.coupon_codes, row.line_item_count], [29.35, '2017-03-22T19:28:02.000Z', null, 'US', ['save5'], 2]);
  const items = streams.find((s) => s.name === 'order_line_items');
  const item = items.toRow({ id: 315, product_id: 93, quantity: 2, price: 3, total: '6.00' }, { parent: { id: 727, status: 'processing', date_modified_gmt: '2017-03-22T19:28:08' } });
  assert.deepEqual([item.order_id, item.order_status, item.total, item.order_date_modified], [727, 'processing', 6, '2017-03-22T19:28:08.000Z']);
  assert.deepEqual(items.cursorField, ['order_date_modified']);
  const variations = streams.find((s) => s.name === 'product_variations');
  assert.equal(variations.toRow({ id: 1, price: '' }, { slice: { parent: { id: 99 } } }).product_id, 99);
});

test('sign-in: HTTP Basic by default; the query fallback sends key and secret', async () => {
  assert.equal(definition.requester.auth.cases.header.type, 'basic');
  assert.deepEqual(hooks.keyInQuery({ config: { consumer_key: ' k ', consumer_secret: 's' } }), { query: { consumer_key: 'k', consumer_secret: 's' } });
  assert.equal(definition.spec.properties.consumer_key.secret, true);
  assert.equal(definition.spec.properties.consumer_secret.secret, true);
  const api = createWooCommerceApi();
  const server = await startApi(api.handler);
  redirect({ 'https://shop.example.com': server });
  try {
    const ok = await source().check({ ...config, consumer_key: api.key, consumer_secret: api.secret, auth_method: 'query' });
    assert.equal(ok.connectionStatus.status, 'SUCCEEDED', ok.connectionStatus.message);
    assert.equal(server.requests[0].headers.authorization, undefined);
    assert.equal(server.requests[0].query.get('consumer_key'), api.key);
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
  assert.ok(inlet.listConnectors().some((c) => c.type === 'source-woocommerce'));
  const catalog = await coreApi.invoke('inlet:discover', 'source-woocommerce', config);
  assert.deepEqual(catalog.streams.map((s) => s.name), definition.streams.map((s) => s.name));
  assert.deepEqual(catalog.streams.filter((s) => s.sourceDefinedCursor).map((s) => s.name), ['orders', 'order_line_items', 'products', 'product_variations', 'coupons', 'refunds']);
  api.dispose();
  coreApi.dispose();
});

test('without core 0.2.0 the connector says what to install', () => {
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', { apiVersion: 1, registerSource() {} });
  assert.throws(() => connector.activate(api), /0\.2\.0 or later/);
});
