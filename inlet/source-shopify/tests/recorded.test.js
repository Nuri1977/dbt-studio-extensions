'use strict';
// End to end against recorded Shopify GraphQL Admin API responses
// (tests/recorded/shopifyApi.js): client credentials sign-in, check,
// discover, a first sync of every stream into a DuckDB warehouse (with one
// rate limit answer on the way), then new and changed records, an expired
// token and an incremental sync. Needs INLET_DUCKDB_NODE_API (see
// ../../core/tests/support/studio.js); skipped without it.
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createShopifyApi, lineItemsOf } = require('./recorded/shopifyApi');
const connector = require('../main');

const api = createShopifyApi();
const config = { store: 'rosetta-shop', credentials: { auth_type: 'client_credentials', client_id: api.client.id, client_secret: api.client.secret }, customer_data: true };
const sum = (list, f) => list.reduce((s, x) => s + f(x), 0);
const items = (orders) => sum(orders, (i) => lineItemsOf(i).length);
const variants = (products) => sum(products, (i) => 1 + (i % 20));
const range = (a, b) => Array.from({ length: b - a + 1 }, (_, k) => a + k);

runRecordedApiSuite({
  name: 'Shopify',
  type: 'source-shopify',
  connector,
  api: { origins: { 'https://rosetta-shop.myshopify.com': api.handler }, advance: api.advance },
  config,
  badConfig: { ...config, credentials: { auth_type: 'access_token', access_token: 'shpat_wrong' } },
  badMessage: /refused the access token for rosetta-shop\.myshopify\.com: \[API\] Invalid API key/,
  streams: ['orders', 'order_line_items', 'products', 'product_variants', 'customers', 'collections', 'locations'],
  first: { orders: 400, order_line_items: items(range(1, 400)), products: 60, product_variants: variants(range(1, 60)), customers: 150, collections: 12, locations: 3 },
  // New and changed records, plus the newest of the last sync again (updated_at >= the saved time).
  second: { orders: 8, order_line_items: items([401, 402, 403, 404, 405, 3, 150, 400]), products: 2, product_variants: variants([10, 60]), customers: 5, collections: 1, locations: 3 },
  after: async ({ warehouse, n, requests }) => {
    assert.equal(await n('SELECT count(*) AS n FROM raw.orders'), 405);
    assert.equal(await n("SELECT count(*) AS n FROM raw.orders WHERE financial_status = 'REFUNDED'"), 17);
    const [o] = await warehouse("SELECT name, total_shipping, customer_id, json_extract_string(shipping_address, '$.city') AS city, typeof(updated_at) AS t, typeof(total_price) AS pt FROM raw.orders WHERE id = 'gid://shopify/Order/5013'");
    assert.deepEqual(o, { name: '#1013', total_shipping: 4.99, customer_id: 'gid://shopify/Customer/714', city: 'Bitola', t: 'TIMESTAMP WITH TIME ZONE', pt: 'DOUBLE' });
    assert.equal(await n("SELECT count(*) AS n FROM raw.order_line_items WHERE order_id = 'gid://shopify/Order/5013'"), 14, 'an order with more line items than one page has all of them');
    assert.equal(await n("SELECT count(*) AS n FROM raw.product_variants WHERE product_id = 'gid://shopify/Product/19'"), 20);
    assert.equal(await n('SELECT count(*) AS n FROM raw.collections WHERE smart'), 4);
    assert.equal(await n("SELECT count(*) AS n FROM raw.customers WHERE email_marketing_state = 'SUBSCRIBED'"), 102);
    const gql = requests.filter((r) => r.path === '/admin/api/2026-10/graphql.json');
    assert.ok(gql.some((r) => /node\(id: \$id\)/.test(r.body.query)), 'nested lists past the first page were read');
    assert.ok(gql.some((r) => r.body.variables && /^updated_at:>='/.test(r.body.variables.query || '')));
    assert.ok(requests.filter((r) => r.path === '/admin/oauth/access_token').length >= 2, 'the expired token was renewed');
  },
});
