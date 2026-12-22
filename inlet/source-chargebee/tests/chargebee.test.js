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
const { createChargebeeApi } = require('./recorded/chargebeeApi');

const source = () => loadConfigSource(path.join(__dirname, '..', 'connector.json'));
const config = { site: 'acme', api_key: 'k', product_catalog: '2.0', include_deleted: true, lookback_minutes: 10 };

// The connector's vars for a config, worked out in order as the engine does.
const varsOf = (cfg) => {
  const scope = { config: cfg, vars: {} };
  for (const [name, template] of Object.entries(definition.vars)) scope.vars[name] = expr.render(template, scope);
  return scope.vars;
};

test('the connector config has no problems', () => {
  assert.deepEqual(validateDefinition(definition), []);
});

test('the site is the first part of the address, typed either way', () => {
  for (const site of ['acme-test', 'ACME-test', 'acme-test.chargebee.com', 'https://acme-test.chargebee.com/', ' acme-test.chargebee.com/api/v2 ']) assert.equal(varsOf({ site }).site, 'acme-test', site);
  assert.equal(varsOf({ site: 'acme.example.com' }).site, null);
  assert.equal(varsOf({ site: 'x', include_deleted: false }).deleted, null);
  assert.equal(varsOf({ site: 'x', include_deleted: true }).deleted, 'true');
});

test('rows: each record is taken out of its wrapper, times from Unix seconds', async () => {
  const subscriptions = (await source().streams(config)).find((s) => s.name === 'subscriptions');
  const body = { list: [{ subscription: { id: 'sub_1', customer_id: 'c1', status: 'active', mrr: 2900, updated_at: 1735689600, current_term_end: 1738368000, subscription_items: [{ item_price_id: 'basic-USD', quantity: 1 }], extra: 1 }, customer: { id: 'c1' }, card: { last4: '4242' } }], next_offset: '["1","100"]' };
  const found = selectRecords(body, subscriptions.def.records, {}, {}, {});
  assert.equal(found.length, 1);
  const row = subscriptions.toRow(found[0].record, { parent: found[0].parent });
  assert.deepEqual([row.id, row.customer_id, row.status, row.mrr, row.updated_at, row.current_term_end], ['sub_1', 'c1', 'active', 2900, '2025-01-01T00:00:00.000Z', '2025-02-01T00:00:00.000Z']);
  assert.deepEqual(row.subscription_items, [{ item_price_id: 'basic-USD', quantity: 1 }]);
  assert.equal('extra' in row, false);
  assert.equal('card' in row, false);
});

test('sign-in: the API key as the Basic user name with no password, and a secret', () => {
  assert.deepEqual(definition.requester.auth, { type: 'basic', username: '{{ config.api_key | trim }}', password: '' });
  assert.equal(definition.spec.properties.api_key.secret, true);
  assert.equal(definition.requester.base, 'https://{{ vars.site }}.chargebee.com/api/v2');
});

test('incremental reads ask for changes after the saved second, oldest first', async () => {
  const customers = (await source().streams(config)).find((s) => s.name === 'customers');
  const q = customers.def.request.query;
  assert.equal(expr.render(q['updated_at[after]'], { start: '2025-01-01' }), Date.parse('2025-01-01T00:00:00Z') / 1000 - 1);
  assert.equal(expr.render(q['updated_at[after]'], { start: null }), null);
  assert.equal(q['sort_by[asc]'], 'updated_at');
  assert.equal(customers.def.incremental.lookback, '{{ config.lookback_minutes ?? 10 }}m');
  const streams = await source().streams(config);
  assert.equal(streams.find((s) => s.name === 'credit_notes').def.request.query['sort_by[asc]'], 'date');
  assert.equal(streams.find((s) => s.name === 'coupons').def.request.query['sort_by[asc]'], null);
  assert.equal(streams.find((s) => s.name === 'events').def.incremental.cursor, 'occurred_at');
});

test('Product catalog 1.0 reads plans and addons instead of items and item prices', async () => {
  const names = async (cfg) => (await source().streams(cfg)).map((s) => s.name);
  assert.deepEqual(await names(config), ['customers', 'subscriptions', 'invoices', 'credit_notes', 'transactions', 'items', 'item_prices', 'coupons', 'events']);
  assert.deepEqual(await names({ ...config, product_catalog: '1.0' }), ['customers', 'subscriptions', 'invoices', 'credit_notes', 'transactions', 'plans', 'addons', 'coupons', 'events']);
});

test('Test source on a 2.0 site with Product catalog 1.0 says to pick the other setting', async () => {
  const api = createChargebeeApi();
  const server = await startApi(api.handler);
  redirect({ [`https://${api.site}.chargebee.com`]: server });
  try {
    const status = await source().check({ ...config, site: api.site, api_key: api.apiKey, product_catalog: '1.0' });
    assert.equal(status.connectionStatus.status, 'FAILED');
    assert.match(status.connectionStatus.message, /would not list the plans \(Product catalog 1\.0\) of rosetta-test; pick the other Product catalog setting/);
    assert.equal(server.requests[0].path, '/api/v2/plans');
    const bad = await source().check({ ...config, site: 'not a site' });
    assert.equal(bad.connectionStatus.status, 'FAILED');
    assert.match(bad.connectionStatus.message, /first part of your Chargebee address/);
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
  assert.ok(inlet.listConnectors().some((c) => c.type === 'source-chargebee'));
  const catalog = await coreApi.invoke('inlet:discover', 'source-chargebee', config);
  assert.deepEqual(catalog.streams.map((s) => s.name), ['customers', 'subscriptions', 'invoices', 'credit_notes', 'transactions', 'items', 'item_prices', 'coupons', 'events']);
  assert.deepEqual(catalog.streams.filter((s) => s.sourceDefinedCursor).map((s) => s.name), catalog.streams.map((s) => s.name));
  api.dispose();
  coreApi.dispose();
});

test('without core 0.2.0 the connector says what to install', () => {
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', { apiVersion: 1, registerSource() {} });
  assert.throws(() => connector.activate(api), /0\.2\.0 or later/);
});
