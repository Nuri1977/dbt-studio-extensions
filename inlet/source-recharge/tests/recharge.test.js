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
const { createRechargeApi } = require('./recorded/rechargeApi');

const source = () => loadConfigSource(path.join(__dirname, '..', 'connector.json'));
const config = { api_token: 'tok', start_date: '2025-01-01', lookback_minutes: 10 };
const STREAMS = ['customers', 'addresses', 'subscriptions', 'onetimes', 'charges', 'orders', 'discounts', 'plans'];

const withServer = async (handler, fn) => {
  const server = await startApi(handler);
  redirect({ 'https://api.rechargeapps.com': server });
  try {
    await fn(server);
  } finally {
    await server.close();
    delete process.env.INLET_HTTP_REDIRECT;
  }
};

test('the connector config has no problems', () => {
  assert.deepEqual(validateDefinition(definition), []);
});

test('sign-in: the token in X-Recharge-Access-Token, API version 2021-11, and a secret', () => {
  assert.deepEqual(definition.requester.auth, { type: 'header', name: 'X-Recharge-Access-Token', value: '{{ config.api_token | trim }}' });
  assert.deepEqual(definition.requester.headers, { 'X-Recharge-Version': '2021-11' });
  assert.equal(definition.requester.base, 'https://api.rechargeapps.com');
  assert.equal(definition.spec.properties.api_token.secret, true);
});

test('first pages filter on updated_at_min and sort oldest first; next pages send only cursor and limit', async () => {
  const q = definition.defaults.request.query;
  const render = (scope) => Object.fromEntries(Object.entries(expr.renderDeep(q, scope, {}, { dropNull: true })).filter(([, v]) => v !== null && v !== undefined));
  assert.deepEqual(render({ start: '2025-01-01', page: { token: null } }), { limit: 250, updated_at_min: '2025-01-01T00:00:00', sort_by: 'updated_at-asc' });
  assert.deepEqual(render({ start: '2025-03-04T05:06:07.890Z', page: { token: null } }), { limit: 250, updated_at_min: '2025-03-04T05:06:07', sort_by: 'updated_at-asc' });
  assert.deepEqual(render({ start: null, page: { token: null } }), { limit: 250, sort_by: 'updated_at-asc' });
  assert.deepEqual(render({ start: '2025-01-01', page: { token: 'eyJwYWdlIjoyfQ' } }), { limit: 250, cursor: 'eyJwYWdlIjoyfQ' });
});

test('paging: next_cursor, or next as in the orders example; a null cursor ends the stream', () => {
  const token = expr.compile(definition.defaults.paginate.token);
  assert.equal(token({ response: { next_cursor: 'abc', previous_cursor: null, customers: [] } }), 'abc');
  assert.equal(token({ response: { next: 'def', previous: 'abc', orders: [] } }), 'def');
  assert.equal(token({ response: { next_cursor: null, previous_cursor: 'abc' } }), null);
});

test('every stream is incremental on updated_at, with the look-back, deduped by id', async () => {
  const streams = await source().streams(config);
  assert.deepEqual(streams.map((s) => s.name), STREAMS);
  for (const s of streams) {
    assert.equal(s.def.incremental.cursor, 'updated_at', s.name);
    assert.equal(s.def.incremental.lookback, '{{ config.lookback_minutes ?? 10 }}m', s.name);
    assert.equal(s.def.dedupe, true, s.name);
    assert.equal(s.def.records, s.name, `${s.name} records are under the key ${s.name}`);
  }
});

test('rows: amounts in text become numbers, nested IDs come out, days stay days', async () => {
  const streams = await source().streams(config);
  const charges = streams.find((s) => s.name === 'charges');
  const body = { charges: [{ id: 1, customer: { id: 9, email: 'a@example.com' }, total_price: '34.22', total_refunds: '0.00', external_order_id: { ecommerce: '555' }, external_transaction_id: { payment_processor: 'ch_1' }, scheduled_at: '2025-02-01', processed_at: '2025-02-01T10:00:00+00:00', updated_at: '2025-02-01T10:00:01+00:00', line_items: [{ sku: 'BOX-1' }], extra: true }], next_cursor: null };
  const [found] = selectRecords(body, charges.def.records, {}, {}, {});
  const row = charges.toRow(found.record, {});
  assert.deepEqual([row.customer_id, row.customer_email, row.total_price, row.total_refunds, row.external_order_id, row.scheduled_at, row.processed_at], [9, 'a@example.com', 34.22, 0, '555', '2025-02-01', '2025-02-01T10:00:00.000Z']);
  assert.deepEqual(row.external_transaction_id, { payment_processor: 'ch_1' });
  assert.deepEqual(row.line_items, [{ sku: 'BOX-1' }]);
  assert.equal('extra' in row, false);
  const subs = streams.find((s) => s.name === 'subscriptions');
  const sub = subs.toRow({ id: 2, price: '29.00', product_title: 'Box', external_variant_id: { ecommerce: '77' }, next_charge_scheduled_at: '2025-03-01', cancelled_at: null }, {});
  assert.deepEqual([sub.price, sub.title, sub.external_variant_id, sub.next_charge_scheduled_at, sub.cancelled_at], [29, 'Box', '77', '2025-03-01', null]);
  const plans = streams.find((s) => s.name === 'plans');
  const plan = plans.toRow({ id: 3, subscription_preferences: { charge_interval_frequency: 2, order_interval_frequency: 2, interval_unit: 'month' }, discount_amount: '10' }, {});
  assert.deepEqual([plan.charge_interval_frequency, plan.interval_unit, plan.discount_amount], [2, 'month', 10]);
});

test('Test source: a good token names itself; a refused token and a bad version say what to do', async () => {
  const api = createRechargeApi();
  await withServer(api.handler, async (server) => {
    const ok = await source().check({ ...config, api_token: api.token });
    assert.equal(ok.connectionStatus.status, 'SUCCEEDED', ok.connectionStatus.message);
    assert.equal(ok.connectionStatus.message, 'Signed in to Recharge with the token Rosetta Inlet (it expires 2027-03-01).');
    assert.equal(server.requests[0].path, '/token_information');
    assert.equal(server.requests[0].headers['x-recharge-version'], '2021-11');
    const bad = await source().check({ ...config, api_token: 'nope' });
    assert.equal(bad.connectionStatus.status, 'FAILED');
    assert.match(bad.connectionStatus.message, /Recharge refused the API token: The access token is invalid\. Copy the token again/);
  });
  await withServer(() => ({ status: 426, json: { errors: 'Invalid API version.' } }), async () => {
    const status = await source().check(config);
    assert.match(status.connectionStatus.message, /did not accept API version 2021-11: Invalid API version\./);
  });
});

test('Test source: a token without read access to subscriptions and orders is reported', async () => {
  await withServer(() => ({ json: { token_information: { name: 'Narrow', scopes: ['read_customers'], expires_at: null } } }), async () => {
    const status = await source().check(config);
    assert.equal(status.connectionStatus.status, 'FAILED');
    assert.match(status.connectionStatus.message, /token Narrow can sign in, but cannot read subscriptions and orders/);
  });
});

test('errors: text, a list of field errors, or an expired token', async () => {
  const errorText = (body) => {
    for (const t of definition.requester.error) {
      const v = expr.render(t, { response: body });
      if (v !== null && v !== undefined && v !== '') return String(v);
    }
    return null;
  };
  assert.equal(errorText({ errors: 'Too many requests' }), 'Too many requests');
  assert.equal(errorText({ errors: { sort_by: ['is not valid'] } }), '{"sort_by":["is not valid"]}');
  assert.equal(errorText({ error: 'invalid_token', error_description: 'The access token expired' }), 'The access token expired');
});

test('the connector registers with the core and lists its streams', async () => {
  const coreApi = fakeApi();
  const inlet = core.activate(coreApi);
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', inlet);
  connector.activate(api);
  assert.ok(inlet.listConnectors().some((c) => c.type === 'source-recharge'));
  const catalog = await coreApi.invoke('inlet:discover', 'source-recharge', config);
  assert.deepEqual(catalog.streams.map((s) => s.name), STREAMS);
  assert.deepEqual(catalog.streams.filter((s) => s.sourceDefinedCursor).map((s) => s.name), STREAMS);
  api.dispose();
  coreApi.dispose();
});

test('without core 0.2.0 the connector says what to install', () => {
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', { apiVersion: 1, registerSource() {} });
  assert.throws(() => connector.activate(api), /0\.2\.0 or later/);
});
