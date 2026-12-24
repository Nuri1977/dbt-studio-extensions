'use strict';
// End to end against a recorded PrestaShop webservice (tests/recorded/
// prestashopApi.js, sample data written by hand in the shape of PrestaShop's
// developer documentation, not captured from a real shop): check, discover,
// a first sync of every stream into a DuckDB warehouse (with one rate limit
// answer on the way), then new and changed data and an incremental sync.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createPrestashopApi, ORIGIN, ROOT, KEY } = require('./recorded/prestashopApi');
const connector = require('../main');

const api = createPrestashopApi();
// A shop in a folder, typed without https:// and with the /api path; the key
// pasted with spaces around it; the shop's clock in Paris, English names.
const config = { shop_url: 'shop.example.com/boutique/api/', api_key: ` ${KEY} `, time_zone: 'Europe/Paris', start_date: '2025-01-01', language_id: 1, key_in_query: false };
const WRONG = 'WRONGPRESTASHOPWEBSERVICEKEY0000';

runRecordedApiSuite({
  name: 'PrestaShop',
  type: 'source-prestashop',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config,
  badConfig: { ...config, api_key: WRONG },
  badMessage: /PrestaShop \(shop\.example\.com\) refused the webservice key \(Authentification key is not active\)/,
  streams: ['orders', 'order_details', 'order_histories', 'order_states', 'customers', 'addresses', 'products', 'combinations', 'categories', 'carts', 'stock_availables', 'manufacturers', 'carriers', 'currencies'],
  // The incremental streams: what changed on or after the start date
  // (2025-01-01 in the shop's clock) of 640 orders, 1,323 status changes,
  // 420 customers, 470 addresses, 260 products, 35 categories, 900 carts and
  // 12 manufacturers; the rest whole: 1,279 order lines, 14 order statuses,
  // 600 combinations, 860 stock rows, 6 carriers and 3 currencies.
  first: { orders: 588, order_details: 1279, order_histories: 1213, order_states: 14, customers: 347, addresses: 406, products: 229, combinations: 600, categories: 15, carts: 855, stock_availables: 860, manufacturers: 4, carriers: 6, currencies: 3 },
  // Incremental streams: the record at the saved cursor, read again (the
  // date filter includes its ends), and what is new or changed: 3 new orders
  // and 2 that moved on (5 refunded, 10 canceled); 7 status changes of the
  // new orders and the 2 moves; 2 new customers and one with a new email; 2
  // new addresses; 2 repriced products and a new one; a category switched
  // off; 4 new carts; no manufacturer. Full refresh streams again in full
  // (6 new order lines, a new product's stock row).
  second: { orders: 6, order_details: 1285, order_histories: 10, order_states: 14, customers: 4, addresses: 3, products: 4, combinations: 600, categories: 2, carts: 5, stock_availables: 861, manufacturers: 1, carriers: 6, currencies: 3 },
  after: async ({ n, warehouse, requests }) => {
    const basic = (key) => `Basic ${Buffer.from(`${key}:`).toString('base64')}`;
    assert.ok(requests.every((r) => r.headers.authorization === basic(KEY) || r.headers.authorization === basic(WRONG)), 'the key, trimmed, as the Basic user name with an empty password');
    assert.equal(requests.filter((r) => r.headers.authorization === basic(WRONG)).length, 1, 'only the refused check has the wrong key');
    assert.ok(requests.every((r) => r.path.startsWith(`${ROOT}/`) && r.query.get('output_format') === 'JSON' && !r.query.has('ws_key')), 'the webservice in the shop\'s folder, JSON, no key in the address');

    // Orders: 588 from the first sync, 3 new, and orders 5 and 10, changed
    // before the start date and now moved on.
    assert.equal(await n('SELECT count(*) AS n FROM raw.orders'), 593);
    const [o] = await warehouse("SELECT reference, current_state::INTEGER AS state, valid, payment, module, total_products, total_paid, total_shipping, id_customer::INTEGER AS customer, json_array_length(order_rows)::INTEGER AS lines, date_add::VARCHAR AS added, invoice_date::VARCHAR AS invoiced, delivery_date IS NULL AS not_shipped, typeof(date_upd) AS ty FROM raw.orders WHERE id = 101");
    assert.deepEqual(o, { reference: 'ORD000101', state: 2, valid: true, payment: 'Payments by check', module: 'ps_checkpayment', total_products: 571.7, total_paid: 686.04, total_shipping: 0, customer: 101, lines: 2, added: '2025-01-28 16:00:00+00', invoiced: '2025-01-28 18:00:00+00', not_shipped: true, ty: 'TIMESTAMP WITH TIME ZONE' });
    const [moved] = await warehouse('SELECT current_state::INTEGER AS state, date_upd::VARCHAR AS upd FROM raw.orders WHERE id = 5');
    assert.deepEqual(moved, { state: 7, upd: '2026-02-02 17:00:00+00' }, 'refunded at 18:00 in Paris, 17:00 UTC');
    assert.equal(await n('SELECT count(*) AS n FROM raw.orders WHERE NOT valid'), await n("SELECT count(*) AS n FROM raw.orders WHERE current_state IN (1, 6, 7, 10)"), 'orders not paid are awaiting payment, canceled or (order 5) refunded before it was paid');

    assert.equal(await n('SELECT count(*) AS n FROM raw.order_details'), 1285);
    assert.equal(await n('SELECT count(*) AS n FROM raw.order_details WHERE id_order = 101'), 2);
    const [line] = await warehouse('SELECT product_id::INTEGER AS product, product_quantity::INTEGER AS qty, unit_price_tax_excl, total_price_tax_incl, download_deadline IS NULL AS no_deadline FROM raw.order_details WHERE id_order = 101 ORDER BY id DESC LIMIT 1');
    assert.deepEqual(line, { product: 182, qty: 2, unit_price_tax_excl: 190.9, total_price_tax_incl: 458.16, no_deadline: true });

    assert.equal(await n('SELECT count(*) AS n FROM raw.order_histories'), 1213 + 9);
    assert.equal(await n('SELECT count(*) AS n FROM raw.order_histories WHERE id_order = 5'), 1, 'only the refund of order 5 is after the start date');
    const [st] = await warehouse('SELECT name, paid, shipped, logable, module_name, template FROM raw.order_states WHERE id = 4');
    assert.deepEqual(st, { name: 'Shipped', paid: true, shipped: true, logable: true, module_name: '', template: 'shipped' });

    assert.equal(await n('SELECT count(*) AS n FROM raw.customers'), 349);
    const [c] = await warehouse("SELECT email, firstname, lastname, newsletter, is_guest, birthday::VARCHAR AS birthday, group_ids->>0 AS grp, date_upd::VARCHAR AS upd FROM raw.customers WHERE id = 101");
    assert.deepEqual(c, { email: 'new-address@example.com', firstname: 'Léa', lastname: 'Martin', newsletter: false, is_guest: false, birthday: null, grp: '3', upd: '2026-02-02 11:00:00+00' });
    assert.equal(await n('SELECT count(*) AS n FROM raw.addresses'), 408);

    // Products: 229, the new one and product 8, changed before the start date
    // and now repriced. A summer time (Paris is UTC+2 then), the name in English, a
    // threshold left empty, an empty date as null.
    assert.equal(await n('SELECT count(*) AS n FROM raw.products'), 231);
    const [p] = await warehouse("SELECT name, link_rewrite, type, price, active, ean13, low_stock_threshold, available_date, category_ids->>1 AS category, date_upd::VARCHAR AS upd FROM raw.products WHERE id = 101");
    assert.deepEqual(p, { name: 'Printed shirt 101', link_rewrite: 'shirt-101', type: 'combinations', price: 109.9, active: true, ean13: '3760000000100', low_stock_threshold: null, available_date: null, category: '13', upd: '2025-07-04 07:00:00+00' });
    assert.equal((await warehouse('SELECT price FROM raw.products WHERE id = 9'))[0].price, 22.9, 'repriced');
    const [combo] = await warehouse('SELECT id_product::INTEGER AS product, default_on, json_array_length(option_value_ids)::INTEGER AS options FROM raw.combinations WHERE id = 1');
    assert.deepEqual(combo, { product: 1, default_on: true, options: 2 });
    assert.equal(await n('SELECT count(*) AS n FROM raw.combinations WHERE default_on IS NULL'), 470, 'PrestaShop sends no default_on but on the default combination');

    assert.equal(await n('SELECT count(*) AS n FROM raw.categories'), 16);
    assert.equal((await warehouse('SELECT active FROM raw.categories WHERE id = 7'))[0].active, false, 'switched off');
    assert.equal(await n('SELECT count(*) AS n FROM raw.carts'), 859);
    assert.equal((await warehouse('SELECT quantity::INTEGER AS q FROM raw.stock_availables WHERE id = 1'))[0].q, 3);
    const [car] = await warehouse("SELECT name, delay, url, is_free, deleted FROM raw.carriers WHERE id = 3");
    assert.deepEqual(car, { name: 'Colissimo', delay: '2 to 3 days', url: 'https://www.laposte.fr/outils/suivre-vos-envois?code=@', is_free: false, deleted: false });
    const [cur] = await warehouse("SELECT iso_code, symbol, conversion_rate, active FROM raw.currencies WHERE id = 3");
    assert.deepEqual(cur, { iso_code: 'GBP', symbol: '£', conversion_rate: 0.846, active: false });

    const lists = requests.filter((r) => r.path !== `${ROOT}/`);
    assert.ok(lists.every((r) => r.query.get('display') === 'full' && r.query.get('language') === '1' && !r.query.has('id_shop') && /^\d+,100$/.test(r.query.get('limit'))), 'every field, English, the default shop, 100 a page');
    const orders = lists.filter((r) => r.path === `${ROOT}/orders`);
    assert.deepEqual(orders.slice(0, 3).map((r) => r.query.get('limit')), ['0,100', '100,100', '200,100'], 'paged by offset');
    assert.ok(orders.every((r) => r.query.get('date') === '1' && r.query.get('sort') === '[date_upd_ASC,id_ASC]'), 'date=1 to filter and sort on date_upd');
    assert.match(orders[0].query.get('filter[date_upd]'), /^\[2025-01-01 00:00:00,\d{4}-\d\d-\d\d \d\d:\d\d:\d\d\]$/, 'from the start date, in the shop\'s clock');
    assert.match(orders[orders.length - 1].query.get('filter[date_upd]'), /^\[2025-12-09 03:00:00,/, 'the second sync from the saved cursor, back in the shop\'s clock');
    const histories = lists.filter((r) => r.path === `${ROOT}/order_histories`);
    assert.ok(histories.every((r) => r.query.get('sort') === '[date_add_ASC,id_ASC]' && r.query.has('filter[date_add]')));
    const plain = lists.filter((r) => r.path === `${ROOT}/order_details`);
    assert.ok(plain.every((r) => r.query.get('sort') === '[id_ASC]' && !r.query.has('date')), 'full refresh streams by id, no date filter');
    const again = lists.filter((r, i) => i > 0 && r.path === lists[i - 1].path && String(r.query) === String(lists[i - 1].query));
    assert.equal(again.length, 1, 'the request answered 429 was sent again');
  },
});
