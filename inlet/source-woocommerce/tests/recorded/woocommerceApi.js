'use strict';
// Recorded WooCommerce REST API (wp-json/wc/v3) for the tests: a store with
// orders and their line items, simple and variable products with
// variations, product categories, customers (and a few users with other
// roles), coupons and refunds, in the shape of WooCommerce's REST API
// reference. Served the way the endpoints answer: plain JSON lists, page and
// per_page (at most 100, as in every WordPress REST list), X-WP-Total,
// X-WP-TotalPages and a Link header, orderby and order, modified_after and
// after with dates_are_gmt, status and role, dates without a zone (the site's
// own time, and the _gmt fields in UTC), the consumer key and secret as HTTP
// Basic or as query parameters, refused credentials as WooCommerce's JSON
// 401, and one 429 from the web host. Not captured from a real store.

const KEY = 'recorded-woocommerce-key';
const SECRET = 'recorded-woocommerce-secret';
const STORE = 'https://shop.example.com';
const BASE = '/wp-json/wc/v3';
const T0 = Date.parse('2025-01-01T00:00:00Z');
const MIN = 60000;
const DAY = 1440 * MIN;
// WordPress dates: no zone; the site runs at UTC+1.
const gmt = (ms) => new Date(ms).toISOString().slice(0, 19);
const local = (ms) => gmt(ms + 60 * MIN);
const money = (n) => n.toFixed(2);
const dates = (prefix, ms) => ({ [`${prefix}`]: ms === null ? null : local(ms), [`${prefix}_gmt`]: ms === null ? null : gmt(ms) });

const CATEGORIES = ['Uncategorized', 'Clothing', 'Tshirts', 'Hoodies', 'Accessories', 'Hats', 'Bags', 'Music', 'Albums', 'Singles', 'Decor', 'Posters'];
const STATUSES = ['completed', 'processing', 'completed', 'on-hold', 'completed', 'cancelled', 'pending', 'completed', 'refunded', 'failed'];
const COUNTRIES = ['US', 'DE', 'GB', 'MK', 'FR', 'NL'];

const fail = (status, code, message, extra = {}) => ({ status, json: { code, message, data: { status, ...extra } } });

const createWooCommerceApi = () => {
  let products;
  let categories;
  let customers;
  let orders;
  let coupons;
  let refunds;
  let calls = 0;
  let nextId = 1000;

  const address = (k, withEmail) => ({ first_name: `First${k}`, last_name: `Last${k}`, company: k % 9 ? '' : `Company ${k}`, address_1: `${k} Market Street`, address_2: '', city: ['San Francisco', 'Berlin', 'London', 'Skopje', 'Paris', 'Utrecht'][k % 6], state: k % 6 ? '' : 'CA', postcode: String(10000 + k), country: COUNTRIES[k % 6], ...(withEmail ? { email: `customer${k}@example.com`, phone: `(555) 555-${String(k).padStart(4, '0')}` } : {}) });

  const product = (k, at) => {
    const variable = k % 8 === 0;
    const price = 10 + (k % 17) * 2.5;
    return { id: 100 + k, name: `Product ${k}`, slug: `product-${k}`, permalink: `${STORE}/product/product-${k}/`, ...dates('date_created', at), ...dates('date_modified', at + k * 37 * MIN), type: variable ? 'variable' : 'simple', status: k % 15 === 14 ? 'draft' : 'publish', featured: k % 10 === 0, catalog_visibility: 'visible', description: `<p>About product ${k}.</p>`, short_description: '', sku: `SKU-${k}`, price: money(price), regular_price: variable ? '' : money(price), sale_price: k % 6 === 0 && !variable ? money(price - 2) : '', on_sale: k % 6 === 0 && !variable, purchasable: true, total_sales: (k * 7) % 50, virtual: k % 11 === 0, downloadable: false, tax_status: 'taxable', tax_class: '', manage_stock: k % 3 === 0, stock_quantity: k % 3 === 0 ? 5 + k : null, stock_status: k % 13 === 12 ? 'outofstock' : 'instock', backorders: 'no', weight: k % 2 ? '0.5' : '', dimensions: { length: '', width: '', height: '' }, shipping_class: '', average_rating: money((k % 5) + 0.5), rating_count: k % 4, parent_id: 0, categories: [{ id: 15 + (k % CATEGORIES.length), name: CATEGORIES[k % CATEGORIES.length], slug: CATEGORIES[k % CATEGORIES.length].toLowerCase() }], tags: k % 4 ? [] : [{ id: 40, name: 'new', slug: 'new' }], images: [], attributes: variable ? [{ id: 1, name: 'Size', position: 0, visible: true, variation: true, options: ['S', 'M', 'L'] }] : [], variations: [], menu_order: 0, meta_data: [], _variations: [] };
  };
  const variation = (p, j, at) => ({ id: 2000 + p.id * 10 + j, ...dates('date_created', at), ...dates('date_modified', at + j * MIN), description: '', permalink: `${p.permalink}?attribute_size=${'SML'[j]}`, sku: `${p.sku}-${'SML'[j]}`, price: money(20 + j * 2), regular_price: money(20 + j * 2), sale_price: '', on_sale: false, status: 'publish', purchasable: true, virtual: false, downloadable: false, tax_status: 'taxable', tax_class: '', manage_stock: true, stock_quantity: 3 + j, stock_status: 'instock', backorders: 'no', weight: '0.4', dimensions: { length: '', width: '', height: '' }, shipping_class: '', image: null, attributes: [{ id: 1, name: 'Size', option: 'SML'[j] }], menu_order: j, meta_data: [] });

  const order = (k, at, modifiedAt) => {
    nextId += 1;
    const n = (k % 3) + 1;
    const line_items = Array.from({ length: n }, (_, j) => {
      const p = products[(k + j) % products.length];
      const quantity = (j % 2) + 1;
      const price = Number(p.price) || 20;
      return { id: 5000 + k * 10 + j, name: p.name, product_id: p.id, variation_id: p.type === 'variable' ? 2000 + p.id * 10 : 0, quantity, tax_class: '', subtotal: money(price * quantity), subtotal_tax: money(price * quantity * 0.1), total: money(price * quantity), total_tax: money(price * quantity * 0.1), taxes: [{ id: 75, total: money(price * quantity * 0.1), subtotal: money(price * quantity * 0.1) }], meta_data: [], sku: p.sku, global_unique_id: '', price, image: { id: 0, src: '' }, parent_name: null };
    });
    const items = line_items.reduce((s, li) => s + Number(li.total), 0);
    const tax = line_items.reduce((s, li) => s + Number(li.total_tax), 0);
    const status = STATUSES[k % STATUSES.length];
    const customerId = k % 4 === 3 ? 0 : 1 + (k % 130);
    return { id: 700 + k, parent_id: 0, status, currency: 'USD', version: '9.6.0', prices_include_tax: false, ...dates('date_created', at), ...dates('date_modified', modifiedAt), discount_total: k % 10 === 4 ? '5.00' : '0.00', discount_tax: '0.00', shipping_total: '10.00', shipping_tax: '0.00', cart_tax: money(tax), total: money(items + tax + 10 - (k % 10 === 4 ? 5 : 0)), total_tax: money(tax), customer_id: customerId, order_key: `wc_order_recorded${k}`, billing: address(k, true), shipping: address(k, false), payment_method: k % 2 ? 'stripe' : 'bacs', payment_method_title: k % 2 ? 'Credit card' : 'Direct bank transfer', transaction_id: k % 2 ? `txn_${k}` : '', customer_ip_address: '', customer_user_agent: '', created_via: k % 5 ? 'checkout' : 'admin', customer_note: k % 12 ? '' : 'Please gift wrap.', ...dates('date_completed', status === 'completed' ? modifiedAt : null), ...dates('date_paid', ['completed', 'processing', 'refunded'].includes(status) ? at + 2 * MIN : null), cart_hash: '', number: String(700 + k), meta_data: [], line_items, tax_lines: [{ id: 318, rate_code: 'US-CA-STATE TAX', rate_id: 75, label: 'State Tax', compound: false, tax_total: money(tax), shipping_tax_total: '0.00', meta_data: [] }], shipping_lines: [{ id: 317, method_title: 'Flat Rate', method_id: 'flat_rate', total: '10.00', total_tax: '0.00', taxes: [], meta_data: [] }], fee_lines: [], coupon_lines: k % 10 === 4 ? [{ id: 9000 + k, code: 'save5', discount: '5.00', discount_tax: '0.00', meta_data: [] }] : [], refunds: [], payment_url: `${STORE}/checkout/order-pay/${700 + k}/`, currency_symbol: '$' };
  };
  const refund = (o, k, at) => {
    const r = { id: 8000 + k, parent_id: o.id, ...dates('date_created', at), amount: money(5 + (k % 4) * 2.5), reason: k % 3 ? 'Damaged item' : '', refunded_by: 1, refunded_payment: k % 2 === 0, meta_data: [], line_items: [] };
    o.refunds.push({ id: r.id, reason: r.reason, total: `-${r.amount}` });
    return r;
  };

  const build = () => {
    nextId = 1000;
    categories = CATEGORIES.map((name, k) => ({ id: 15 + k, name, slug: name.toLowerCase(), parent: [2, 3].includes(k) ? 16 : [5, 6].includes(k) ? 19 : 0, description: '', display: 'default', image: k % 4 ? null : { id: 300 + k, src: `${STORE}/wp-content/uploads/cat-${k}.jpg`, name: `cat-${k}`, alt: '' }, menu_order: k, count: 0 }));
    products = Array.from({ length: 60 }, (_, k) => product(k, T0 + k * DAY + 60 * MIN));
    for (const p of products) {
      if (p.type !== 'variable') continue; // eslint-disable-line no-continue
      p._variations = [0, 1, 2].map((j) => variation(p, j, T0 + (p.id - 100) * DAY + 3 * DAY));
      p.variations = p._variations.map((v) => v.id);
    }
    for (const c of categories) c.count = products.filter((p) => p.categories[0].id === c.id && p.status === 'publish').length;
    customers = Array.from({ length: 134 }, (_, k) => {
      const id = k + 1;
      const role = k < 130 ? 'customer' : ['administrator', 'shop_manager', 'subscriber', 'subscriber'][k - 130];
      const at = T0 - 200 * DAY + k * DAY;
      return { id, ...dates('date_created', at), ...dates('date_modified', at + 5 * DAY), email: `customer${id}@example.com`, first_name: `First${id}`, last_name: `Last${id}`, role, username: `customer${id}`, billing: address(id, true), shipping: address(id, false), is_paying_customer: id % 3 !== 0, avatar_url: 'https://secure.gravatar.com/avatar/0?s=96&d=mm&r=g', meta_data: [] };
    });
    // 20 orders before 2025, then 340 from 1 Jan 2025, about every 12 hours.
    orders = Array.from({ length: 360 }, (_, k) => {
      const at = T0 + (k - 20) * 720 * MIN;
      return order(k, at, at + 30 * MIN + (k % 7) * MIN);
    });
    coupons = Array.from({ length: 15 }, (_, k) => ({ id: 600 + k, code: k ? `promo${k}` : 'save5', amount: k % 3 ? '10' : '5.00', status: 'publish', ...dates('date_created', T0 + k * 9 * DAY), ...dates('date_modified', T0 + k * 9 * DAY + 3600000), discount_type: ['fixed_cart', 'percent', 'fixed_product'][k % 3], description: `Promotion ${k}`, ...dates('date_expires', k % 4 ? null : T0 + 400 * DAY), usage_count: k * 3, individual_use: k % 2 === 0, product_ids: k % 5 ? [] : [101, 102], excluded_product_ids: [], usage_limit: k % 3 ? null : 100, usage_limit_per_user: k % 2 ? 1 : null, limit_usage_to_x_items: null, free_shipping: k === 7, product_categories: [], excluded_product_categories: [], exclude_sale_items: false, minimum_amount: k % 4 ? '0.00' : '50.00', maximum_amount: '0.00', email_restrictions: [], used_by: [], meta_data: [] }));
    // 24 refunds, one every 7 days.
    refunds = Array.from({ length: 24 }, (_, k) => refund(orders[30 + k * 13], k, T0 + 10 * DAY + k * 7 * DAY));
  };
  build();

  // Filters, sort and pages of a list the way WooCommerce does.
  const list = (req, rows, { dateField, modifiedField }) => {
    const q = req.query;
    const perPage = Number(q.get('per_page') || 10);
    const page = Number(q.get('page') || 1);
    if (!(perPage >= 1 && perPage <= 100)) return fail(400, 'rest_invalid_param', 'Invalid parameter(s): per_page', { params: { per_page: 'per_page must be between 1 (inclusive) and 100 (inclusive)' } });
    const gmtDates = ['true', '1'].includes(q.get('dates_are_gmt'));
    const parse = (name) => {
      const v = q.get(name);
      if (!v) return null;
      if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/.test(v)) return { bad: name };
      return Date.parse(`${v}Z`) - (gmtDates ? 0 : 60 * MIN);
    };
    const modifiedAfter = parse('modified_after');
    const after = parse('after');
    for (const p of [modifiedAfter, after]) if (p && p.bad) return fail(400, 'rest_invalid_param', `Invalid parameter(s): ${p.bad}`, { params: { [p.bad]: 'Invalid date.' } });
    const t = (row, field) => Date.parse(`${row[`${field}_gmt`]}Z`);
    let out = rows;
    if (modifiedAfter !== null) out = out.filter((r) => t(r, modifiedField) > modifiedAfter);
    if (after !== null) out = out.filter((r) => t(r, dateField) > after);
    const orderby = q.get('orderby') || 'date';
    const key = { date: (r) => t(r, dateField), modified: (r) => t(r, modifiedField), id: (r) => r.id, name: (r) => r.name }[orderby];
    if (!key) return fail(400, 'rest_invalid_param', 'Invalid parameter(s): orderby', { params: { orderby: `orderby is not one of date, modified, id, include, title, slug.` } });
    const dir = (q.get('order') || 'desc') === 'asc' ? 1 : -1;
    out = out.slice().sort((a, b) => (key(a) < key(b) ? -dir : key(a) > key(b) ? dir : (a.id - b.id) * dir));
    const pages = Math.ceil(out.length / perPage);
    const pageUrl = (n) => {
      const u = new URL(`${STORE}${req.path}`);
      for (const [k, v] of q) u.searchParams.set(k, v);
      u.searchParams.set('page', String(n));
      return u.toString();
    };
    const links = [];
    if (page > 1) links.push(`<${pageUrl(page - 1)}>; rel="prev"`);
    if (page < pages) links.push(`<${pageUrl(page + 1)}>; rel="next"`);
    return { headers: { 'x-wp-total': String(out.length), 'x-wp-totalpages': String(pages), ...(links.length ? { link: links.join(', ') } : {}) }, json: out.slice((page - 1) * perPage, page * perPage).map(({ _variations, ...rest }) => rest) };
  };

  const signedIn = (req) => {
    const basic = `Basic ${Buffer.from(`${KEY}:${SECRET}`).toString('base64')}`;
    if (req.headers.authorization) return req.headers.authorization === basic ? true : 'secret';
    const key = req.query.get('consumer_key');
    if (!key) return 'missing';
    return key === KEY && req.query.get('consumer_secret') === SECRET ? true : key === KEY ? 'secret' : 'key';
  };

  const handler = (req) => {
    if (!req.path.startsWith(BASE)) return { status: 404, text: '<html><body>Page not found</body></html>' };
    const who = signedIn(req);
    if (who === 'missing') return fail(401, 'woocommerce_rest_cannot_view', 'Sorry, you cannot list resources.');
    if (who === 'key') return fail(401, 'woocommerce_rest_authentication_error', 'Consumer key is invalid.');
    if (who === 'secret') return fail(401, 'woocommerce_rest_authentication_error', 'Consumer secret is invalid.');
    calls += 1;
    if (calls === 4) return { status: 429, headers: { 'retry-after': '1' }, text: 'Too Many Requests' };
    const path = req.path.slice(BASE.length);
    const statusAny = (rows) => {
      const s = req.query.get('status') || 'any';
      return s === 'any' ? rows : rows.filter((r) => s.split(',').includes(r.status));
    };
    if (path === '/orders') return list(req, statusAny(orders), { dateField: 'date_created', modifiedField: 'date_modified' });
    if (path === '/products') return list(req, statusAny(products), { dateField: 'date_created', modifiedField: 'date_modified' });
    const v = /^\/products\/(\d+)\/variations$/.exec(path);
    if (v) {
      const p = products.find((x) => x.id === Number(v[1]));
      if (!p) return fail(404, 'woocommerce_rest_product_invalid_id', 'Invalid ID.');
      return list(req, statusAny(p._variations), { dateField: 'date_created', modifiedField: 'date_modified' });
    }
    if (path === '/products/categories') return list(req, categories, { dateField: 'date_created', modifiedField: 'date_modified' });
    if (path === '/customers') {
      const role = req.query.get('role') || 'customer';
      return list(req, role === 'all' ? customers : customers.filter((c) => c.role === role), { dateField: 'date_created', modifiedField: 'date_modified' });
    }
    if (path === '/coupons') return list(req, coupons, { dateField: 'date_created', modifiedField: 'date_modified' });
    if (path === '/refunds') return list(req, refunds, { dateField: 'date_created', modifiedField: 'date_created' });
    return fail(404, 'rest_no_route', 'No route was found matching the URL and request method.');
  };

  return {
    key: KEY,
    secret: SECRET,
    store: STORE,
    handler,
    reset: build,
    // 3 new orders, 2 orders completed (and refunded in part), one product
    // repriced, one variation out of stock, one new coupon, one new customer.
    advance: () => {
      const now = Date.now() - 10 * MIN;
      for (let k = 0; k < 3; k += 1) orders.push(order(400 + k * 3, now + k * MIN, now + k * MIN + 30000));
      for (const [i, o] of [orders[100], orders[200]].entries()) {
        o.status = 'completed';
        Object.assign(o, dates('date_modified', now + 5 * MIN + i * 1000), dates('date_completed', now + 5 * MIN + i * 1000));
        refunds.push(refund(o, 100 + i, now + 6 * MIN + i * 1000));
      }
      Object.assign(products[5], { price: '99.00', regular_price: '99.00' }, dates('date_modified', now + 7 * MIN));
      const vr = products[16]._variations[1];
      Object.assign(vr, { stock_quantity: 0, stock_status: 'outofstock' }, dates('date_modified', now + 8 * MIN));
      coupons.push({ ...coupons[1], id: 699, code: 'winter', ...dates('date_created', now), ...dates('date_modified', now) });
      customers.push({ ...customers[0], id: 500, email: 'customer500@example.com', username: 'customer500', ...dates('date_created', now), ...dates('date_modified', now) });
    },
  };
};

module.exports = { createWooCommerceApi };
