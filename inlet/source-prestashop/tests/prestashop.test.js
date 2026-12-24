'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { fakeApi } = require('../../core/tests/support/studio');
const { startApi, redirect } = require('../../core/tests/support/apiServer');
const core = require('../../core/main');
const { validateDefinition, loadConfigSource } = require('../../core/lib/declarative');
const expr = require('../../core/lib/expr');
const hooks = require('../hooks');
const connector = require('../main');
const definition = require('../connector.json');
const { createPrestashopApi, ORIGIN, ROOT, KEY } = require('./recorded/prestashopApi');

const source = () => loadConfigSource(path.join(__dirname, '..', 'connector.json'), { hooks });
const config = { shop_url: 'https://shop.example.com/boutique', api_key: KEY, time_zone: 'Europe/Paris', start_date: '2025-01-01' };
const STREAMS = ['orders', 'order_details', 'order_histories', 'order_states', 'customers', 'addresses', 'products', 'combinations', 'categories', 'carts', 'stock_availables', 'manufacturers', 'carriers', 'currencies'];
const INCREMENTAL = ['orders', 'order_histories', 'customers', 'addresses', 'products', 'categories', 'carts', 'manufacturers'];
const NOW = '2026-12-23T10:00:00.000Z';

// The connector's vars for a config, worked out in order as the engine does.
const varsOf = (cfg) => {
  const scope = { config: cfg, vars: {}, now: NOW };
  for (const [name, template] of Object.entries(definition.vars)) scope.vars[name] = expr.render(template, scope, hooks);
  return scope.vars;
};
const asserted = (cfg) => definition.assert.filter((a) => expr.truthy(expr.render(a.when, { config: cfg, vars: varsOf(cfg), now: NOW }, hooks))).map((a) => expr.render(a.message, { config: cfg, vars: varsOf(cfg), now: NOW }, hooks));

const withApi = async (fn) => {
  const api = createPrestashopApi();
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

test('the shop address: typed any way, in a folder too; /api is the webservice', () => {
  for (const [typed, want] of [
    ['https://shop.example.com', 'https://shop.example.com'],
    ['shop.example.com', 'https://shop.example.com'],
    [' https://shop.example.com/ ', 'https://shop.example.com'],
    ['https://shop.example.com/api/', 'https://shop.example.com'],
    ['https://example.com/boutique', 'https://example.com/boutique'],
    ['https://example.com/boutique/api', 'https://example.com/boutique'],
    ['http://shop.example.com', 'http://shop.example.com'],
  ]) assert.equal(varsOf({ shop_url: typed }).base, want, typed);
  assert.equal(varsOf({ shop_url: 'https://example.com/boutique/' }).host, 'example.com');
  assert.equal(definition.requester.base, '{{ vars.base }}/api');
  assert.deepEqual(asserted({ shop_url: '', api_key: KEY }), ['Type the shop\'s address, as customers open it (https://shop.example.com).']);
  assert.deepEqual(asserted({ shop_url: 'myshop', api_key: KEY }), ['Type the shop\'s address, as customers open it (https://shop.example.com).']);
  assert.deepEqual(asserted({ shop_url: 'HTTPS://Shop.Example.com', api_key: KEY }), []);
});

test('sign-in: the key as the Basic user name with no password, or ws_key; a 32-character key; a secret', () => {
  assert.equal(definition.requester.auth.type, 'switch');
  assert.deepEqual(definition.requester.auth.cases.basic, { type: 'basic', username: '{{ vars.key }}', password: '' });
  assert.deepEqual(definition.requester.auth.cases.query, { type: 'query', name: 'ws_key', value: '{{ vars.key }}' });
  assert.equal(expr.render(definition.requester.auth.on, { config: {} }), 'basic');
  assert.equal(expr.render(definition.requester.auth.on, { config: { key_in_query: false } }), 'basic');
  assert.equal(expr.render(definition.requester.auth.on, { config: { key_in_query: true } }), 'query');
  assert.equal(varsOf({ api_key: ` ${KEY}\n` }).key, KEY);
  assert.equal(definition.spec.properties.api_key.secret, true);
  assert.deepEqual(definition.spec.required, ['shop_url', 'api_key']);
  assert.deepEqual(asserted({ shop_url: 'shop.example.com' }), ['Paste a PrestaShop webservice key (Advanced Parameters → Webservice).', 'A PrestaShop webservice key is 32 letters and digits; copy it again from Advanced Parameters → Webservice.']);
  assert.deepEqual(asserted({ shop_url: 'shop.example.com', api_key: 'short' }), ['A PrestaShop webservice key is 32 letters and digits; copy it again from Advanced Parameters → Webservice.']);
});

test('the time zone: UTC when empty, a known name, or a settings problem', () => {
  assert.equal(varsOf({}).tz, 'UTC');
  assert.equal(varsOf({ time_zone: ' Europe/Paris ' }).tz, 'Europe/Paris');
  assert.deepEqual(asserted({ ...config, time_zone: 'Paris' }), ['The shop time zone "Paris" is not a time zone name; use one like Europe/Paris or UTC, as in International → Localization → Configuration.']);
  assert.deepEqual(asserted(config), []);
});

test('error text: PrestaShop\'s errors list ({ code, message }), else the answer\'s text', () => {
  const t = definition.requester.error;
  assert.equal(expr.render(t, { response: { errors: [{ code: 20, message: 'Authentification key is not active' }] } }), 'Authentification key is not active');
  assert.equal(expr.render(t, { response: { errors: [{ code: 32, message: 'a' }, { code: 33, message: 'b' }] } }), 'a; b');
  assert.equal(expr.render(t, { response: { text: '401 Unauthorized' } }), null);
  assert.equal(expr.render(t, { response: { orders: [] } }), null);
});

test('times: the shop\'s zone-less wall clock to UTC and back, daylight saving included; empty dates are null', () => {
  assert.equal(hooks.fromShopTime('2025-07-01 12:00:00', 'Europe/Paris'), '2025-07-01T10:00:00.000Z');
  assert.equal(hooks.fromShopTime('2025-01-15 12:00:00', 'Europe/Paris'), '2025-01-15T11:00:00.000Z');
  assert.equal(hooks.fromShopTime('2025-01-15 12:00:00', 'UTC'), '2025-01-15T12:00:00.000Z');
  assert.equal(hooks.fromShopTime('2025-01-15 12:00:00', 'America/New_York'), '2025-01-15T17:00:00.000Z');
  assert.equal(hooks.fromShopTime('2025-10-26 03:30:00', 'Europe/Paris'), '2025-10-26T02:30:00.000Z', 'the day the clocks go back');
  assert.equal(hooks.fromShopTime('0000-00-00 00:00:00', 'Europe/Paris'), null);
  assert.equal(hooks.fromShopTime('', 'Europe/Paris'), null);
  assert.equal(hooks.psShopTime('2025-07-01T10:00:00.000Z', 'Europe/Paris'), '2025-07-01 12:00:00');
  assert.equal(hooks.psShopTime('2025-01-15T11:00:00Z', 'Europe/Paris'), '2025-01-15 12:00:00');
  assert.equal(hooks.psShopTime('2025-01-01', 'Europe/Paris'), '2025-01-01 00:00:00', 'the start date is a day of the shop');
  assert.equal(hooks.psShopTime(null, 'UTC'), null);
  for (const iso of ['2025-03-30T00:59:59.000Z', '2025-03-30T01:00:00.000Z', '2025-10-26T02:30:00.000Z', '2026-06-15T23:59:59.000Z']) assert.equal(hooks.fromShopTime(hooks.psShopTime(iso, 'Europe/Paris'), 'Europe/Paris'), iso, iso);
  assert.equal(hooks.fromShopTime('2025-10-26 02:30:00', 'Europe/Paris'), '2025-10-26T01:30:00.000Z', 'the hour that comes twice is read as its second time');
  assert.equal(hooks.psZoneOk('Europe/Paris'), true);
  assert.equal(hooks.psZoneOk(''), true, 'empty is UTC');
  assert.equal(hooks.psZoneOk('Nowhere/Land'), false);
  assert.deepEqual(['1', '0', 1, 0, true, false, '', null, undefined, 'x'].map(hooks.psBool), [true, false, true, false, true, false, null, null, null, null]);
});

test('records: the list named after the stream; [] or no list is empty; times, empty dates and translated fields made plain', () => {
  const scope = (name, language) => ({ stream: { name }, config: { time_zone: 'Europe/Paris' }, vars: { tz: 'Europe/Paris', language } });
  assert.deepEqual(hooks.psRecords([], scope('orders')), []);
  assert.deepEqual(hooks.psRecords({}, scope('orders')), []);
  assert.deepEqual(hooks.psRecords({ orders: {} }, scope('orders')), []);
  assert.deepEqual(hooks.psRecords({ api: { orders: { get: 'true' } } }, scope('orders')), [], 'a resource list instead of an empty one');
  assert.deepEqual(hooks.psRecords('', scope('orders')), []);
  const [o] = hooks.psRecords({ orders: [{ id: 1, date_upd: '2025-07-01 12:00:00', invoice_date: '0000-00-00 00:00:00', reference: 'ORD000001', associations: { order_rows: [{ id: '1', product_id: '3' }] } }] }, scope('orders'));
  assert.deepEqual(o, { id: 1, date_upd: '2025-07-01T10:00:00.000Z', invoice_date: null, reference: 'ORD000001', associations: { order_rows: [{ id: '1', product_id: '3' }] } });
  const name = [{ id: '1', value: 'Shirt' }, { id: '2', value: 'Chemise' }];
  assert.equal(hooks.psRecords({ products: [{ id: 1, name }] }, scope('products'))[0].name, 'Shirt', 'the first language when none is chosen');
  assert.equal(hooks.psRecords({ products: [{ id: 1, name }] }, scope('products', 2))[0].name, 'Chemise');
  assert.equal(hooks.psRecords({ products: [{ id: 1, name: 'Shirt' }] }, scope('products', 1))[0].name, 'Shirt', 'one language asked: plain text');
  assert.equal(hooks.psRecords({ customers: [{ id: 1, birthday: '0000-00-00' }] }, scope('customers'))[0].birthday, null);
  assert.equal(hooks.psRecords({ customers: [{ id: 1, birthday: '1980-04-12' }] }, scope('customers'))[0].birthday, '1980-04-12', 'a day stays a day');
});

test('streams: eight incremental on date_upd (order history on date_add), the rest full refresh', async () => {
  const streams = await source().streams(config);
  assert.deepEqual(streams.map((s) => s.name), STREAMS);
  assert.deepEqual(streams.filter((s) => s.def.incremental).map((s) => s.name), INCREMENTAL);
  for (const s of streams.filter((x) => x.def.incremental)) {
    const field = s.name === 'order_histories' ? 'date_add' : 'date_upd';
    assert.equal(s.def.incremental.cursor, field, s.name);
    assert.equal(s.def.request.query.date, 1, `${s.name}: date=1 lets PrestaShop filter and sort on dates`);
    assert.equal(s.def.request.query.sort, `[${field}_ASC,id_ASC]`, s.name);
    assert.ok(s.def.request.query[`filter[${field}]`], s.name);
    assert.equal(s.def.request.path, `/${s.name}`);
  }
  for (const s of streams.filter((x) => !x.def.incremental)) assert.equal(s.def.request.query.sort, '[id_ASC]', s.name);
});

test('the date filter: [start, now + 1 day] in the shop\'s wall clock, none without a start', async () => {
  const orders = (await source().streams(config)).find((s) => s.name === 'orders');
  const f = orders.def.request.query['filter[date_upd]'];
  const vars = varsOf(config);
  assert.equal(expr.render(f, { start: '2025-01-01', now: NOW, vars }, hooks), '[2025-01-01 00:00:00,2026-12-24 11:00:00]');
  assert.equal(expr.render(f, { start: '2025-07-01T10:00:00.000Z', now: NOW, vars }, hooks), '[2025-07-01 12:00:00,2026-12-24 11:00:00]', 'a saved cursor back in the shop\'s time');
  assert.equal(expr.render(f, { start: null, now: NOW, vars }, hooks), null);
  assert.equal(expr.render(orders.def.incremental.start, { vars }), '2025-01-01');
  assert.equal(expr.render(orders.def.incremental.start, { vars: varsOf({ ...config, start_date: '' }) }), null);
});

test('paging and lists: limit=<offset>,100, display=full, JSON, language and shop only when set', async () => {
  const q = definition.defaults.request.query;
  assert.deepEqual(definition.defaults.paginate, { type: 'offset', size: 100 });
  assert.equal(expr.render(q.limit, { page: { offset: 0 } }), '0,100');
  assert.equal(expr.render(q.limit, { page: { offset: 300 } }), '300,100');
  assert.equal(q.output_format, 'JSON');
  assert.equal(q.display, 'full');
  assert.equal(expr.render(q.language, { vars: varsOf(config) }), null);
  assert.equal(expr.render(q.language, { vars: varsOf({ ...config, language_id: 2 }) }), 2);
  assert.equal(expr.render(q.id_shop, { vars: varsOf(config) }), null);
  assert.equal(expr.render(q.id_shop, { vars: varsOf({ ...config, shop_id: 3 }) }), 3);
  assert.deepEqual(definition.defaults.records, { hook: 'psRecords' });
});

test('rows: yes/no as booleans, prices as numbers, associations as JSON and ID lists', async () => {
  const by = Object.fromEntries((await source().streams(config)).map((s) => [s.name, s]));
  const o = by.orders.toRow({ id: 7, valid: '1', gift: '0', total_paid: '57.900000', current_state: '4', date_upd: '2025-07-01T10:00:00.000Z', invoice_date: null, associations: { order_rows: [{ id: '1', product_id: '3' }] } }, {});
  assert.deepEqual([o.id, o.valid, o.gift, o.total_paid, o.current_state, o.date_upd, o.invoice_date, o.order_rows], [7, true, false, '57.900000', '4', '2025-07-01T10:00:00.000Z', null, [{ id: '1', product_id: '3' }]]);
  assert.equal(o.secure_key, undefined, 'the order\'s secure key is not read');
  const c = by.customers.toRow({ id: 1, email: 'a@example.com', active: '1', newsletter: '0', birthday: '1980-04-12', passwd: 'hash', associations: { groups: [{ id: '3' }, { id: '4' }] } }, {});
  assert.deepEqual([c.email, c.active, c.newsletter, c.birthday, c.group_ids], ['a@example.com', true, false, '1980-04-12', ['3', '4']]);
  assert.equal(c.passwd, undefined, 'the password hash is not read');
  assert.deepEqual(by.customers.toRow({ id: 2 }, {}).group_ids, []);
  const p = by.products.toRow({ id: 3, name: 'Shirt', active: '0', associations: { categories: [{ id: '2' }, { id: '5' }], combinations: [{ id: '9' }] } }, {});
  assert.deepEqual([p.name, p.active, p.category_ids, p.combination_ids], ['Shirt', false, ['2', '5'], ['9']]);
  assert.equal(by.combinations.toRow({ id: 1, default_on: null }, {}).default_on, null);
  assert.deepEqual(by.combinations.toRow({ id: 1, associations: { product_option_values: [{ id: '1' }] } }, {}).option_value_ids, ['1']);
  assert.deepEqual(by.carts.toRow({ id: 1, associations: { cart_rows: [{ id_product: '3', quantity: '2' }] } }, {}).cart_rows, [{ id_product: '3', quantity: '2' }]);
  assert.equal(by.order_states.toRow({ id: 2, paid: '1', name: 'Payment accepted' }, {}).paid, true);
});

test('Test source: signed in (header or ws_key), refused key, no webservice there, bad settings', async () => {
  await withApi(async (api, server) => {
    const ok = await source().check(config);
    assert.equal(ok.connectionStatus.status, 'SUCCEEDED', ok.connectionStatus.message);
    assert.equal(ok.connectionStatus.message, 'Signed in to the PrestaShop webservice of shop.example.com (PrestaShop 8.2.1).');
    assert.equal(server.requests[0].path, `${ROOT}/`);
    assert.equal(server.requests[0].query.get('output_format'), 'JSON');
    assert.equal(server.requests[0].headers.authorization, `Basic ${Buffer.from(`${KEY}:`).toString('base64')}`);
    const viaQuery = await source().check({ ...config, key_in_query: true });
    assert.equal(viaQuery.connectionStatus.status, 'SUCCEEDED', viaQuery.connectionStatus.message);
    const last = server.requests[server.requests.length - 1];
    assert.equal(last.query.get('ws_key'), KEY);
    assert.equal(last.headers.authorization, undefined);
    const refused = await source().check({ ...config, api_key: 'ZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZ' });
    assert.equal(refused.connectionStatus.status, 'FAILED');
    assert.match(refused.connectionStatus.message, /^PrestaShop \(shop\.example\.com\) refused the webservice key \(Authentification key is not active\)\. Check in Advanced Parameters → Webservice/);
    const nowhere = await source().check({ ...config, shop_url: 'https://shop.example.com/other' });
    assert.equal(nowhere.connectionStatus.status, 'FAILED');
    assert.match(nowhere.connectionStatus.message, /^No PrestaShop webservice at https:\/\/shop\.example\.com\/other\/api\//);
    const noKey = await source().check({ ...config, api_key: ' ' });
    assert.match(noKey.connectionStatus.message, /Paste a PrestaShop webservice key/);
    const badZone = await source().check({ ...config, time_zone: 'CET+1' });
    assert.match(badZone.connectionStatus.message, /is not a time zone name/);
  });
});

test('the recorded API answers like PrestaShop: the key, JSON, limit, dates only with date=1, [] when empty, translations', () => {
  const api = createPrestashopApi();
  const auth = { authorization: `Basic ${Buffer.from(`${KEY}:`).toString('base64')}` };
  const req = (p, q = {}, headers = auth) => ({ method: 'GET', path: `${ROOT}${p}`, query: new URLSearchParams({ output_format: 'JSON', ...q }), headers });
  assert.equal(api.handler(req('/orders', {}, {})).status, 401, 'no key');
  assert.equal(api.handler(req('/orders', { ws_key: KEY }, {})).status ?? 200, 200, 'the key in the address');
  assert.deepEqual(api.handler(req('/orders', { limit: '2' })).json, { orders: [{ id: 1 }, { id: 2 }] }, 'ids only without display=full');
  assert.equal(api.handler(req('/orders', { display: 'full', limit: '600,100' })).json.orders.length, 40);
  assert.deepEqual(api.handler(req('/orders', { display: 'full', limit: '700,100' })).json, [], 'an empty list is []');
  assert.equal(api.handler(req('/orders', { 'filter[date_upd]': '[2025-01-01 00:00:00,2026-01-01 00:00:00]' })).json.errors[0].code, 32, 'date filters need date=1');
  assert.equal(api.handler(req('/orders', { sort: '[date_upd_ASC]' })).json.errors[0].code, 38);
  const p = api.handler(req('/products', { display: 'full', limit: '1' })).json.products[0];
  assert.deepEqual(p.name, [{ id: '1', value: 'Printed shirt 1' }, { id: '2', value: 'Chemise imprimée 1' }]);
  assert.equal(api.handler(req('/products', { display: 'full', limit: '1', language: '2' })).json.products[0].name, 'Chemise imprimée 1');
  assert.equal(api.handler(req('/products', { language: '9' })).json.errors[0].code, 81);
  assert.equal(api.handler(req('/employees')).status, 401);
  assert.equal(api.handler(req('/orders', { limit: '1' })).status, 429, 'the eleventh request is rate limited');
});

test('the connector registers with the core and lists its streams', async () => {
  const coreApi = fakeApi();
  const inlet = core.activate(coreApi);
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', inlet);
  connector.activate(api);
  assert.ok(inlet.listConnectors().some((c) => c.type === 'source-prestashop'));
  const catalog = await coreApi.invoke('inlet:discover', 'source-prestashop', config);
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
