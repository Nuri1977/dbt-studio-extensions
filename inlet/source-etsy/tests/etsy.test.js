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
const { createEtsyApi, ORIGIN } = require('./recorded/etsyApi');

const source = () => loadConfigSource(path.join(__dirname, '..', 'connector.json'), { hooks });
const config = { keystring: 'k', shared_secret: 's', refresh_token: 'r', shop_id: '34567890', start_date: '2025-01-01' };
const STREAMS = ['shop', 'shop_sections', 'listings', 'receipts', 'transactions', 'ledger_entries', 'reviews', 'shipping_profiles', 'return_policies', 'production_partners'];
const INCREMENTAL = ['listings', 'receipts', 'transactions', 'ledger_entries', 'reviews'];
const NOW = '2026-12-23T10:00:00.000Z';

// The connector's vars for a config, worked out in order as the engine does.
const varsOf = (cfg, now = NOW) => {
  const scope = { config: cfg, vars: {}, now };
  for (const [name, template] of Object.entries(definition.vars)) scope.vars[name] = expr.render(template, scope);
  return scope.vars;
};

const withApi = async (fn) => {
  const api = createEtsyApi();
  const server = await startApi(api.handler);
  redirect({ [ORIGIN]: server });
  hooks.useKeystore(null);
  hooks.forgetAccessTokens();
  try {
    await fn(api, server);
  } finally {
    await server.close();
    hooks.forgetAccessTokens();
    delete process.env.INLET_HTTP_REDIRECT;
  }
};

const fails = async (cfg) => source().checkConnection(cfg).catch((e) => [false, e.message]);

test('the connector config has no problems', () => {
  assert.deepEqual(validateDefinition(definition, { hooks }), []);
});

test('vars: keystring:shared secret for x-api-key, trimmed; the shop ID; where ledger entries start', () => {
  assert.equal(definition.requester.base, 'https://api.etsy.com/v3/application');
  assert.deepEqual(definition.requester.headers, { 'x-api-key': '{{ vars.api_key }}' });
  const v = varsOf({ keystring: ' abc123 ', shared_secret: ' xyz ', shop_id: ' 42 ' });
  assert.deepEqual([v.keystring, v.api_key, v.shop], ['abc123', 'abc123:xyz', '42']);
  assert.equal(varsOf({ shop_id: '' }).shop, null);
  assert.equal(varsOf({ start_date: '2024-05-01' }).ledger_start, '2024-05-01');
  assert.equal(varsOf({}).ledger_start, '2024-12-23', 'two years back without a start date');
});

test('settings problems: the three sign-in fields, and a shop ID that is not a number', async () => {
  for (const k of ['shared_secret', 'refresh_token']) assert.equal(definition.spec.properties[k].secret, true, k);
  assert.deepEqual(definition.spec.required, ['keystring', 'shared_secret', 'refresh_token']);
  for (const [cfg, want] of [
    [{ ...config, shared_secret: '' }, /keystring and shared secret/],
    [{ ...config, keystring: '  ' }, /keystring and shared secret/],
    [{ ...config, refresh_token: '' }, /refresh token/],
    [{ ...config, shop_id: 'MyShop' }, /shop ID is a number/],
  ]) {
    const [ok, message] = await fails(cfg); // eslint-disable-line no-await-in-loop
    assert.equal(ok, false);
    assert.match(message, want);
  }
});

test('the sign-in asks Etsy\'s token endpoint, keeps a replaced refresh token and uses it next time', async () => {
  assert.deepEqual(definition.requester.auth, { type: 'hook', name: 'etsyAuth' });
  const issued = ['r0'];
  const http = {
    request: async ({ url, form, method }) => {
      assert.equal(method, 'POST');
      assert.equal(url, 'https://api.etsy.com/v3/public/oauth/token');
      assert.deepEqual([form.grant_type, form.client_id], ['refresh_token', 'k']);
      assert.equal(form.client_secret, undefined, 'Etsy\'s refresh grant takes no client secret');
      if (form.refresh_token !== issued[issued.length - 1]) {
        const e = new Error('invalid_grant');
        e.status = 400;
        e.body = { error: 'invalid_grant', error_description: 'Invalid refresh token' };
        throw e;
      }
      issued.push(`r${issued.length}`);
      return { body: { access_token: `123.a${issued.length}`, refresh_token: issued[issued.length - 1], expires_in: 3600, token_type: 'Bearer' } };
    },
  };
  const cfg = { keystring: ' k ', refresh_token: 'r0' };
  hooks.useKeystore(null);
  hooks.forgetAccessTokens();
  assert.deepEqual(await hooks.etsyAuth({ config: cfg }, { http }), { headers: { authorization: 'Bearer 123.a2' } });
  assert.deepEqual(await hooks.etsyAuth({ config: cfg }, { http }), { headers: { authorization: 'Bearer 123.a2' } }, 'the access token is kept while it lasts');
  hooks.forgetAccessTokens();
  assert.deepEqual(await hooks.etsyAuth({ config: cfg }, { http }), { headers: { authorization: 'Bearer 123.a3' } }, 'signed in with the kept refresh token');
  hooks.forgetAccessTokens();
  await assert.rejects(hooks.etsyAuth({ config: { ...cfg, refresh_token: 'r-old' } }, { http }), (e) => e.failureType === 'config_error' && /Etsy refused the sign-in: Invalid refresh token\..*paste the new refresh token/.test(e.message));
  hooks.forgetAccessTokens();
});

test('the sign-in keeps the refresh token in Studio\'s keystore when there is one', async () => {
  const saved = new Map();
  hooks.useKeystore({ getCredential: async (k) => saved.get(k), setCredential: async (k, v) => saved.set(k, v) });
  hooks.forgetAccessTokens();
  const http = { request: async () => ({ body: { access_token: '1.a', refresh_token: '1.r-new', expires_in: 3600 } }) };
  await hooks.etsyAuth({ config: { keystring: 'k', refresh_token: '1.r' } }, { http });
  assert.deepEqual([...saved.values()], ['1.r-new']);
  assert.match([...saved.keys()][0], /^inlet-etsy-[0-9a-f]{32}$/);
  hooks.useKeystore(null);
  hooks.forgetAccessTokens();
});

test('error text: Etsy\'s { error } and the token endpoint\'s error_description', () => {
  const [first, second] = definition.requester.error;
  assert.equal(expr.render(first, { response: { error: 'invalid_grant', error_description: 'Invalid refresh token' } }), 'Invalid refresh token');
  assert.equal(expr.render(first, { response: { error: 'Invalid API key' } }), null);
  assert.equal(expr.render(second, { response: { error: 'Invalid API key' } }), 'Invalid API key');
});

test('streams: listed only once the shop ID is set; the shop\'s own paths', async () => {
  assert.deepEqual((await source().streams(config)).map((s) => s.name), STREAMS);
  assert.deepEqual(await source().streams({ ...config, shop_id: '' }), []);
  const streams = await source().streams(config);
  const paths = Object.fromEntries(streams.map((s) => [s.name, expr.render(s.def.request.path, { vars: { shop: '7' } })]));
  assert.deepEqual(paths, {
    shop: '/shops/7', shop_sections: '/shops/7/sections', listings: '/shops/7/listings', receipts: '/shops/7/receipts', transactions: '/shops/7/receipts',
    ledger_entries: '/shops/7/payment-account/ledger-entries', reviews: '/shops/7/reviews', shipping_profiles: '/shops/7/shipping-profiles',
    return_policies: '/shops/7/policies/return', production_partners: '/shops/7/production-partners',
  });
  assert.deepEqual(streams.filter((s) => s.def.incremental).map((s) => s.name), INCREMENTAL);
});

test('listings: every state, newest change first, stopping at the first page that reaches past the cursor', async () => {
  const listings = (await source().streams(config)).find((s) => s.name === 'listings');
  assert.deepEqual(expr.render(listings.def.slices.values, {}), ['active', 'inactive', 'sold_out', 'draft', 'expired']);
  const q = listings.def.request.query;
  assert.deepEqual([q.limit, q.sort_on, q.sort_order, expr.render(q.state, { slice: { value: 'draft' } }), expr.render(q.offset, { page: { offset: 200 } })], [100, 'updated', 'desc', 'draft', 200]);
  assert.deepEqual([listings.def.paginate.type, listings.def.paginate.size], ['offset', 100]);
  assert.equal(listings.def.incremental.start, undefined, 'the first sync reads every listing, whatever the start date');
  const start = '2025-06-01T00:00:00.000Z';
  const cut = Date.parse(start) / 1000;
  const { where } = listings.def.records;
  assert.equal(expr.truthy(expr.render(where, { start, record: { updated_timestamp: cut - 1 } })), false);
  assert.equal(expr.truthy(expr.render(where, { start, record: { updated_timestamp: cut } })), true, 'the cursor itself is read again');
  assert.equal(expr.truthy(expr.render(where, { start: null, record: { updated_timestamp: 0 } })), true);
  const { stop } = listings.def.paginate;
  assert.equal(expr.truthy(expr.render(stop, { start, response: { results: [{ updated_timestamp: cut + 5 }, { updated_timestamp: cut - 5 }] } })), true);
  assert.equal(expr.truthy(expr.render(stop, { start, response: { results: [{ updated_timestamp: cut + 5 }] } })), false);
  assert.equal(expr.truthy(expr.render(stop, { start: null, response: { results: [{ updated_timestamp: 0 }] } })), false);
});

test('receipts and transactions: changed since the cursor (seconds), 100 receipts a page however many transactions they hold', async () => {
  const streams = await source().streams(config);
  for (const name of ['receipts', 'transactions']) {
    const s = streams.find((x) => x.name === name);
    const q = s.def.request.query;
    assert.deepEqual([q.limit, q.sort_on, q.sort_order], [100, 'updated', 'desc'], name);
    assert.equal(expr.render(q.min_last_modified, { start: '2025-01-01' }), 1735689600);
    assert.equal(expr.render(q.min_last_modified, { start: null }), null, 'left out without a start');
    assert.deepEqual([1, 2, 3].map((n) => expr.render(q.offset, { page: { number: n } })), [0, 100, 200]);
    assert.equal(s.def.paginate.type, 'page_number');
    assert.equal(expr.truthy(expr.render(s.def.paginate.stop, { response: { results: new Array(99).fill({}) } })), true);
    assert.equal(expr.truthy(expr.render(s.def.paginate.stop, { response: { results: new Array(100).fill({}) } })), false);
  }
  assert.deepEqual(streams.find((x) => x.name === 'transactions').def.records, { path: 'results', each: 'transactions' });
});

test('ledger entries: 30-day windows in seconds from the start; reviews written since the cursor', async () => {
  const streams = await source().streams(config);
  const ledger = streams.find((s) => s.name === 'ledger_entries');
  assert.deepEqual(ledger.def.slices, { type: 'time_windows', from: '{{ start }}', to: '{{ now }}', step: '30d' });
  const q = ledger.def.request.query;
  const slice = { start: '2025-01-01T00:00:00.000Z', end: '2025-01-31T00:00:00.000Z' };
  assert.deepEqual([expr.render(q.min_created, { slice }), expr.render(q.max_created, { slice })], [1735689600, 1738281600]);
  assert.equal(ledger.def.incremental.start, '{{ vars.ledger_start }}');
  const reviews = streams.find((s) => s.name === 'reviews');
  assert.equal(expr.render(reviews.def.request.query.min_created, { start: '2025-01-01' }), 1735689600);
  assert.equal(reviews.def.incremental.cursor, 'created_timestamp');
});

test('rows: money as amounts, times from seconds, transactions with their receipt\'s last change', async () => {
  const streams = await source().streams(config);
  const listings = streams.find((s) => s.name === 'listings');
  const l = listings.toRow({ listing_id: 1, state: 'active', price: { amount: 1875, divisor: 100, currency_code: 'EUR' }, tags: ['a'], updated_timestamp: 1735689600 }, {});
  assert.deepEqual([l.listing_id, l.price, l.currency_code, l.tags, l.updated_timestamp], [1, 18.75, 'EUR', ['a'], '2025-01-01T00:00:00.000Z']);
  assert.equal(listings.toRow({ listing_id: 2 }, {}).price, null);
  const receipts = streams.find((s) => s.name === 'receipts');
  const r = receipts.toRow({ receipt_id: 9, grandtotal: { amount: 2599, divisor: 100, currency_code: 'USD' }, transactions: [{ transaction_id: 5 }, { transaction_id: 6 }], updated_timestamp: 1735689600 }, {});
  assert.deepEqual([r.grandtotal, r.currency_code, r.transaction_ids], [25.99, 'USD', [5, 6]]);
  const transactions = streams.find((s) => s.name === 'transactions');
  const t = transactions.toRow({ transaction_id: 5, receipt_id: 9, price: { amount: 1000, divisor: 100 }, quantity: 2 }, { parent: { updated_timestamp: 1735689600 } });
  assert.deepEqual([t.transaction_id, t.price, t.quantity, t.receipt_updated_timestamp], [5, 10, 2, '2025-01-01T00:00:00.000Z']);
});

test('Test source: signed in; it names the shop ID when it is missing or not the token\'s; refused keys and tokens say why', async () => {
  await withApi(async (api, server) => {
    const ok = { keystring: api.keystring, shared_secret: ` ${api.sharedSecret} `, refresh_token: api.refreshToken, shop_id: String(api.shopId) };
    assert.deepEqual(await source().checkConnection(ok), [true, 'Signed in to Etsy as user 81234567, shop 34567890.']);
    const me = server.requests.find((r) => r.path === '/v3/application/users/me');
    assert.equal(me.headers['x-api-key'], `${api.keystring}:${api.sharedSecret}`);
    assert.equal(me.headers.authorization, 'Bearer 81234567.recorded-etsy-access-1');
    assert.match((await fails({ ...ok, shop_id: '' }))[1], /Type this account's shop ID, 34567890, in Shop ID/);
    assert.match((await fails({ ...ok, shop_id: '111' }))[1], /whose shop ID is 34567890, not 111/);
    assert.match((await fails({ ...ok, shared_secret: 'wrong' }))[1], /Etsy refused the request: Invalid API key.*shops_r/);
    hooks.forgetAccessTokens();
    assert.match((await fails({ ...ok, refresh_token: 'nope' }))[1], /Etsy refused the sign-in: Invalid refresh token/);
  });
});

test('the connector registers with the core and lists its streams', async () => {
  const coreApi = fakeApi();
  const inlet = core.activate(coreApi);
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', inlet);
  connector.activate(api);
  assert.ok(inlet.listConnectors().some((c) => c.type === definition.type));
  const catalog = await coreApi.invoke('inlet:discover', 'source-etsy', config);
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
