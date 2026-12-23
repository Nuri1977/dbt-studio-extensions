'use strict';
// Recorded BigCommerce REST Management API for the tests, written from
// BigCommerce's own API reference, in the shapes it documents. It was NOT
// captured from a real store: every record below is sample data.
//
// https://api.bigcommerce.com/stores/{store_hash}, signed in with the
// X-Auth-Token header (a store-level API account's access token).
//
// v3 (catalog products, variants, category trees' categories, brands,
// customers, newsletter subscribers): { data: [...], meta: { pagination:
// { total, count, per_page, current_page, total_pages, links: { previous,
// current, next } } } }, read with page and limit (at most 250). Filters
// date_modified:min (a day or an ISO time; records changed at or after it),
// sort and direction as each list allows (products and subscribers:
// sort=date_modified&direction=asc; customers: sort=date_modified:asc). Times
// are ISO 8601 with an offset.
//
// v2 (orders, an order's products, coupons): a bare JSON array, page and
// limit; an empty page answers 204 No Content with no body. Orders filter on
// min_date_modified (RFC 2822 or ISO 8601) and sort=date_modified:asc. v2
// times are RFC 2822 ("Wed, 01 Jan 2025 00:00:00 +0000") and amounts are text
// with four decimals ("336.3200").
//
// Errors: v3 a JSON object { status, title, type }, a 401 as plain text; v2
// a list [{ status, message }]. One 429 with the X-Rate-Limit headers.

const STORE = 'rec0store';
const TOKEN = 'recorded-bigcommerce-token';
const MIN = 60 * 1000;
const HOUR = 60 * MIN;
const T0 = Date.parse('2025-01-01T00:00:00Z');
const OLD = Date.parse('2024-03-01T00:00:00Z');

const iso = (ms) => new Date(ms).toISOString().replace('.000Z', '+00:00');
const rfc = (ms) => new Date(ms).toUTCString().replace('GMT', '+0000');
const money = (n) => n.toFixed(4);

const createBigCommerceApi = () => {
  let data;
  let calls = 0;

  const product = (k, at, extra = {}) => ({
    id: 100 + k,
    name: `Product ${k}`,
    type: k % 10 === 0 ? 'digital' : 'physical',
    sku: `SKU-${k}`,
    description: `<p>Product ${k}</p>`,
    weight: k % 10 === 0 ? 0 : 1.5,
    width: 10,
    depth: 5,
    height: 3,
    price: 20 + (k % 7) * 5,
    cost_price: 10,
    retail_price: 0,
    sale_price: k % 9 === 0 ? 15 : 0,
    map_price: 0,
    tax_class_id: 0,
    product_tax_code: '',
    calculated_price: k % 9 === 0 ? 15 : 20 + (k % 7) * 5,
    categories: [1 + (k % 40)],
    brand_id: 1 + (k % 15),
    option_set_id: null,
    inventory_level: 50 + (k % 20),
    inventory_warning_level: 5,
    inventory_tracking: k % 4 ? 'product' : 'none',
    total_sold: k * 2,
    fixed_cost_shipping_price: 0,
    is_free_shipping: k % 8 === 0,
    is_visible: k % 25 !== 0,
    is_featured: k % 30 === 0,
    upc: '',
    mpn: '',
    gtin: '',
    view_count: k * 7,
    availability: 'available',
    condition: 'New',
    date_created: iso(at - 24 * HOUR),
    date_modified: iso(at),
    base_variant_id: 1000 + k,
    custom_url: { url: `/product-${k}/`, is_customized: false },
    custom_fields: k % 5 === 0 ? [{ id: k, name: 'Material', value: 'Cotton' }] : [],
    ...extra,
  });

  const customer = (k, at, extra = {}) => ({
    id: 1 + k,
    email: `shopper${k}@example.com`,
    first_name: 'Shopper',
    last_name: String(k),
    company: k % 4 ? '' : `Company ${k}`,
    phone: '',
    registration_ip_address: '',
    notes: '',
    tax_exempt_category: '',
    customer_group_id: k % 6 === 0 ? 2 : 0,
    date_created: iso(at - 2 * HOUR),
    date_modified: iso(at),
    address_count: 1,
    attribute_count: 0,
    authentication: { force_password_reset: false },
    accepts_product_review_abandoned_cart_emails: k % 3 === 0,
    origin_channel_id: 1,
    channel_ids: [1],
    store_credit_amounts: [{ amount: k % 17 === 0 ? 10 : 0 }],
    ...extra,
  });

  const subscriber = (k, at) => ({
    id: 1 + k,
    email: `reader${k}@example.com`,
    first_name: 'Reader',
    last_name: String(k),
    source: ['storefront', 'order', 'custom'][k % 3],
    order_id: k % 3 === 1 ? 5000 + k : null,
    channel_id: 1,
    consents: k % 7 === 0 ? [] : ['marketing_newsletter'],
    date_created: iso(at),
    date_modified: iso(at),
  });

  const lines = (orderId) => Array.from({ length: 1 + (orderId % 3) }, (_, j) => {
    const price = 20 + ((orderId + j) % 7) * 5;
    const qty = 1 + (j % 2);
    return {
      id: orderId * 10 + j,
      order_id: orderId,
      product_id: 100 + ((orderId + j) % 600),
      variant_id: 1000 + ((orderId + j) % 600),
      order_address_id: orderId,
      order_pickup_method_id: 0,
      name: `Product ${(orderId + j) % 600}`,
      name_customer: `Product ${(orderId + j) % 600}`,
      name_merchant: `Product ${(orderId + j) % 600}`,
      sku: `SKU-${(orderId + j) % 600}`,
      upc: '',
      type: 'physical',
      base_price: money(price),
      price_ex_tax: money(price),
      price_inc_tax: money(price * 1.1),
      price_tax: money(price * 0.1),
      base_total: money(price * qty),
      total_ex_tax: money(price * qty),
      total_inc_tax: money(price * qty * 1.1),
      total_tax: money(price * qty * 0.1),
      weight: '1.5000',
      quantity: qty,
      base_cost_price: '10.0000',
      cost_price_inc_tax: '10.0000',
      cost_price_ex_tax: '10.0000',
      cost_price_tax: '0.0000',
      is_refunded: false,
      quantity_refunded: 0,
      refund_amount: '0.0000',
      quantity_shipped: 0,
      is_bundled_product: false,
      parent_order_product_id: null,
      discounted_total_inc_tax: money(price * qty * 1.1),
      brand: `Brand ${1 + (orderId % 15)}`,
      product_options: j === 1 ? [{ id: orderId, option_id: 3, order_product_id: orderId * 10 + j, product_option_id: 3, display_name: 'Size', display_value: 'L', value: '7', type: 'Multiple choice', name: 'Size' }] : [],
      applied_discounts: [],
      configurable_fields: [],
    };
  });

  const order = (k, at, extra = {}) => {
    const id = 5000 + k;
    const sub = lines(id).reduce((s, l) => s + Number(l.total_ex_tax), 0);
    const tax = Math.round(sub * 10) / 100;
    const shipped = k % 3 === 0;
    return {
      id,
      customer_id: k % 5 === 0 ? 0 : 1 + (k % 500),
      date_created: rfc(at - 30 * MIN),
      date_modified: rfc(at),
      date_shipped: shipped ? rfc(at) : '',
      status_id: shipped ? 2 : 11,
      status: shipped ? 'Shipped' : 'Awaiting Fulfillment',
      custom_status: shipped ? 'Shipped' : 'Awaiting Fulfillment',
      subtotal_ex_tax: money(sub),
      subtotal_inc_tax: money(sub + tax),
      subtotal_tax: money(tax),
      base_shipping_cost: '5.0000',
      shipping_cost_ex_tax: '5.0000',
      shipping_cost_inc_tax: '5.0000',
      shipping_cost_tax: '0.0000',
      total_ex_tax: money(sub + 5),
      total_inc_tax: money(sub + tax + 5),
      total_tax: money(tax),
      items_total: lines(id).reduce((s, l) => s + l.quantity, 0),
      items_shipped: shipped ? lines(id).reduce((s, l) => s + l.quantity, 0) : 0,
      payment_method: 'Credit Card',
      payment_provider_id: `pi_rec_${id}`,
      payment_status: k % 11 === 0 ? 'authorized' : 'captured',
      refunded_amount: '0.0000',
      order_is_digital: false,
      store_credit_amount: '0.0000',
      gift_certificate_amount: '0.0000',
      ip_address: '192.0.2.10',
      geoip_country: 'North Macedonia',
      geoip_country_iso2: 'MK',
      currency_id: 1,
      currency_code: 'USD',
      currency_exchange_rate: '1.0000000000',
      default_currency_id: 1,
      default_currency_code: 'USD',
      staff_notes: '',
      customer_message: k % 13 === 0 ? 'Please gift wrap' : '',
      discount_amount: '0.0000',
      coupon_discount: k % 8 === 0 ? '2.0000' : '0.0000',
      shipping_address_count: 1,
      is_deleted: false,
      is_tax_inclusive_pricing: false,
      is_email_opt_in: k % 2 === 0,
      order_source: 'www',
      channel_id: 1,
      external_source: null,
      external_id: null,
      billing_address: { first_name: 'Shopper', last_name: String(k % 500), street_1: `${k} Main St`, city: 'Skopje', zip: '1000', country: 'North Macedonia', country_iso2: 'MK', email: `shopper${k % 500}@example.com`, form_fields: [] },
      products: { url: `https://api.bigcommerce.com/stores/${STORE}/v2/orders/${id}/products`, resource: `/orders/${id}/products` },
      shipping_addresses: { url: `https://api.bigcommerce.com/stores/${STORE}/v2/orders/${id}/shipping_addresses`, resource: `/orders/${id}/shipping_addresses` },
      coupons: { url: `https://api.bigcommerce.com/stores/${STORE}/v2/orders/${id}/coupons`, resource: `/orders/${id}/coupons` },
      ...extra,
    };
  };

  const build = () => {
    // 620 products: 20 last changed in 2024 (before the start date), 600
    // every 12 hours from January 2025.
    const products = [];
    for (let k = 0; k < 20; k += 1) products.push(product(600 + k, OLD + k * 24 * HOUR));
    for (let k = 0; k < 600; k += 1) products.push(product(k, T0 + k * 12 * HOUR + 3 * MIN));
    // 900 variants: one base variant per product for 600 of them, and 300
    // size variants.
    const variants = Array.from({ length: 900 }, (_, k) => ({
      id: 1000 + k,
      product_id: 100 + (k % 600),
      sku: k < 600 ? `SKU-${k}` : `SKU-${k % 600}-L`,
      sku_id: k < 600 ? null : 2000 + k,
      price: k < 600 ? null : 25,
      calculated_price: 20 + (k % 7) * 5,
      sale_price: null,
      retail_price: null,
      map_price: null,
      weight: null,
      width: null,
      height: null,
      depth: null,
      is_free_shipping: false,
      fixed_cost_shipping_price: null,
      purchasing_disabled: k % 50 === 0,
      purchasing_disabled_message: k % 50 === 0 ? 'Back soon' : '',
      image_url: '',
      cost_price: 10,
      upc: '',
      mpn: '',
      gtin: '',
      inventory_level: 10 + (k % 30),
      inventory_warning_level: 2,
      bin_picking_number: '',
      option_values: k < 600 ? [] : [{ id: 7, label: 'L', option_id: 3, option_display_name: 'Size' }],
    }));
    const categories = Array.from({ length: 40 }, (_, k) => ({
      category_id: 1 + k,
      category_uuid: `00000000-0000-4000-8000-${String(1 + k).padStart(12, '0')}`,
      parent_id: k < 8 ? 0 : 1 + (k % 8),
      tree_id: 1,
      name: `Category ${1 + k}`,
      description: `<p>Category ${1 + k}</p>`,
      views: k * 11,
      sort_order: k,
      page_title: '',
      meta_keywords: [],
      meta_description: '',
      layout_file: 'category.html',
      image_url: '',
      is_visible: k !== 39,
      search_keywords: '',
      default_product_sort: 'use_store_settings',
      url: { path: `/category-${1 + k}/`, is_customized: false },
    }));
    const brands = Array.from({ length: 15 }, (_, k) => ({ id: 1 + k, name: `Brand ${1 + k}`, page_title: `Brand ${1 + k}`, meta_keywords: ['brand'], meta_description: '', search_keywords: '', image_url: '', custom_url: { url: `/brands/brand-${1 + k}.html`, is_customized: false } }));
    // 520 customers: 20 last changed in 2024, 500 every 14 hours.
    const customers = [];
    for (let k = 0; k < 20; k += 1) customers.push(customer(500 + k, OLD + k * 24 * HOUR));
    for (let k = 0; k < 500; k += 1) customers.push(customer(k, T0 + k * 14 * HOUR + 7 * MIN));
    const subscribers = Array.from({ length: 300 }, (_, k) => subscriber(k, T0 + k * 20 * HOUR + 9 * MIN));
    // 160 orders: 10 last changed in 2024, 150 every 48 hours.
    const orders = [];
    for (let k = 0; k < 10; k += 1) orders.push(order(390 + k, OLD + k * 24 * HOUR));
    for (let k = 0; k < 150; k += 1) orders.push(order(k, T0 + k * 48 * HOUR + 11 * MIN));
    // 250 coupons: exactly one full page, so the second page is empty (204).
    const coupons = Array.from({ length: 250 }, (_, k) => ({
      id: 1 + k,
      name: `Coupon ${1 + k}`,
      type: ['per_item_discount', 'per_total_discount', 'shipping_discount', 'free_shipping', 'percentage_discount', 'promotion'][k % 6],
      amount: k % 6 === 5 ? '0.0000' : money(5 + (k % 10)),
      min_purchase: money(k % 4 ? 0 : 50),
      expires: k % 3 ? '' : rfc(T0 + 400 * 24 * HOUR),
      enabled: k % 9 !== 0,
      code: `CODE${1 + k}`,
      applies_to: { entity: 'categories', ids: [0] },
      num_uses: k % 20,
      max_uses: k % 2 ? 0 : 100,
      max_uses_per_customer: 1,
      restricted_to: k % 6 === 5 ? null : { countries: 'MK' },
      shipping_methods: null,
      date_created: rfc(T0 + k * HOUR),
    }));
    data = { products, variants, categories, brands, customers, subscribers, orders, coupons };
  };
  build();

  const v3error = (status, title) => ({ status, json: { status, title, type: '/api-docs/getting-started/api-status-codes' } });
  const v2error = (status, message) => ({ status, json: [{ status, message }] });

  // Reads page and limit; null when a value is wrong.
  const paging = (req) => {
    const limit = Number(req.query.get('limit') || 50);
    const page = Number(req.query.get('page') || 1);
    if (!Number.isInteger(limit) || limit < 1 || limit > 250 || !Number.isInteger(page) || page < 1) return null;
    return { limit, page };
  };

  const v3list = (rows, req, { sorts = [], sortParam = 'split' } = {}) => {
    const p = paging(req);
    if (!p) return v3error(422, 'The limit must be between 1 and 250.');
    let list = rows;
    const min = req.query.get('date_modified:min');
    if (min !== null) {
      if (!/^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2})?(Z|[+-]\d{2}:\d{2})?)?$/.test(min) || !Number.isFinite(Date.parse(min))) return v3error(422, 'The filter date_modified:min is not a valid date.');
      list = list.filter((r) => Date.parse(r.date_modified) >= Date.parse(min));
    }
    const sort = req.query.get('sort');
    if (sort !== null) {
      let field = sort;
      let dir = req.query.get('direction') || 'asc';
      if (sortParam === 'colon') [field, dir] = sort.split(':');
      if (!sorts.includes(field) || !['asc', 'desc'].includes(dir)) return v3error(422, `Invalid sort ${sort}.`);
      list = [...list].sort((a, b) => Date.parse(a[field]) - Date.parse(b[field]) || a.id - b.id);
      if (dir === 'desc') list.reverse();
    }
    const total = list.length;
    const totalPages = Math.max(1, Math.ceil(total / p.limit));
    const page = list.slice((p.page - 1) * p.limit, p.page * p.limit);
    const links = { current: `?page=${p.page}&limit=${p.limit}` };
    if (p.page > 1) links.previous = `?page=${p.page - 1}&limit=${p.limit}`;
    if (p.page < totalPages) links.next = `?page=${p.page + 1}&limit=${p.limit}`;
    return { json: { data: page, meta: { pagination: { total, count: page.length, per_page: p.limit, current_page: p.page, total_pages: totalPages, links } } } };
  };

  const v2list = (rows, req) => {
    const p = paging(req);
    if (!p) return v2error(400, 'The field \'limit\' is invalid.');
    const page = rows.slice((p.page - 1) * p.limit, p.page * p.limit);
    if (!page.length) return { status: 204, text: '' };
    return { json: page };
  };

  const v2orders = (req) => {
    let list = data.orders;
    const min = req.query.get('min_date_modified');
    if (min !== null) {
      if (!Number.isFinite(Date.parse(min))) return v2error(400, 'The field \'min_date_modified\' is invalid.');
      list = list.filter((o) => Date.parse(o.date_modified) >= Date.parse(min));
    }
    const sort = req.query.get('sort');
    if (sort !== null) {
      const [field, dir = 'asc'] = sort.split(':');
      if (!['id', 'customer_id', 'date_created', 'date_modified', 'status_id', 'channel_id', 'external_id'].includes(field) || !['asc', 'desc'].includes(dir)) return v2error(400, 'The field \'sort\' is invalid.');
      list = [...list].sort((a, b) => (field.startsWith('date_') ? Date.parse(a[field]) - Date.parse(b[field]) : a[field] - b[field]) || a.id - b.id);
      if (dir === 'desc') list.reverse();
    } else list = [...list].sort((a, b) => a.id - b.id);
    return v2list(list, req);
  };

  const handler = (req) => {
    const prefix = `/stores/${STORE}`;
    if (!req.path.startsWith(`${prefix}/`)) return { status: 404, text: 'Store not found' };
    const p = req.path.slice(prefix.length);
    const v2 = p.startsWith('/v2/');
    if (req.headers['x-auth-token'] !== TOKEN) return v2 ? v2error(401, 'No auth token was provided or the token is invalid.') : { status: 401, text: 'Unauthorized: the access token is not valid' };
    calls += 1;
    if (calls === 5) return { status: 429, headers: { 'x-rate-limit-time-reset-ms': '20', 'x-rate-limit-time-window-ms': '30000', 'x-rate-limit-requests-quota': '150', 'x-rate-limit-requests-left': '0' }, json: { status: 429, title: 'Too many requests', type: '/api-docs/getting-started/api-status-codes' } };
    if (req.method !== 'GET') return v3error(405, 'Method not allowed');
    if (p === '/v3/catalog/products') return v3list(data.products, req, { sorts: ['id', 'name', 'sku', 'price', 'total_sold', 'date_modified', 'date_last_imported', 'inventory_level', 'is_visible'] });
    if (p === '/v3/catalog/variants') return v3list(data.variants, req);
    if (p === '/v3/catalog/trees/categories') return v3list(data.categories, req);
    if (p === '/v3/catalog/brands') return v3list(data.brands, req, { sorts: ['name'] });
    if (p === '/v3/customers') return v3list(data.customers, req, { sorts: ['date_created', 'date_modified', 'last_name'], sortParam: 'colon' });
    if (p === '/v3/customers/subscribers') return v3list(data.subscribers, req, { sorts: ['id', 'email', 'first_name', 'last_name', 'source', 'order_id', 'date_created', 'date_modified'] });
    if (p === '/v2/orders') return v2orders(req);
    if (p === '/v2/coupons') return v2list(data.coupons, req);
    const m = /^\/v2\/orders\/(\d+)\/products$/.exec(p);
    if (m) {
      const o = data.orders.find((x) => x.id === Number(m[1]));
      if (!o) return v2error(404, 'The requested resource was not found.');
      return v2list(lines(o.id), req);
    }
    return v3error(404, 'The route is not found, check the URL');
  };

  return {
    store: STORE,
    token: TOKEN,
    handler,
    reset: build,
    // Three new products and one with a new price; two new customers and one
    // with a new company; one new subscriber; two new orders and one shipped.
    advance: () => {
      const now = Date.now();
      for (let k = 0; k < 3; k += 1) data.products.push(product(700 + k, now - 30 * MIN + k * MIN));
      Object.assign(data.products.find((x) => x.id === 110), { price: 99, calculated_price: 99, date_modified: iso(now - 20 * MIN) });
      for (let k = 0; k < 2; k += 1) data.customers.push(customer(800 + k, now - 25 * MIN + k * MIN));
      Object.assign(data.customers.find((x) => x.id === 11), { company: 'Changed Co', date_modified: iso(now - 15 * MIN) });
      data.subscribers.push(subscriber(400, now - 10 * MIN));
      data.orders.push(order(900, now - 40 * MIN), order(901, now - 35 * MIN));
      Object.assign(data.orders.find((x) => x.id === 5004), { status_id: 2, status: 'Shipped', custom_status: 'Shipped', date_shipped: rfc(now - 12 * MIN), date_modified: rfc(now - 12 * MIN) });
    },
  };
};

module.exports = { createBigCommerceApi };
