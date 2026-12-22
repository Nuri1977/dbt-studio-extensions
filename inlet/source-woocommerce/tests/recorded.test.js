'use strict';
// End to end against recorded WooCommerce responses
// (tests/recorded/woocommerceApi.js): check, discover, a first sync of every
// stream into a DuckDB warehouse (with one rate limit answer on the way),
// then new and changed orders, a repriced product, a changed variation, a new
// coupon, refunds and customer, and an incremental sync. Needs
// INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createWooCommerceApi } = require('./recorded/woocommerceApi');
const connector = require('../main');

const api = createWooCommerceApi();
const config = { store_url: 'https://shop.example.com/', consumer_key: api.key, consumer_secret: api.secret, start_date: '2025-01-01' };

runRecordedApiSuite({
  name: 'WooCommerce',
  type: 'source-woocommerce',
  connector,
  api: { origins: { 'https://shop.example.com': api.handler }, advance: api.advance },
  config,
  badConfig: { ...config, consumer_secret: 'wrong' },
  badMessage: /WooCommerce at https:\/\/shop\.example\.com refused the consumer key and secret: Consumer secret is invalid/,
  streams: ['orders', 'order_line_items', 'products', 'product_variations', 'product_categories', 'customers', 'coupons', 'refunds'],
  // Orders from 1 January 2025 (20 older ones left out), 1-3 line items each;
  // 8 variable products with 3 variations each; role=customer only.
  first: { orders: 340, order_line_items: 681, products: 60, product_variations: 24, product_categories: 12, customers: 130, coupons: 15, refunds: 24 },
  // orders: 3 new, 2 completed, and the newest one again (the cursor less a
  // second, as modified_after is "after"); products, variations and coupons:
  // the changed one and the newest again; refunds: 2 new and the last day
  // again; categories and customers in full.
  second: { orders: 6, order_line_items: 14, products: 2, product_variations: 2, product_categories: 12, customers: 131, coupons: 2, refunds: 3 },
  after: async ({ n, warehouse, requests }) => {
    assert.equal(await n('SELECT count(*) AS n FROM raw.orders'), 343);
    assert.equal(await n("SELECT count(*) AS n FROM raw.orders WHERE id IN (800, 900) AND status = 'completed' AND date_completed IS NOT NULL AND json_array_length(refunds) = 1"), 2);
    const [o] = await warehouse("SELECT total, line_item_count::INTEGER AS items, billing_country, strftime(date_created AT TIME ZONE 'UTC', '%Y-%m-%d %H:%M') AS created, json_extract_string(coupon_codes, '$[0]') AS coupon FROM raw.orders WHERE id = 724");
    assert.deepEqual(o, { total: 35.25, items: 1, billing_country: 'US', created: '2025-01-03 00:00', coupon: 'save5' });
    assert.equal(await n('SELECT count(*) AS n FROM raw.order_line_items l JOIN raw.orders o ON o.id = l.order_id'), 687);
    assert.equal(await n("SELECT count(*) AS n FROM raw.products WHERE id = 105 AND price = 99"), 1);
    assert.equal(await n("SELECT count(*) AS n FROM raw.product_variations WHERE product_id = 116 AND stock_status = 'outofstock' AND stock_quantity = 0"), 1);
    assert.equal(await n('SELECT count(*) AS n FROM raw.refunds'), 26);
    assert.equal(await n("SELECT count(*) AS n FROM raw.customers WHERE role <> 'customer'"), 0);
    const orderPages = requests.filter((r) => r.path === '/wp-json/wc/v3/orders' && r.query.get('orderby') === 'modified');
    assert.ok(orderPages.some((r) => r.query.get('page') === '4'), 'orders were paged');
    assert.ok(orderPages.every((r) => r.query.get('per_page') === '100' && r.query.get('order') === 'asc' && r.query.get('dates_are_gmt') === 'true' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d$/.test(r.query.get('modified_after'))));
    assert.ok(requests.every((r) => !r.query.has('consumer_secret')), 'the secret stays out of the address');
  },
});
