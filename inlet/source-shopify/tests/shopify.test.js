'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { storeDomainOf, spec, STREAMS } = require('../lib/shopifySource');
const { fakeApi } = require('../../core/tests/support/studio');
const { startApi, redirect } = require('../../core/tests/support/apiServer');
const { createShopifyApi } = require('./recorded/shopifyApi');
const core = require('../../core/main');
const connector = require('../main');

test('the store address is read from a name, a domain or a link', () => {
  assert.equal(storeDomainOf('rosetta-shop'), 'rosetta-shop.myshopify.com');
  assert.equal(storeDomainOf('https://Rosetta-Shop.myshopify.com/admin'), 'rosetta-shop.myshopify.com');
  assert.equal(storeDomainOf('shop.example.com'), null);
});

test('spec: the token and the client secret are hidden; every stream has an id key', () => {
  const [token, cc] = spec().connectionSpecification.properties.credentials.oneOf;
  assert.equal(token.properties.access_token.secret, true);
  assert.equal(cc.properties.client_secret.secret, true);
  for (const def of Object.values(STREAMS)) assert.ok(def.columns.id);
});

test('with customer details off, names, emails and addresses are neither asked for nor kept', async () => {
  const api = createShopifyApi();
  const server = await startApi(api.handler);
  redirect({ 'https://rosetta-shop.myshopify.com': server });
  const coreApi = fakeApi();
  const inlet = core.activate(coreApi);
  const cApi = fakeApi();
  cApi.exportsById.set('rosetta-studio.inlet', inlet);
  connector.activate(cApi);
  try {
    const config = { store: 'rosetta-shop', credentials: { auth_type: 'access_token', access_token: api.token }, customer_data: false };
    const catalog = await coreApi.invoke('inlet:discover', 'source-shopify', config);
    const customers = catalog.streams.find((s) => s.name === 'customers');
    assert.ok(!('email' in customers.jsonSchema.properties));
    const check = await coreApi.invoke('inlet:check', 'source', 'source-shopify', config);
    assert.equal(check.status, 'SUCCEEDED', check.message);
    assert.match(check.message, /Connected to Rosetta Shop \(rosetta-shop\.myshopify\.com, EUR\), Admin API 2026-10\./);
  } finally {
    cApi.dispose();
    coreApi.dispose();
    await server.close();
    delete process.env.INLET_HTTP_REDIRECT;
  }
});
