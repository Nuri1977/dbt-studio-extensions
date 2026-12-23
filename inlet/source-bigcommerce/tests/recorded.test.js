'use strict';
// End to end against recorded BigCommerce responses (tests/recorded/bigcommerceApi.js,
// sample data written from BigCommerce's API reference, not captured from a
// real store): check, discover, a first sync of every stream into a DuckDB
// warehouse (with one rate limit answer and one empty 204 page on the way),
// then new and changed data and an incremental sync. Needs
// INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createBigCommerceApi } = require('./recorded/bigcommerceApi');
const connector = require('../main');

const api = createBigCommerceApi();
const config = { store_hash: `https://api.bigcommerce.com/stores/${api.store}/v3/`, access_token: api.token, start_date: '2025-01-01', lookback_minutes: 5 };

runRecordedApiSuite({
  name: 'BigCommerce',
  type: 'source-bigcommerce',
  connector,
  api: { origins: { 'https://api.bigcommerce.com': api.handler }, advance: api.advance },
  config,
  badConfig: { ...config, access_token: 'wrong' },
  badMessage: /BigCommerce refused the access token for the store rec0store: Unauthorized: the access token is not valid/,
  streams: ['products', 'variants', 'categories', 'brands', 'customers', 'subscribers', 'orders', 'order_products', 'coupons'],
  // Products, customers and orders: only those changed since the start date
  // (20, 20 and 10 last changed in 2024 are not asked for). Order products:
  // 1 to 3 lines for each of the 150 orders.
  first: { products: 600, variants: 900, categories: 40, brands: 15, customers: 500, subscribers: 300, orders: 150, order_products: 300, coupons: 250 },
  // Incremental streams: the new and changed records, and the record at the
  // saved cursor read again (the look-back). Variants, categories, brands and
  // coupons have no change filter in the API, so they are read in full.
  second: { products: 5, variants: 900, categories: 40, brands: 15, customers: 4, subscribers: 2, orders: 4, order_products: 7, coupons: 250 },
  after: async ({ n, warehouse, requests }) => {
    assert.equal(await n('SELECT count(*) AS n FROM raw.products'), 603);
    const [p] = await warehouse("SELECT price, typeof(date_modified) AS ty, custom_url, json_extract(categories, '$[0]')::INTEGER AS cat FROM raw.products WHERE id = 110");
    assert.deepEqual(p, { price: 99, ty: 'TIMESTAMP WITH TIME ZONE', custom_url: '/product-10/', cat: 11 });
    assert.equal((await warehouse('SELECT company FROM raw.customers WHERE id = 11'))[0].company, 'Changed Co');
    const [o] = await warehouse("SELECT status, total_inc_tax, typeof(total_inc_tax) AS money, date_created = TIMESTAMPTZ '2025-01-02 23:41:00+00' AS at, billing_email FROM raw.orders WHERE id = 5001");
    assert.deepEqual(o, { status: 'Awaiting Fulfillment', total_inc_tax: 43.5, money: 'DOUBLE', at: true, billing_email: 'shopper1@example.com' });
    assert.equal((await warehouse('SELECT status FROM raw.orders WHERE id = 5004'))[0].status, 'Shipped');
    assert.equal(await n('SELECT count(*) AS n FROM raw.orders WHERE date_shipped IS NULL'), await n("SELECT count(*) AS n FROM raw.orders WHERE status <> 'Shipped'"), 'an empty date_shipped is null');
    assert.equal(await n('SELECT count(*) AS n FROM raw.order_products'), 304);
    assert.equal(await n('SELECT count(*) AS n FROM raw.order_products WHERE order_id = 5900'), 3);
    const [line] = await warehouse("SELECT price_inc_tax, json_extract_string(product_options, '$[0].display_value') AS size, order_date_modified IS NOT NULL AS has FROM raw.order_products WHERE id = 50021");
    assert.deepEqual(line, { price_inc_tax: 49.5, size: 'L', has: true });
    assert.equal(await n("SELECT count(*) AS n FROM raw.coupons WHERE expires IS NULL"), 166, 'coupons without an end date');
    assert.equal(await n('SELECT count(*) AS n FROM raw.categories WHERE parent_id = 0'), 8);
    const lists = requests.filter((r) => !(r.query.get('limit') === '1'));
    assert.ok(lists.every((r) => r.headers['x-auth-token']), 'signed in with X-Auth-Token');
    assert.ok(lists.every((r) => r.query.get('limit') === '250'), 'pages of 250');
    const prods = lists.filter((r) => r.path.endsWith('/v3/catalog/products'));
    assert.equal(prods[0].query.get('date_modified:min'), '2025-01-01T00:00:00Z');
    assert.ok(prods.every((r) => r.query.get('sort') === 'date_modified' && r.query.get('direction') === 'asc'));
    assert.deepEqual(prods.slice(0, 3).map((r) => r.query.get('page')), ['1', '2', '3'], 'products read page by page');
    assert.ok(lists.filter((r) => r.path.endsWith('/v3/customers')).every((r) => r.query.get('sort') === 'date_modified:asc'));
    const orders = lists.filter((r) => r.path.endsWith('/v2/orders'));
    assert.ok(orders.every((r) => r.query.get('sort') === 'date_modified:asc' && r.query.has('min_date_modified')));
    assert.ok(lists.some((r) => r.path.endsWith('/v2/coupons') && r.query.get('page') === '2'), 'the empty second page of coupons (204) ends the stream');
    assert.equal(lists.filter((r) => r.path.endsWith('/v2/orders/5100/products')).length, 1, 'an unchanged order is not read again for its products');
    assert.equal(lists.filter((r) => r.path.endsWith('/v2/orders/5004/products')).length, 2, 'a changed order is read again for its products');
    assert.ok(!lists.some((r) => r.path.endsWith('/v3/catalog/categories')), 'categories come from the category trees endpoint');
  },
});
