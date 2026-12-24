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
const { createMagentoApi, ORIGIN } = require('./recorded/magentoApi');

const source = () => loadConfigSource(path.join(__dirname, '..', 'connector.json'), { hooks });
const config = { store_url: 'https://shop.example.com', access_token: 't', store_code: 'default', start_date: '2025-01-01', page_size: 100, include_inventory_sources: true };
const STREAMS = ['orders', 'invoices', 'credit_memos', 'shipments', 'customers', 'products', 'categories', 'customer_groups', 'websites', 'store_views', 'cms_pages', 'cms_blocks', 'inventory_sources', 'sales_rules', 'coupons'];
const INCREMENTAL = ['orders', 'invoices', 'credit_memos', 'shipments', 'customers', 'products'];
const render = (template, scope) => expr.render(template, scope, hooks);

// The connector's vars for a config, worked out in order as the engine does.
const varsOf = (cfg) => {
  const scope = { config: cfg, vars: {}, now: '2026-12-23T10:00:00.000Z' };
  for (const [name, template] of Object.entries(definition.vars)) scope.vars[name] = render(template, scope);
  return scope.vars;
};

const withApi = async (fn) => {
  const api = createMagentoApi();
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

test('the store address: a host, a link with a REST path, a folder; the REST base with the store code', () => {
  assert.equal(hooks.storeBase('shop.example.com'), 'https://shop.example.com');
  assert.equal(hooks.storeBase(' https://shop.example.com/rest/default/V1/orders?x=1 '), 'https://shop.example.com');
  assert.equal(hooks.storeBase('https://example.com/shop/rest/V1'), 'https://example.com/shop');
  assert.equal(hooks.storeBase('https://example.com/index.php/'), 'https://example.com/index.php');
  assert.equal(hooks.storeBase('http://localhost:8080/'), 'http://localhost:8080');
  assert.equal(hooks.storeBase('Shop.Example.com:8443/'), 'https://shop.example.com:8443');
  for (const bad of ['', '   ', 'magento', null, 'https://']) assert.equal(hooks.storeBase(bad), '', String(bad));
  assert.equal(definition.requester.base, '{{ vars.store_base }}/rest/{{ vars.store_code }}/V1');
  assert.deepEqual(varsOf({ store_url: 'shop.example.com/' }), { store_base: 'https://shop.example.com', store_code: 'default', token: '', page_size: 100 });
  assert.equal(varsOf({ store_url: 'x.example.com', store_code: ' french ' }).store_code, 'french');
  assert.equal(varsOf({ page_size: 250 }).page_size, 250);
});

test('sign-in: the integration token as Bearer, trimmed and secret', () => {
  assert.deepEqual(definition.requester.auth, { type: 'bearer', token: '{{ vars.token }}' });
  assert.equal(varsOf({ access_token: ' tok\n' }).token, 'tok');
  assert.equal(definition.spec.properties.access_token.secret, true);
  assert.deepEqual(definition.spec.required, ['store_url', 'access_token']);
  assert.match(definition.spec.properties.access_token.description, /Allow OAuth Access Tokens to be used as standalone Bearer tokens/);
  assert.equal(definition.spec.properties.page_size.maximum, 300);
});

test('error text: Magento messages with their parameters filled in', () => {
  assert.equal(render(definition.requester.error, { response: { message: "The consumer isn't authorized to access %resources.", parameters: { resources: 'Magento_Sales::sales' } } }), "The consumer isn't authorized to access Magento_Sales::sales.");
  assert.equal(render(definition.requester.error, { response: { message: 'The "%1" value is invalid for %2.', parameters: ['abc', 'pageSize'] } }), 'The "abc" value is invalid for pageSize.');
  assert.equal(hooks.mageError({ message: 'Request does not match any route.', trace: null }), 'Request does not match any route.');
  assert.equal(hooks.mageError({ message: 'Validation failed.', errors: [{ message: '"%fieldName" is required.', parameters: { fieldName: 'email' } }] }), 'Validation failed.; "email" is required.');
  assert.equal(hooks.mageError({ message: 'Keep %unknown', parameters: {} }), 'Keep %unknown');
  assert.equal(hooks.mageError({ error: 'other' }), null);
  assert.equal(hooks.mageError('text'), null);
});

test('times: Magento writes UTC without a zone; filters send its own format', () => {
  assert.equal(hooks.utc('2025-01-01 10:00:00'), '2025-01-01T10:00:00Z');
  assert.equal(hooks.utc('2025-01-01T10:00:00.123456'), '2025-01-01T10:00:00.123Z');
  assert.equal(hooks.utc('2025-01-01T10:00:00+02:00'), '2025-01-01T10:00:00+02:00');
  assert.equal(hooks.utc('0000-00-00 00:00:00'), null);
  assert.equal(hooks.utc(''), null);
  assert.equal(hooks.utc(undefined), null);
  assert.equal(hooks.mageTime('2025-01-01'), '2025-01-01 00:00:00');
  assert.equal(hooks.mageTime('2025-12-03T12:10:37.000Z'), '2025-12-03 12:10:37');
  assert.equal(hooks.mageTime('2025-12-03T14:10:37+02:00'), '2025-12-03 12:10:37');
  assert.equal(hooks.mageTime('2025-12-03 12:10:37'), '2025-12-03 12:10:37');
  assert.equal(hooks.mageTime(1735689600), '2025-01-01 00:00:00');
  assert.equal(hooks.mageTime(null), null);
  assert.equal(hooks.mageTime('soon'), null);
});

test('streams: inventory sources only when chosen; six incremental streams on updated_at, oldest first', async () => {
  const streams = await source().streams(config);
  assert.deepEqual(streams.map((s) => s.name), STREAMS);
  assert.deepEqual((await source().streams({ ...config, include_inventory_sources: false })).map((s) => s.name), STREAMS.filter((n) => n !== 'inventory_sources'));
  assert.deepEqual((await source().streams({ store_url: 'shop.example.com', access_token: 't' })).map((s) => s.name), STREAMS, 'on by default');
  assert.deepEqual(streams.filter((s) => s.def.incremental).map((s) => s.name), INCREMENTAL);
  for (const s of streams.filter((x) => x.def.incremental)) {
    assert.deepEqual(s.def.incremental, { cursor: 'updated_at', start: '{{ config.start_date }}', sorted: true }, s.name);
    assert.equal(s.def.request.query['searchCriteria[sortOrders][0][field]'], 'updated_at');
    assert.equal(s.def.request.query['searchCriteria[sortOrders][0][direction]'], 'ASC');
    assert.equal(s.def.request.query['searchCriteria[sortOrders][1][field]'], 'entity_id', 'a stable order for equal times');
  }
  const keys = Object.fromEntries(streams.map((s) => [s.name, s.def.primaryKey]));
  assert.deepEqual(keys, { orders: 'entity_id', invoices: 'entity_id', credit_memos: 'entity_id', shipments: 'entity_id', customers: 'id', products: 'id', categories: 'id', customer_groups: 'id', websites: 'id', store_views: 'id', cms_pages: 'id', cms_blocks: 'id', inventory_sources: 'source_code', sales_rules: 'rule_id', coupons: 'coupon_id' });
});

test('the updated_at filter: from the start or the saved cursor, left out when there is neither', async () => {
  const orders = (await source().streams(config)).find((s) => s.name === 'orders');
  const q = orders.def.request.query;
  const f = (k) => q[`searchCriteria[filter_groups][0][filters][0][${k}]`];
  assert.deepEqual([render(f('field'), { start: '2025-01-01' }), render(f('value'), { start: '2025-01-01' }), render(f('condition_type'), { start: '2025-01-01' })], ['updated_at', '2025-01-01 00:00:00', 'gteq']);
  assert.equal(render(f('value'), { start: '2025-12-03T12:10:37.000Z' }), '2025-12-03 12:10:37');
  assert.deepEqual([render(f('field'), { start: null }), render(f('value'), { start: null }), render(f('condition_type'), { start: null })], [null, null, null]);
  assert.equal(render(f('field'), { start: '' }), null);
});

test('paging: currentPage from 1, pageSize from the settings, stop by total_count (Magento repeats its last page)', async () => {
  const streams = await source().streams(config);
  for (const s of streams.filter((x) => !['websites', 'store_views'].includes(x.name))) {
    assert.equal(s.def.paginate.type, 'page_number', s.name);
    assert.equal(s.def.paginate.startAt, 1, s.name);
    assert.equal(s.def.records, 'items', s.name);
    assert.equal(render(s.def.request.query['searchCriteria[pageSize]'], { vars: { page_size: 100 } }), 100);
    assert.equal(render(s.def.request.query['searchCriteria[currentPage]'], { page: { number: 3 } }), 3);
    const stop = (number, total) => expr.truthy(render(s.def.paginate.stop, { page: { number }, vars: { page_size: 100 }, response: { total_count: total } }));
    assert.deepEqual([stop(1, 0), stop(1, 100), stop(2, 300), stop(3, 300), stop(1, 101), stop(5, 450)], [true, true, false, true, false, true], s.name);
  }
  for (const name of ['websites', 'store_views']) {
    const s = streams.find((x) => x.name === name);
    assert.equal(s.def.paginate, undefined, 'one plain list');
    assert.equal(s.def.records, '');
  }
});

test('rows: orders, products, customers, store views and categories', async () => {
  const by = Object.fromEntries((await source().streams(config)).map((s) => [s.name, s]));
  const o = by.orders.toRow({ entity_id: 7, increment_id: '000000007', customer_is_guest: 1, payment: { method: 'checkmo' }, extension_attributes: { shipping_assignments: [{ shipping: { address: { city: 'Ohrid' } } }] }, created_at: '2025-01-01 10:00:00', updated_at: '2025-01-02 11:30:00' }, {});
  assert.deepEqual([o.entity_id, o.customer_is_guest, o.payment_method, o.shipping_address, o.created_at, o.updated_at], [7, true, 'checkmo', { city: 'Ohrid' }, '2025-01-01T10:00:00.000Z', '2025-01-02T11:30:00.000Z']);
  const virtual = by.orders.toRow({ entity_id: 8, customer_is_guest: 0, extension_attributes: { shipping_assignments: [] } }, {});
  assert.deepEqual([virtual.customer_is_guest, virtual.shipping_address, virtual.payment_method, virtual.updated_at], [false, null, null, null]);
  const p = by.products.toRow({ id: 1, sku: 'MB-1', extension_attributes: { website_ids: [1], category_links: [{ category_id: '3' }, { category_id: '7' }], stock_item: { qty: 4, is_in_stock: true } }, updated_at: '2025-03-01 00:00:00' }, {});
  assert.deepEqual([p.category_ids, p.website_ids, p.qty, p.is_in_stock, p.updated_at], [['3', '7'], [1], 4, true, '2025-03-01T00:00:00.000Z']);
  assert.deepEqual(by.products.toRow({ id: 2 }, {}).category_ids, []);
  const c = by.customers.toRow({ id: 3, dob: '1980-05-01', created_at: '2024-06-01 08:00:00' }, {});
  assert.deepEqual([c.dob, c.created_at], ['1980-05-01', '2024-06-01T08:00:00.000Z']);
  assert.deepEqual([by.store_views.toRow({ id: 1, is_active: 0 }, {}).is_active, by.store_views.toRow({ id: 2, is_active: 1 }, {}).is_active], [false, true]);
  assert.equal(by.shipments.toRow({ entity_id: 1, email_sent: '1' }, {}).email_sent, true);
  const cat = by.categories.toRow({ id: 5, parent_id: 2, path: '1/2/5', level: 2, created_at: '2024-01-01 00:00:00' }, {});
  assert.deepEqual([cat.path, cat.created_at], ['1/2/5', '2024-01-01T00:00:00.000Z']);
  assert.equal(by.cms_pages.toRow({ id: 1, update_time: '2025-01-05 09:00:00' }, {}).update_time, '2025-01-05T09:00:00.000Z');
});

test('Test source: signed in, refused token, wrong address, bad settings', async () => {
  await withApi(async (api, server) => {
    const cfg = { ...config, store_url: 'shop.example.com/', access_token: api.token };
    const ok = await source().check(cfg);
    assert.equal(ok.connectionStatus.status, 'SUCCEEDED', ok.connectionStatus.message);
    assert.equal(ok.connectionStatus.message, 'Signed in to Magento at https://shop.example.com (store code default, 2 store views, base currency EUR).');
    assert.equal(server.requests[0].path, '/rest/default/V1/store/storeConfigs');
    assert.equal(server.requests[0].headers.authorization, `Bearer ${api.token}`);
    const refused = await source().check({ ...cfg, access_token: 'nope' });
    assert.equal(refused.connectionStatus.status, 'FAILED');
    assert.match(refused.connectionStatus.message, /refused the access token \(The consumer isn't authorized to access Magento_Backend::store\.\)\. .*Allow OAuth Access Tokens to be used as standalone Bearer tokens/);
    const folder = await source().check({ ...cfg, store_url: 'https://shop.example.com/magento' });
    assert.equal(folder.connectionStatus.status, 'FAILED');
    assert.match(folder.connectionStatus.message, /https:\/\/shop\.example\.com\/magento has no Magento REST API at \/rest\/default\/V1 \(Request does not match any route\.\); check the store address and the store code/);
    const french = await source().check({ ...cfg, store_code: 'french' });
    assert.equal(french.connectionStatus.status, 'SUCCEEDED');
    assert.match((await source().check({ ...cfg, store_url: '' })).connectionStatus.message, /Fill in the store address/);
    assert.match((await source().check({ ...cfg, store_code: 'Default Store' })).connectionStatus.message, /The store code is a store view's code/);
    assert.match((await source().check({ ...cfg, access_token: ' ' })).connectionStatus.message, /Paste an integration's Access Token/);
  });
});

test('the recorded API answers like Magento: the token, required searchCriteria, the last page again, page size at most 300', () => {
  const api = createMagentoApi();
  const req = (p, q = {}, token = api.token) => api.handler({ method: 'GET', path: `/rest/default/V1${p}`, query: new URLSearchParams(q), headers: { authorization: `Bearer ${token}` } });
  assert.equal(req('/orders', { 'searchCriteria[pageSize]': '10' }, 'x').status, 401);
  assert.equal(req('/orders').status, 400, 'searchCriteria is required');
  assert.equal(req('/inventory/sources').json.items.length, 3, 'optional for inventory sources');
  const past = req('/coupons/search', { 'searchCriteria[pageSize]': '100', 'searchCriteria[currentPage]': '9' });
  assert.equal(past.json.search_criteria.current_page, 3, 'a page past the end is the last page again');
  assert.equal(past.json.items[0].coupon_id, 201);
  assert.equal(past.json.total_count, 300);
  assert.equal(req('/products', { 'searchCriteria[pageSize]': '500' }).status, 400);
  const filtered = req('/orders', { 'searchCriteria[filter_groups][0][filters][0][field]': 'updated_at', 'searchCriteria[filter_groups][0][filters][0][value]': '2025-06-01 00:00:00', 'searchCriteria[filter_groups][0][filters][0][condition_type]': 'gteq', 'searchCriteria[sortOrders][0][field]': 'updated_at', 'searchCriteria[sortOrders][0][direction]': 'ASC', 'searchCriteria[pageSize]': '50' });
  assert.ok(filtered.json.items.every((o, i, all) => o.updated_at >= '2025-06-01 00:00:00' && (i === 0 || all[i - 1].updated_at <= o.updated_at)));
  assert.equal(filtered.json.items.length, 50);
  assert.ok(filtered.json.total_count > 50);
  assert.ok(Array.isArray(req('/store/websites').json));
  assert.equal(req('/orders', { 'searchCriteria[pageSize]': '1' }).status, 429, 'the seventh signed-in request is rate limited');
  assert.equal(req('/nothing').status, 404);
  assert.ok(Array.isArray(req('/store/storeViews').json));
});

test('the connector registers with the core and lists its streams', async () => {
  const coreApi = fakeApi();
  const inlet = core.activate(coreApi);
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', inlet);
  connector.activate(api);
  assert.ok(inlet.listConnectors().some((c) => c.type === 'source-magento'));
  const catalog = await coreApi.invoke('inlet:discover', 'source-magento', config);
  assert.deepEqual(catalog.streams.map((s) => s.name), STREAMS);
  assert.deepEqual(catalog.streams.filter((s) => s.sourceDefinedCursor).map((s) => s.name), INCREMENTAL);
  api.dispose();
  coreApi.dispose();
});

test('without core 0.2.0 the connector says what to install', () => {
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', { apiVersion: 1, registerSource() {} });
  assert.throws(() => connector.activate(api), /0\.2\.0 or later/);
});
