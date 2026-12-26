'use strict';
// Recorded Polar API (v1) for the tests, written by hand in the shape of
// Polar's API reference (docs.polar.sh/api-reference); NOT captured from a
// real organization. Every name in it is made up.
//
// Bearer organization access token. Lists answer { items, pagination:
// { total_count, max_page } } and take page (from 1) and limit (100 at
// most). A refused token answers { error, error_description }; one 429.

const ORIGIN = 'https://api.polar.sh';
const AUTH = 'Bearer polar_oat_recorded';
const DAY = 24 * 3600 * 1000;

const createPolarApi = () => {
  let calls = 0;
  const T0 = Date.now() - 90 * DAY;
  const iso = (t) => new Date(t).toISOString();
  const org = 'org_1';
  const products = [
    { id: 'prod_1', name: 'Pro plan', description: 'Monthly access', is_recurring: true, recurring_interval: 'month', is_archived: false, organization_id: org, prices: [{ id: 'price_1', amount_type: 'fixed', price_amount: 1500, price_currency: 'usd' }], metadata: {}, created_at: iso(T0), modified_at: null },
    { id: 'prod_2', name: 'E-book', description: null, is_recurring: false, recurring_interval: null, is_archived: true, organization_id: org, prices: [{ id: 'price_2', amount_type: 'fixed', price_amount: 900, price_currency: 'usd' }], metadata: { sku: 'eb-1' }, created_at: iso(T0 + DAY), modified_at: iso(T0 + 2 * DAY) },
  ];
  const customers = Array.from({ length: 140 }, (_, k) => ({ id: `cus_${k}`, email: `buyer${k}@example.org`, name: `Buyer ${k}`, external_id: k % 2 ? null : `u${k}`, email_verified: true, billing_address: { country: 'US' }, metadata: {}, organization_id: org, created_at: iso(T0 + k * 3600000), modified_at: null }));
  const orders = [];
  const add = (k) => orders.push({ id: `ord_${k}`, status: k % 20 ? 'paid' : 'refunded', paid: true, billing_reason: k % 2 ? 'subscription_cycle' : 'purchase', subtotal_amount: 1500, discount_amount: 0, net_amount: 1500, tax_amount: 0, total_amount: 1500, refunded_amount: k % 20 ? 0 : 1500, currency: 'usd', customer_id: `cus_${k % 140}`, product_id: k % 2 ? 'prod_1' : 'prod_2', subscription_id: k % 2 ? `sub_${k % 5}` : null, discount_id: null, metadata: {}, created_at: iso(T0 + k * 3600000), modified_at: null });
  for (let k = 0; k < 230; k += 1) add(k);
  const subs = Array.from({ length: 5 }, (_, k) => ({ id: `sub_${k}`, status: k === 4 ? 'canceled' : 'active', amount: 1500, currency: 'usd', recurring_interval: 'month', cancel_at_period_end: false, customer_id: `cus_${k}`, product_id: 'prod_1', discount_id: null, current_period_start: iso(T0 + 60 * DAY), current_period_end: iso(T0 + 90 * DAY), started_at: iso(T0), canceled_at: k === 4 ? iso(T0 + 30 * DAY) : null, ended_at: null, metadata: {}, created_at: iso(T0), modified_at: null }));
  const page = (rows, q) => {
    const limit = Math.min(Number(q.get('limit') || 10), 100);
    const p = Number(q.get('page') || 1);
    return { json: { items: rows.slice((p - 1) * limit, p * limit), pagination: { total_count: rows.length, max_page: Math.max(1, Math.ceil(rows.length / limit)) } } };
  };
  const handler = (req) => {
    if (req.headers.authorization !== AUTH) return { status: 401, json: { error: 'invalid_token', error_description: 'The access token provided is expired, revoked, malformed, or invalid for other reasons.' } };
    calls += 1;
    if (calls === 3) return { status: 429, headers: { 'retry-after': '1' }, json: { detail: 'Too many requests' } };
    if (req.path === '/v1/products/') return page(products, req.query);
    if (req.path === '/v1/customers/') return page(customers, req.query);
    if (req.path === '/v1/orders/') return page(orders, req.query);
    if (req.path === '/v1/subscriptions/') return page(subs, req.query);
    return { status: 404, json: { detail: 'Not Found' } };
  };
  return { handler, advance: () => add(230) };
};

module.exports = { createPolarApi, ORIGIN };
