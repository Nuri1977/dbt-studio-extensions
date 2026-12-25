'use strict';
// Recorded Lemon Squeezy API for the tests, written by hand in the shape of
// Lemon Squeezy's API reference (docs.lemonsqueezy.com/api); NOT captured
// from a real store. Every name in it is made up; amounts are in cents.
//
// "Authorization: Bearer <key>" with "Accept: application/vnd.api+json".
// JSON:API: { data: [{ type, id, attributes }], links: { next } }.
// page[size] is at most 100, page[number] counts from 1. Errors are
// { errors: [{ status, title, detail }] }; one 429 on the way.

const ORIGIN = 'https://api.lemonsqueezy.com';
const KEY = 'ls_recorded_key';
const HOUR = 3600000;
const DAY = 24 * HOUR;
const iso = (t) => new Date(t).toISOString();

const createLemonSqueezyApi = () => {
  let calls = 0;
  const MIDNIGHT = Math.floor(Date.now() / DAY) * DAY;
  const row = (type, id, attributes) => ({ type, id: String(id), attributes, relationships: {}, links: { self: `${ORIGIN}/v1/${type}/${id}` } });
  const times = (t) => ({ test_mode: false, created_at: iso(t), updated_at: iso(t + HOUR) });
  const stores = [row('stores', 1, { name: 'Hippo Fonts', slug: 'hippo-fonts', domain: 'hippo-fonts.lemonsqueezy.com', url: 'https://hippo-fonts.lemonsqueezy.com', plan: 'fresh', country: 'US', currency: 'USD', total_sales: 220, total_revenue: 990000, thirty_day_sales: 70, thirty_day_revenue: 315000, created_at: iso(MIDNIGHT - 400 * DAY), updated_at: iso(MIDNIGHT - DAY) })];
  const products = Array.from({ length: 3 }, (_, k) => row('products', 10 + k, { store_id: 1, name: `Font ${k}`, slug: `font-${k}`, status: 'published', price: 4500, price_formatted: '$45.00', from_price: null, to_price: null, pay_what_you_want: false, buy_now_url: `https://hippo-fonts.lemonsqueezy.com/checkout/buy/${k}`, ...times(MIDNIGHT - 300 * DAY) }));
  const variants = Array.from({ length: 4 }, (_, k) => row('variants', 20 + k, { product_id: 10 + (k % 3), name: k === 3 ? 'Studio plan' : 'Default', slug: `v-${k}`, status: 'published', price: k === 3 ? 900 : 4500, is_subscription: k === 3, interval: k === 3 ? 'month' : null, interval_count: k === 3 ? 1 : null, has_free_trial: false, trial_interval: 'day', trial_interval_count: 30, has_license_keys: true, sort: k, ...times(MIDNIGHT - 300 * DAY) }));
  const customers = Array.from({ length: 150 }, (_, k) => row('customers', 1000 + k, { store_id: 1, name: `Designer ${k}`, email: `designer${k}@mail.example`, status: 'subscribed', city: null, region: null, country: 'US', total_revenue_currency: 4500, mrr: k % 10 ? 0 : 900, ...times(MIDNIGHT - (150 - k) * 12 * HOUR) }));
  const order = (k) => row('orders', 5000 + k, { store_id: 1, customer_id: 1000 + (k % 150), identifier: `uuid-${k}`, order_number: k + 1, user_name: `Designer ${k % 150}`, user_email: `designer${k % 150}@mail.example`, currency: 'USD', currency_rate: 1, subtotal: 4500, discount_total: 0, tax: 0, total: 4500, subtotal_usd: 4500, total_usd: 4500, tax_name: null, tax_rate: 0, status: k % 25 === 3 ? 'refunded' : 'paid', refunded: k % 25 === 3, refunded_at: k % 25 === 3 ? iso(MIDNIGHT - DAY) : null, first_order_item: { product_id: 10 + (k % 3), variant_id: 20 + (k % 3) }, ...times(MIDNIGHT - (220 - k) * 9 * HOUR) });
  const orders = Array.from({ length: 220 }, (_, k) => order(k));
  const items = orders.map((o, k) => row('order-items', 7000 + k, { order_id: 5000 + k, product_id: 10 + (k % 3), variant_id: 20 + (k % 3), product_name: `Font ${k % 3}`, variant_name: 'Default', price: 4500, quantity: 1, ...times(Date.parse(o.attributes.created_at)) }));
  const subscriptions = Array.from({ length: 15 }, (_, k) => row('subscriptions', 300 + k, { store_id: 1, customer_id: 1000 + k * 10, order_id: 5000 + k, order_item_id: 7000 + k, product_id: 10, variant_id: 23, product_name: 'Font 0', variant_name: 'Studio plan', user_name: `Designer ${k * 10}`, user_email: `designer${k * 10}@mail.example`, status: k % 5 ? 'active' : 'cancelled', cancelled: k % 5 === 0, pause: null, billing_anchor: 12, card_brand: 'visa', trial_ends_at: null, renews_at: iso(MIDNIGHT + 12 * DAY), ends_at: k % 5 ? null : iso(MIDNIGHT + 12 * DAY), ...times(MIDNIGHT - 90 * DAY) }));
  const invoices = Array.from({ length: 45 }, (_, k) => row('subscription-invoices', 400 + k, { store_id: 1, subscription_id: 300 + (k % 15), customer_id: 1000 + (k % 15) * 10, billing_reason: k < 15 ? 'initial' : 'renewal', status: 'paid', currency: 'USD', subtotal: 900, discount_total: 0, tax: 0, total: 900, total_usd: 900, refunded: false, refunded_at: null, ...times(MIDNIGHT - (90 - k * 2) * DAY) }));
  const discounts = [row('discounts', 60, { store_id: 1, name: 'Launch', code: 'LAUNCH20', amount: 20, amount_type: 'percent', is_limited_to_products: false, is_limited_redemptions: true, max_redemptions: 100, starts_at: null, expires_at: iso(MIDNIGHT + 30 * DAY), duration: 'once', status: 'published', ...times(MIDNIGHT - 60 * DAY) })];
  const licenseKeys = Array.from({ length: 30 }, (_, k) => row('license-keys', 800 + k, { store_id: 1, customer_id: 1000 + k, order_id: 5000 + k, order_item_id: 7000 + k, product_id: 10 + (k % 3), key_short: `XXXX-${1000 + k}`, activation_limit: 5, instances_count: k % 5, disabled: false, status: 'active', expires_at: null, ...times(MIDNIGHT - (100 - k) * DAY) }));

  const handler = (req) => {
    if (req.headers.authorization !== `Bearer ${KEY}`) return { status: 401, json: { jsonapi: { version: '1.0' }, errors: [{ status: '401', title: 'Unauthorized', detail: 'Unauthenticated.' }] } };
    if (req.headers.accept !== 'application/vnd.api+json') return { status: 406, json: { errors: [{ status: '406', title: 'Not Acceptable' }] } };
    calls += 1;
    if (calls === 3) return { status: 429, headers: { 'retry-after': '1' }, json: { errors: [{ status: '429', title: 'Too Many Requests' }] } };
    if (req.path === '/v1/users/me') return { json: { data: { type: 'users', id: '1', attributes: { name: 'Owner', email: 'owner@hippo-fonts.example' } } } };
    const route = { '/v1/stores': stores, '/v1/products': products, '/v1/variants': variants, '/v1/customers': customers, '/v1/orders': orders, '/v1/order-items': items, '/v1/subscriptions': subscriptions, '/v1/subscription-invoices': invoices, '/v1/discounts': discounts, '/v1/license-keys': licenseKeys }[req.path];
    if (!route) return { status: 404, json: { errors: [{ status: '404', title: 'Not Found' }] } };
    const size = Number(req.query.get('page[size]') || 10);
    if (size > 100) return { status: 400, json: { errors: [{ status: '400', title: 'Bad Request', detail: 'page[size] must be between 1 and 100' }] } };
    const page = Number(req.query.get('page[number]') || 1);
    const last = Math.max(1, Math.ceil(route.length / size));
    const next = new URLSearchParams(req.query);
    next.set('page[number]', String(page + 1));
    return { json: { meta: { page: { currentPage: page, lastPage: last, perPage: size, total: route.length } }, links: { next: page < last ? `${ORIGIN}${req.path}?${next}` : undefined }, data: route.slice((page - 1) * size, page * size) } };
  };

  return {
    key: KEY,
    handler,
    // A new order comes in, with its item.
    advance: () => {
      orders.push(order(220));
      items.push(row('order-items', 7220, { order_id: 5220, product_id: 11, variant_id: 21, product_name: 'Font 1', variant_name: 'Default', price: 4500, quantity: 1, ...times(MIDNIGHT + HOUR) }));
    },
  };
};

module.exports = { createLemonSqueezyApi, ORIGIN };
