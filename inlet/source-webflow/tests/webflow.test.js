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
const { createWebflowApi, ORIGIN } = require('./recorded/webflowApi');

const source = () => loadConfigSource(path.join(__dirname, '..', 'connector.json'));
const config = { api_token: 't', site_ids: '', start_date: '2025-01-01', include_ecommerce: false };
const STREAMS = ['sites', 'pages', 'components', 'collections', 'collection_fields', 'collection_items', 'assets', 'forms', 'form_submissions', 'webhooks'];
const ECOMMERCE = ['products', 'product_skus', 'orders'];

const varsOf = (cfg) => {
  const scope = { config: cfg, vars: {}, now: '2026-12-23T10:00:00.000Z' };
  for (const [name, template] of Object.entries(definition.vars)) scope.vars[name] = expr.render(template, scope);
  return scope.vars;
};

const withApi = async (fn) => {
  const api = createWebflowApi();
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

test('sign-in: the token as a bearer token, trimmed and kept secret; Data API v2', () => {
  assert.equal(definition.requester.base, 'https://api.webflow.com/v2');
  assert.deepEqual(definition.requester.auth, { type: 'bearer', token: '{{ vars.token }}' });
  assert.equal(varsOf({ api_token: '  abc \n' }).token, 'abc');
  assert.equal(definition.spec.properties.api_token.secret, true);
  assert.deepEqual(definition.spec.required, ['api_token']);
});

test('error text: Webflow puts it in message', () => {
  const [message] = definition.requester.error;
  assert.equal(expr.render(message, { response: { code: 'not_authorized', message: 'Request not authorized' } }), 'Request not authorized');
});

test('site IDs: a comma list, spaces allowed; empty for every site', () => {
  assert.deepEqual(varsOf({ site_ids: ' a1 ,b2,, ' }).site_ids, ['a1', 'b2']);
  assert.deepEqual(varsOf({}).site_ids, []);
  const where = definition.streams[0].records.where;
  assert.equal(expr.truthy(expr.render(where, { vars: { site_ids: [] }, record: { id: 'x' } })), true);
  assert.equal(expr.truthy(expr.render(where, { vars: { site_ids: ['a1'] }, record: { id: 'x' } })), false);
  assert.equal(expr.truthy(expr.render(where, { vars: { site_ids: ['a1'] }, record: { id: 'a1' } })), true);
});

test('streams: ecommerce only when chosen; every site stream reads the chosen sites', async () => {
  assert.deepEqual((await source().streams(config)).map((s) => s.name), STREAMS);
  const streams = await source().streams({ ...config, include_ecommerce: true });
  assert.deepEqual(streams.map((s) => s.name), [...STREAMS, ...ECOMMERCE]);
  for (const s of streams.filter((x) => !['sites', 'collection_fields', 'collection_items'].includes(x.name))) {
    assert.deepEqual(s.def.slices, { type: 'parent', stream: 'sites' }, s.name);
  }
  for (const name of ['collection_fields', 'collection_items']) assert.deepEqual(streams.find((s) => s.name === name).def.slices, { type: 'parent', stream: 'collections' });
});

test('paging: offset and limit 100 on every list Webflow pages', async () => {
  const by = Object.fromEntries((await source().streams({ ...config, include_ecommerce: true })).map((s) => [s.name, s.def]));
  for (const name of ['pages', 'components', 'assets', 'forms', 'webhooks', 'products', 'product_skus', 'orders']) {
    assert.deepEqual(by[name].paginate, { type: 'offset', size: 100 }, name);
    assert.deepEqual(by[name].request.query, { offset: '{{ page.offset }}', limit: 100 }, name);
  }
  // CMS items and form submissions keep only rows from where the read
  // starts, so paging goes by the size of Webflow's page, not by the rows kept.
  for (const [name, key] of [['collection_items', 'items'], ['form_submissions', 'formSubmissions']]) {
    const pg = by[name].paginate;
    assert.equal(pg.stopOnEmpty, false, name);
    assert.deepEqual(by[name].request.query, { offset: '{{ page.token ?? 0 }}', limit: 100 }, name);
    const full = { [key]: new Array(100).fill({}) };
    assert.equal(expr.render(pg.token, { response: full, page: { token: null } }), 100);
    assert.equal(expr.render(pg.token, { response: full, page: { token: 200 } }), 300);
    assert.equal(expr.render(pg.token, { response: { [key]: [{}] }, page: { token: 200 } }), null, 'a short page is the last');
  }
  for (const name of ['sites', 'collections', 'collection_fields']) assert.equal(by[name].paginate, undefined, name);
});

test('incremental: CMS items on lastUpdated and form submissions on dateSubmitted, kept from where the read starts', async () => {
  const streams = await source().streams(config);
  assert.deepEqual(streams.filter((s) => s.def.incremental).map((s) => s.name), ['collection_items', 'form_submissions']);
  const items = streams.find((s) => s.name === 'collection_items').def;
  assert.equal(items.incremental.cursor, 'last_updated');
  const keep = (where, field, value, start) => expr.truthy(expr.render(where, { start, record: { [field]: value } }));
  assert.equal(keep(items.records.where, 'lastUpdated', '2024-12-31T23:59:59.000Z', '2025-01-01'), false, 'older than the start date');
  assert.equal(keep(items.records.where, 'lastUpdated', '2025-01-01T00:00:00.000Z', '2025-01-01'), true);
  assert.equal(keep(items.records.where, 'lastUpdated', '2020-01-01T00:00:00.000Z', null), true, 'no start date: all history');
  assert.equal(keep(items.records.where, 'lastUpdated', '2026-05-01T10:00:00.000Z', '2026-05-01T10:00:00.000Z'), true, 'the record at the saved cursor is read again');
  const subs = streams.find((s) => s.name === 'form_submissions').def;
  assert.equal(subs.incremental.cursor, 'date_submitted');
  assert.equal(keep(subs.records.where, 'dateSubmitted', '2024-06-01T00:00:00.000Z', '2025-01-01'), false);
  assert.equal(keep(subs.records.where, 'dateSubmitted', '2025-06-01T00:00:00.000Z', '2025-01-01'), true);
});

test('rows: field data, parents, products and their SKUs, orders', async () => {
  const by = Object.fromEntries((await source().streams({ ...config, include_ecommerce: true })).map((s) => [s.name, s]));
  const i = by.collection_items.toRow({ id: 'i1', cmsLocaleId: 'l1', isDraft: true, fieldData: { name: 'Hello', slug: 'hello', color: '#fff' }, lastUpdated: '2025-01-01T00:00:00Z' }, { slice: { parent: { id: 'c1', site_id: 's1' } } });
  assert.deepEqual([i.id, i.collection_id, i.site_id, i.name, i.slug, i.is_draft, i.field_data.color, i.last_updated], ['i1', 'c1', 's1', 'Hello', 'hello', true, '#fff', '2025-01-01T00:00:00.000Z']);
  const f = by.collection_fields.toRow({ id: 'f1', slug: 'name', isRequired: true, type: 'PlainText' }, { slice: { parent: { id: 'c1', site_id: 's1' } } });
  assert.deepEqual([f.collection_id, f.site_id, f.is_required, f.type], ['c1', 's1', true, 'PlainText']);
  assert.deepEqual(by.collection_fields.def.primaryKey, ['collection_id', 'id']);
  const p = by.products.toRow({ product: { id: 'p1', isDraft: false, fieldData: { name: 'Shirt', 'default-sku': 'k1', 'ec-product-type': 'x' } }, skus: [{}, {}] }, { slice: { parent: { id: 's1' } } });
  assert.deepEqual([p.id, p.site_id, p.name, p.default_sku_id, p.product_type, p.sku_count], ['p1', 's1', 'Shirt', 'k1', 'x', 2]);
  const k = by.product_skus.toRow({ id: 'k1', fieldData: { sku: 'SKU-1', price: { value: 1500, unit: 'USD' }, 'compare-at-price': { value: 2000 }, 'sku-values': { size: 'm' } } }, { parent: { product: { id: 'p1' } }, slice: { parent: { id: 's1' } } });
  assert.deepEqual([k.product_id, k.sku, k.price_value, k.price_unit, k.compare_at_price_value, k.sku_values], ['p1', 'SKU-1', 1500, 'USD', 2000, { size: 'm' }]);
  assert.deepEqual(by.product_skus.def.records, { path: 'items', each: 'skus' });
  const o = by.orders.toRow({ orderId: '00042', status: 'fulfilled', customerPaid: { unit: 'USD', value: 2500 }, customerInfo: { email: 'a@example.com' } }, { slice: { parent: { id: 's1' } } });
  assert.deepEqual([o.order_id, o.customer_paid_value, o.customer_paid_unit, o.customer_email], ['00042', 2500, 'USD', 'a@example.com']);
  assert.equal(by.orders.def.primaryKey, 'order_id');
});

test('Test source: the sites the token sees, a refused token and no token', async () => {
  await withApi(async (api, server) => {
    const ok = await source().check({ api_token: api.token });
    assert.equal(ok.connectionStatus.status, 'SUCCEEDED', ok.connectionStatus.message);
    assert.equal(ok.connectionStatus.message, 'Webflow answered: 3 site(s) the token can see (Acme Marketing, Acme Docs, Old Landing Page).');
    assert.equal(server.requests[0].path, '/v2/sites');
    assert.equal(server.requests[0].headers.authorization, `Bearer ${api.token}`);
    const refused = await source().check({ api_token: 'nope' });
    assert.equal(refused.connectionStatus.status, 'FAILED');
    assert.match(refused.connectionStatus.message, /Webflow refused the token \(Request not authorized\)/);
    const none = await source().check({ api_token: '  ' });
    assert.match(none.connectionStatus.message, /Paste a Webflow API token/);
  });
});

test('the recorded API answers like Webflow: bearer token, limit at most 100, one 429', () => {
  const api = createWebflowApi();
  const req = (p, q = {}, token = api.token) => ({ method: 'GET', path: p, query: new URLSearchParams(q), headers: { authorization: `Bearer ${token}` } });
  assert.equal(api.handler(req('/v2/sites', {}, 'x')).status, 401);
  const [s1] = api.sites;
  assert.equal(api.handler(req(`/v2/sites/${s1.id}/pages`, { limit: '500' })).status, 400);
  const first = api.handler(req(`/v2/sites/${s1.id}/pages`, { offset: '0', limit: '100' })).json;
  assert.deepEqual([first.pages.length, first.pagination.total], [100, 130]);
  assert.equal(api.handler(req(`/v2/sites/${s1.id}/pages`, { offset: '100', limit: '100' })).status, 429);
  assert.equal(api.handler(req(`/v2/sites/${s1.id}/pages`, { offset: '100', limit: '100' })).json.pages.length, 30);
  const cols = api.handler(req(`/v2/sites/${s1.id}/collections`)).json.collections;
  assert.equal(cols.length, 3);
  assert.equal(cols[0].fields, undefined, 'the list has no fields');
  assert.equal(api.handler(req(`/v2/collections/${cols[0].id}`)).json.fields.length, 8);
});

test('the connector registers with the core and lists its streams', async () => {
  const coreApi = fakeApi();
  const inlet = core.activate(coreApi);
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', inlet);
  connector.activate(api);
  assert.ok(inlet.listConnectors().some((c) => c.type === 'source-webflow'));
  const catalog = await coreApi.invoke('inlet:discover', 'source-webflow', { ...config, include_ecommerce: true });
  assert.deepEqual(catalog.streams.map((s) => s.name), [...STREAMS, ...ECOMMERCE]);
  assert.deepEqual(catalog.streams.filter((s) => s.sourceDefinedCursor).map((s) => s.name), ['collection_items', 'form_submissions']);
  api.dispose();
  coreApi.dispose();
});

test('without core 0.2.0 the connector says what to install', () => {
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', { apiVersion: 1, registerSource() {} });
  assert.throws(() => connector.activate(api), /0\.2\.0 or later/);
});
