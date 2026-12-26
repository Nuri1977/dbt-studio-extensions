'use strict';
// Recorded Big Cartel API (v1, JSON:API) for the tests, written by hand in
// the shape of Big Cartel's API documentation (developers.bigcartel.com/api/v1);
// NOT captured from a real store. Every name in it is made up.
//
// Bearer token, Accept: application/vnd.api+json and a User-Agent. Lists
// answer { data: [{ id, type, attributes, relationships }], meta: { count },
// links } and take page[limit] (100 at most) and page[offset]; orders take
// sort and filter[updated_at][from]. Errors are { errors: [{ title, detail }] };
// one 429.

const ORIGIN = 'https://api.bigcartel.com';
const TOKEN = 'bc_recorded_token';
const HOUR = 3600000;
const iso = (t) => new Date(t).toISOString();
const B = '/v1/accounts/4242';

const createBigCartelApi = () => {
  let calls = 0;
  let now = Date.now();
  const T0 = now - 30 * 24 * HOUR;
  const orders = [];
  const add = (k, at) => orders.push({ id: `ORD${1000 + k}`, type: 'orders', attributes: { item_count: (k % 3) + 1, item_total: 20 + k, discount_total: 0, shipping_total: 5, tax_total: 2.5, total: 27.5 + k, customer_first_name: 'Dana', customer_last_name: `Moss${k}`, customer_email: `buyer${k}@mail.example`, customer_phone_number: null, shipping_status: k % 4 ? 'shipped' : 'unshipped', payment_status: 'completed', created_at: iso(T0 + k * HOUR), updated_at: iso(at ?? T0 + k * HOUR), completed_at: iso(T0 + k * HOUR) }, relationships: { currency: { data: { id: 'USD', type: 'currency' } }, shipping_address_country: { data: { id: 'US', type: 'countries' } } } });
  for (let k = 0; k < 215; k += 1) add(k);
  const products = [{ id: '77', type: 'products', attributes: { name: 'Tote bag', permalink: 'tote-bag', status: 'active', description: 'Canvas', default_price: 20, on_sale: false, position: 1, url: '/product/tote-bag', created_at: iso(T0), updated_at: iso(T0) }, relationships: { options: { data: [{ id: '901', type: 'product_options' }] }, categories: { data: [{ id: '5', type: 'categories' }] } } }];
  const categories = [{ id: '5', type: 'categories', attributes: { name: 'Bags', permalink: 'bags', position: 1 } }];
  const list = (rows, req, sortable) => {
    const q = req.query;
    const from = q.get('filter[updated_at][from]');
    let out = from ? rows.filter((r) => Date.parse(r.attributes.updated_at) >= Date.parse(from)) : rows;
    if (sortable && q.get('sort') === 'updated_at') out = [...out].sort((x, y) => x.attributes.updated_at.localeCompare(y.attributes.updated_at));
    const limit = Math.min(Number(q.get('page[limit]') || 20), 100);
    const offset = Number(q.get('page[offset]') || 0);
    return { json: { data: out.slice(offset, offset + limit), meta: { count: out.length }, links: {} } };
  };
  const handler = (req) => {
    if (req.headers.authorization !== `Bearer ${TOKEN}`) return { status: 401, json: { errors: [{ status: '401', title: 'Unauthorized', detail: 'Invalid access token' }] } };
    if (req.headers.accept !== 'application/vnd.api+json' || !req.headers['user-agent']) return { status: 406, json: { errors: [{ title: 'Not Acceptable', detail: 'Send Accept: application/vnd.api+json and a User-Agent' }] } };
    calls += 1;
    if (calls === 3) return { status: 429, headers: { 'retry-after': '1' }, json: { errors: [{ status: '429', title: 'Too Many Requests', detail: 'Rate limit exceeded' }] } };
    if (req.path === B) return { json: { data: { id: '4242', type: 'accounts', attributes: { subdomain: 'acme', store_name: 'Acme Goods', currency: 'USD' } } } };
    if (req.path === `${B}/orders`) return list(orders, req, true);
    if (req.path === `${B}/products`) return list(products, req);
    if (req.path === `${B}/categories`) return list(categories, req);
    return { status: 404, json: { errors: [{ status: '404', title: 'Not Found', detail: 'Not found' }] } };
  };
  const advance = () => { now += HOUR; orders[6].attributes.shipping_status = 'shipped'; orders[6].attributes.updated_at = iso(now); add(215, now); };
  return { handler, advance };
};

module.exports = { createBigCartelApi, ORIGIN };
