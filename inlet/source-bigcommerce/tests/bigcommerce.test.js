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
const { createBigCommerceApi } = require('./recorded/bigcommerceApi');

const source = () => loadConfigSource(path.join(__dirname, '..', 'connector.json'));
const config = { store_hash: 'abc123', access_token: 'tok', start_date: '2025-01-01', lookback_minutes: 5 };
const STREAMS = ['products', 'variants', 'categories', 'brands', 'customers', 'subscribers', 'orders', 'order_products', 'coupons'];

// The connector's vars for a config, worked out in order as the engine does.
const varsOf = (cfg) => {
  const scope = { config: cfg, vars: {} };
  for (const [name, template] of Object.entries(definition.vars)) scope.vars[name] = expr.render(template, scope);
  return scope.vars;
};

const withApi = async (fn) => {
  const api = createBigCommerceApi();
  const server = await startApi(api.handler);
  redirect({ 'https://api.bigcommerce.com': server });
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

test('the store hash is read from the hash, the API path or the store address', () => {
  for (const typed of ['abc123', ' ABC123 ', 'https://api.bigcommerce.com/stores/abc123/v3/', 'https://api.bigcommerce.com/stores/abc123/v2', 'api.bigcommerce.com/stores/abc123', 'store-abc123.mybigcommerce.com', 'https://store-abc123.mybigcommerce.com/']) {
    assert.equal(varsOf({ store_hash: typed }).store, 'abc123', typed);
  }
  for (const wrong of ['shop.example.com', 'abc 123', 'https://api.bigcommerce.com/stores/', '']) assert.equal(varsOf({ store_hash: wrong }).store, null, wrong);
});

test('sign-in: the access token in X-Auth-Token, kept as a secret', () => {
  assert.deepEqual(definition.requester.auth, { type: 'header', name: 'X-Auth-Token', value: '{{ config.access_token | trim }}' });
  assert.equal(definition.spec.properties.access_token.secret, true);
  assert.equal(definition.requester.base, 'https://api.bigcommerce.com/stores/{{ vars.store }}');
});

test('change filters: an ISO time to the second, in UTC, or nothing on a full read', async () => {
  const streams = await source().streams(config);
  const q = (name) => streams.find((s) => s.name === name).def.request.query;
  for (const [name, key] of [['products', 'date_modified:min'], ['customers', 'date_modified:min'], ['subscribers', 'date_modified:min'], ['orders', 'min_date_modified']]) {
    assert.equal(expr.render(q(name)[key], { start: '2025-01-01' }), '2025-01-01T00:00:00Z', name);
    assert.equal(expr.render(q(name)[key], { start: '2025-03-04T05:06:07.890Z' }), '2025-03-04T05:06:07Z', name);
    assert.equal(expr.render(q(name)[key], { start: null }), null, name);
  }
  assert.equal(q('products').sort, 'date_modified');
  assert.equal(q('products').direction, 'asc');
  assert.equal(q('customers').sort, 'date_modified:asc');
  assert.equal(q('orders').sort, 'date_modified:asc');
  assert.equal(q('variants')['date_modified:min'], undefined, 'variants have no change filter');
  const inc = Object.fromEntries(streams.filter((s) => s.def.incremental).map((s) => [s.name, s.def.incremental.cursor]));
  assert.deepEqual(inc, { products: 'date_modified', customers: 'date_modified', subscribers: 'date_modified', orders: 'date_modified', order_products: 'order_date_modified' });
});

test('v3 pages stop at total_pages; v2 lists take a bare array and an empty 204 answer as no records', async () => {
  const streams = await source().streams(config);
  const products = streams.find((s) => s.name === 'products');
  const stop = expr.compile(products.def.paginate.stop);
  assert.equal(stop({ response: { meta: { pagination: { total_pages: 3 } } }, page: { number: 3 } }), true);
  assert.equal(stop({ response: { meta: { pagination: { total_pages: 3 } } }, page: { number: 2 } }), false);
  const orders = streams.find((s) => s.name === 'orders');
  assert.deepEqual(selectRecords('', orders.def.records, {}, {}, {}), []);
  assert.equal(selectRecords([{ id: 1 }, { id: 2 }], orders.def.records, {}, {}, {}).length, 2);
  assert.equal(orders.def.paginate.type, 'page_number');
  assert.equal(orders.def.request.query.limit, 250);
});

test('rows: v2 times in RFC 2822 become timestamps, amounts in text become numbers', async () => {
  const orders = (await source().streams(config)).find((s) => s.name === 'orders');
  const row = orders.toRow({ id: 7, customer_id: 0, date_created: 'Wed, 01 Jan 2025 10:00:00 +0000', date_modified: 'Thu, 02 Jan 2025 11:30:00 +0000', date_shipped: '', total_inc_tax: '336.3200', currency_exchange_rate: '1.0000000000', billing_address: { email: 'a@example.com', city: 'Skopje' }, extra: 1 }, {});
  assert.equal(row.date_created, '2025-01-01T10:00:00.000Z');
  assert.equal(row.date_modified, '2025-01-02T11:30:00.000Z');
  assert.equal(row.date_shipped, null);
  assert.equal(row.total_inc_tax, 336.32);
  assert.equal(row.currency_exchange_rate, 1);
  assert.equal(row.billing_email, 'a@example.com');
  assert.deepEqual(row.billing_address, { email: 'a@example.com', city: 'Skopje' });
  assert.equal('extra' in row, false);
  const products = (await source().streams(config)).find((s) => s.name === 'products');
  const p = products.toRow({ id: 1, name: 'Tee', price: 20, date_modified: '2018-08-15T14:49:05+00:00', custom_url: { url: '/tee/' }, categories: [3, 4] }, {});
  assert.deepEqual([p.date_modified, p.custom_url, p.categories], ['2018-08-15T14:49:05.000Z', '/tee/', [3, 4]]);
});

test('order products: read for orders changed since the cursor, with the order time as cursor', async () => {
  const lines = (await source().streams(config)).find((s) => s.name === 'order_products');
  assert.deepEqual(lines.def.slices.stream, 'orders');
  const where = expr.compile(lines.def.slices.where);
  assert.equal(where({ start: '2025-02-01T00:00:00.000Z', record: { date_modified: '2025-01-31T23:59:59.000Z' } }), false);
  assert.equal(where({ start: '2025-02-01T00:00:00.000Z', record: { date_modified: '2025-02-01T00:00:00.000Z' } }), true);
  assert.equal(where({ start: null, record: { date_modified: '2020-01-01T00:00:00.000Z' } }), true);
  const row = lines.toRow({ id: 50020, order_id: 5002, price_inc_tax: '49.5000', quantity: 2 }, { slice: { parent: { id: 5002, date_modified: '2025-01-05T00:11:00.000Z' } } });
  assert.deepEqual([row.order_date_modified, row.price_inc_tax, row.quantity], ['2025-01-05T00:11:00.000Z', 49.5, 2]);
});

test('Test source: a refused token, a missing scope and a wrong store say what to do', async () => {
  await withApi(async (api, server) => {
    const ok = await source().check({ ...config, store_hash: api.store, access_token: api.token });
    assert.equal(ok.connectionStatus.status, 'SUCCEEDED', ok.connectionStatus.message);
    assert.match(ok.connectionStatus.message, /620 products/);
    assert.equal(server.requests[0].path, `/stores/${api.store}/v3/catalog/products`);
    assert.equal(server.requests[0].query.get('limit'), '1');
    const bad = await source().check({ ...config, store_hash: api.store, access_token: 'nope' });
    assert.equal(bad.connectionStatus.status, 'FAILED');
    assert.match(bad.connectionStatus.message, /refused the access token for the store rec0store: Unauthorized/);
    const wrong = await source().check({ ...config, store_hash: 'zzz999', access_token: api.token });
    assert.match(wrong.connectionStatus.message, /There is no BigCommerce store zzz999/);
    const invalid = await source().check({ ...config, store_hash: 'not a store' });
    assert.match(invalid.connectionStatus.message, /part after \/stores\//);
  });
  const api = { handler: () => ({ status: 403, json: { status: 403, title: 'You don\'t have a required scope to access the endpoint', type: '/api-docs/getting-started/api-status-codes' } }) };
  const server = await startApi(api.handler);
  redirect({ 'https://api.bigcommerce.com': server });
  try {
    const status = await source().check(config);
    assert.match(status.connectionStatus.message, /may not read products of abc123: You don't have a required scope.*read-only Products, Customers, Orders and Marketing/);
  } finally {
    await server.close();
    delete process.env.INLET_HTTP_REDIRECT;
  }
});

test('v2 errors come as a list of { status, message }', async () => {
  const server = await startApi(() => ({ status: 400, json: [{ status: 400, message: 'The field \'sort\' is invalid.' }] }));
  redirect({ 'https://api.bigcommerce.com': server });
  try {
    const status = await source().check(config);
    assert.equal(status.connectionStatus.status, 'FAILED');
    assert.match(status.connectionStatus.message, /The field 'sort' is invalid\./);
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
  assert.ok(inlet.listConnectors().some((c) => c.type === 'source-bigcommerce'));
  const catalog = await coreApi.invoke('inlet:discover', 'source-bigcommerce', config);
  assert.deepEqual(catalog.streams.map((s) => s.name), STREAMS);
  assert.deepEqual(catalog.streams.filter((s) => s.sourceDefinedCursor).map((s) => s.name), ['products', 'customers', 'subscribers', 'orders', 'order_products']);
  assert.deepEqual(catalog.streams.find((s) => s.name === 'categories').sourceDefinedPrimaryKey, [['category_id']]);
  api.dispose();
  coreApi.dispose();
});

test('without core 0.2.0 the connector says what to install', () => {
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', { apiVersion: 1, registerSource() {} });
  assert.throws(() => connector.activate(api), /0\.2\.0 or later/);
});
