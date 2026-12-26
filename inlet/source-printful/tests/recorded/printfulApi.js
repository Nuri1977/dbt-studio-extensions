'use strict';
// Recorded Printful REST API for the tests, written by hand in the shape of
// Printful's API reference (developers.printful.com); NOT captured from a real
// store. Every name in it is made up.
//
// Bearer token (an X-PF-Store-Id header for account-level tokens). Answers
// are { code, result, paging: { total, offset, limit } }; lists take offset
// and limit (100 at most). Times are Unix seconds. Errors are
// { code, result, error: { reason, message } }; one 429.

const ORIGIN = 'https://api.printful.com';
const TOKEN = 'printful_recorded_token';
const HOUR = 3600;
const now = () => Math.floor(Date.now() / 1000);

const createPrintfulApi = () => {
  let calls = 0;
  const T0 = now() - 30 * 24 * HOUR;
  const orders = [];
  const add = (k) => orders.push({ id: 7000 + k, external_id: `#${1000 + k}`, store: 42, status: k % 6 ? 'fulfilled' : 'pending', shipping: 'STANDARD', shipping_service_name: 'Flat rate', recipient: { name: `Buyer ${k}`, country_code: k % 2 ? 'US' : 'DE' }, items: [{ id: k, quantity: 1, sync_variant_id: 55 }], costs: { currency: 'USD', subtotal: '10.00', total: '15.50' }, retail_costs: { currency: 'USD', total: '29.00' }, shipments: [], created: T0 + k * HOUR, updated: T0 + k * HOUR });
  for (let k = 0; k < 205; k += 1) add(k);
  const products = [0, 1, 2].map((k) => ({ id: 300 + k, external_id: `sp-${k}`, name: `Shirt ${k}`, variants: 4, synced: k === 2 ? 3 : 4, thumbnail_url: `https://files.printful.example/${k}.png`, is_ignored: false }));
  const page = (rows, q) => {
    const limit = Math.min(Number(q.get('limit') || 20), 100);
    const offset = Number(q.get('offset') || 0);
    return { json: { code: 200, result: rows.slice(offset, offset + limit), paging: { total: rows.length, offset, limit } } };
  };
  const handler = (req) => {
    if (req.headers.authorization !== `Bearer ${TOKEN}`) return { status: 401, json: { code: 401, result: 'Malformed token', error: { reason: 'Unauthorized', message: 'Malformed token' } } };
    calls += 1;
    if (calls === 3) return { status: 429, headers: { 'retry-after': '1' }, json: { code: 429, result: 'Too many requests', error: { reason: 'TooManyRequests', message: 'Too many requests' } } };
    if (req.path === '/store') return { json: { code: 200, result: { id: 42, name: 'Acme Shirts', type: 'shopify' } } };
    if (req.path === '/orders') return page(orders, req.query);
    if (req.path === '/store/products') return page(products, req.query);
    return { status: 404, json: { code: 404, result: 'Not found', error: { reason: 'NotFound', message: 'Not found' } } };
  };
  return { token: TOKEN, handler, advance: () => add(205) };
};

module.exports = { createPrintfulApi, ORIGIN };
