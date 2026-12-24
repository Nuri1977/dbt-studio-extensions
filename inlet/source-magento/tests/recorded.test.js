'use strict';
// End to end against recorded Magento REST responses
// (tests/recorded/magentoApi.js, sample data written by hand in the shape of
// Adobe's REST reference, not captured from a real store): check, discover,
// a first sync of every stream into a DuckDB warehouse (with one rate limit
// answer on the way), then new and changed data and an incremental sync.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createMagentoApi } = require('./recorded/magentoApi');
const connector = require('../main');

const api = createMagentoApi();
// The address pasted with a REST path and spaces, the token with spaces.
const config = { store_url: ' https://shop.example.com/rest/default/V1/ ', access_token: ` ${api.token} `, store_code: 'default', start_date: '2025-01-01', page_size: 100, include_inventory_sources: true };
const STREAMS = ['orders', 'invoices', 'credit_memos', 'shipments', 'customers', 'products', 'categories', 'customer_groups', 'websites', 'store_views', 'cms_pages', 'cms_blocks', 'inventory_sources', 'sales_rules', 'coupons'];

runRecordedApiSuite({
  name: 'Magento',
  type: 'source-magento',
  connector,
  api: { origins: { [api.origin]: api.handler }, advance: api.advance },
  config,
  badConfig: { ...config, access_token: 'wrong' },
  badMessage: /Magento \(https:\/\/shop\.example\.com\) refused the access token \(The consumer isn't authorized to access Magento_Backend::store\.\)/,
  streams: STREAMS,
  // Orders, invoices, credit memos, shipments, customers and products changed
  // since the start date (20, 21, 2, 15, 314 and 16 are older); the rest
  // whole. 300 coupons fill exactly three pages, so paging stops by
  // total_count and does not read Magento's repeated last page.
  first: { orders: 620, invoices: 539, credit_memos: 44, shipments: 414, customers: 116, products: 364, categories: 42, customer_groups: 4, websites: 2, store_views: 3, cms_pages: 14, cms_blocks: 23, inventory_sources: 3, sales_rules: 9, coupons: 300 },
  // Incremental streams: the record at the saved cursor (updated_at gteq),
  // read again, and what is new or changed; the rest again in full (a new
  // category, CMS page, cart price rule and two coupons).
  second: { orders: 5, invoices: 3, credit_memos: 2, shipments: 2, customers: 4, products: 4, categories: 43, customer_groups: 4, websites: 2, store_views: 3, cms_pages: 15, cms_blocks: 23, inventory_sources: 3, sales_rules: 10, coupons: 302 },
  after: async ({ n, warehouse, requests }) => {
    assert.equal(api.limited(), 1, 'one 429 on the way, retried');
    assert.ok(requests.every((r) => r.path.startsWith('/rest/default/V1/')), 'the pasted REST path is dropped and the store code used');
    assert.ok(requests.every((r) => r.headers.authorization === `Bearer ${api.token}` || r.headers.authorization === 'Bearer wrong'), 'the token on every request, trimmed');

    assert.equal(await n('SELECT count(*) AS n FROM raw.orders'), 623);
    const [o] = await warehouse("SELECT increment_id, state, status, store_id::INTEGER AS store_id, customer_email, customer_is_guest, payment_method, grand_total, shipping_address->>'city' AS city, items->0->>'sku' AS sku, created_at::VARCHAR AS created, typeof(updated_at) AS ty FROM raw.orders WHERE entity_id = 50");
    assert.deepEqual(o, { increment_id: '000000050', state: 'processing', status: 'processing', store_id: 1, customer_email: 'customer49@example.com', customer_is_guest: false, payment_method: 'banktransfer', grand_total: 105.06, city: 'Bitola', sku: 'MB-0050', created: '2025-01-13 12:00:49+00', ty: 'TIMESTAMP WITH TIME ZONE' });
    assert.equal(await n('SELECT count(*) AS n FROM raw.orders WHERE customer_is_guest AND customer_id IS NULL'), 70);
    const [refunded] = await warehouse('SELECT status, total_refunded = grand_total AS full FROM raw.orders WHERE entity_id = 101');
    assert.deepEqual(refunded, { status: 'closed', full: true }, 'the changed order was read again');
    assert.equal(await n("SELECT count(*) AS n FROM raw.orders WHERE updated_at < TIMESTAMPTZ '2025-01-01 00:00:00+00'"), 0, 'nothing older than the start date');

    const [i] = await warehouse("SELECT order_id::INTEGER AS order_id, state::INTEGER AS state, transaction_id, items->0->>'sku' AS sku FROM raw.invoices WHERE entity_id = 26");
    assert.deepEqual(i, { order_id: 26, state: 2, transaction_id: 'BT-0000026', sku: 'MB-0026' });
    assert.equal(await n('SELECT count(*) AS n FROM raw.credit_memos WHERE order_id = 101'), 1);
    const [s] = await warehouse("SELECT tracks->0->>'track_number' AS track, tracks->0->>'carrier_code' AS carrier, email_sent FROM raw.shipments WHERE entity_id = 33");
    assert.deepEqual(s, { track: '1Z000000000033', carrier: 'ups', email_sent: true });

    const [c] = await warehouse("SELECT email, group_id::INTEGER AS group_id, dob::VARCHAR AS dob, addresses->0->>'city' AS city, extension_attributes->>'is_subscribed' AS subscribed FROM raw.customers WHERE id = 13");
    assert.deepEqual(c, { email: 'customer12@example.com', group_id: 2, dob: '1982-04-15', city: 'Skopje', subscribed: 'true' });
    const [p] = await warehouse("SELECT sku, type_id, price, status::INTEGER AS status, category_ids->>0 AS cat, website_ids->>0 AS site, qty::INTEGER AS qty, is_in_stock, custom_attributes->1->>'value' AS url_key FROM raw.products WHERE id = 6");
    assert.deepEqual(p, { sku: 'MB-0006', type_id: 'simple', price: 99.5, status: 1, cat: '8', site: '1', qty: 15, is_in_stock: true, url_key: 'product-6' });
    assert.equal(await n("SELECT count(*) AS n FROM raw.products WHERE type_id = 'configurable'"), 20);

    const [cat] = await warehouse('SELECT parent_id::INTEGER AS parent_id, level::INTEGER AS level, path, is_active FROM raw.categories WHERE id = 10');
    assert.deepEqual(cat, { parent_id: 9, level: 3, path: '1/2/9/10', is_active: true });
    assert.equal((await warehouse('SELECT code FROM raw.customer_groups WHERE id = 0'))[0].code, 'NOT LOGGED IN');
    assert.equal(await n('SELECT count(*) AS n FROM raw.store_views WHERE NOT is_active'), 1);
    assert.equal((await warehouse("SELECT name FROM raw.websites WHERE code = 'base'"))[0].name, 'Main Website');
    assert.equal(await n('SELECT count(*) AS n FROM raw.cms_pages WHERE NOT active'), 2);
    const [src] = await warehouse("SELECT name, enabled, latitude, carrier_links->0->>'carrier_code' AS carrier FROM raw.inventory_sources WHERE source_code = 'skopje_wh'");
    assert.deepEqual(src, { name: 'Skopje warehouse', enabled: true, latitude: 41.9981, carrier: 'flatrate' });
    const [rule] = await warehouse("SELECT coupon_type, use_auto_generation, simple_action, from_date::VARCHAR AS from_date, customer_group_ids->>1 AS g FROM raw.sales_rules WHERE rule_id = 3");
    assert.deepEqual(rule, { coupon_type: 'AUTO', use_auto_generation: true, simple_action: 'buy_x_get_y', from_date: '2025-01-01', g: '2' });
    assert.equal(await n('SELECT count(*) AS n FROM raw.coupons WHERE rule_id = 3'), 298);
    assert.equal((await warehouse('SELECT code FROM raw.coupons WHERE coupon_id = 1'))[0].code, 'WELCOME10');

    const orders = requests.filter((r) => r.path === '/rest/default/V1/orders');
    const q = (r, k) => r.query.get(`searchCriteria[${k}]`);
    assert.deepEqual(orders.slice(0, 3).map((r) => [q(r, 'currentPage'), q(r, 'pageSize')]), [['1', '100'], ['2', '100'], ['3', '100']], 'orders paged from page 1');
    assert.equal(q(orders[0], 'filter_groups][0][filters][0][field'), 'updated_at');
    assert.equal(q(orders[0], 'filter_groups][0][filters][0][value'), '2025-01-01 00:00:00', 'from the start date, in Magento\'s own UTC format');
    assert.equal(q(orders[0], 'filter_groups][0][filters][0][condition_type'), 'gteq');
    assert.deepEqual([q(orders[0], 'sortOrders][0][field'), q(orders[0], 'sortOrders][0][direction'), q(orders[0], 'sortOrders][1][field')], ['updated_at', 'ASC', 'entity_id']);
    const last = orders[orders.length - 1];
    assert.match(q(last, 'filter_groups][0][filters][0][value'), /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/, 'the incremental sync filters from the saved cursor');
    const coupons = requests.filter((r) => r.path === '/rest/default/V1/coupons/search');
    assert.deepEqual(coupons.map((r) => q(r, 'currentPage')), ['1', '2', '3', '1', '2', '3', '4'], 'stopped by total_count: 300 coupons, then 302');
    assert.ok(requests.some((r) => r.path === '/rest/default/V1/categories/list' && q(r, 'filter_groups][0][filters][0][field') === null), 'full refresh streams send no filter');
  },
});
