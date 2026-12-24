'use strict';
// Recorded ShipBob API (1.0) for the tests, written by hand in the shape of
// ShipBob's developer reference (developer.shipbob.com); NOT captured from a
// real account. Every name in it is made up.
//
// "Authorization: Bearer <personal access token>". Orders, products and
// inventory take Page and Limit (at most 250) and answer a bare list, with
// Page-Number, Total-Pages and Total-Count headers; orders take StartDate (ISO
// time) and SortOrder. Fulfillment centers and channels answer a bare list.
// Errors are { title, detail }; one 429 on the way.

const ORIGIN = 'https://api.shipbob.com';
const TOKEN = 'shipbob_recorded_pat';
const HOUR = 3600000;
const DAY = 24 * HOUR;
const iso = (t) => new Date(t).toISOString();
const fail = (status, title, detail) => ({ status, json: { type: 'about:blank', title, status, detail } });

const createShipBobApi = () => {
  let calls = 0;
  const MIDNIGHT = Math.floor(Date.now() / DAY) * DAY;
  const order = (k, t, status = 'Processing') => ({ id: 70000 + k, created_date: iso(t), purchase_date: iso(t - HOUR), reference_id: `ref-${k}`, order_number: `#${2000 + k}`, status, type: 'DTC', channel: { id: 11, name: 'Shopify store' }, shipping_method: 'Standard', recipient: { name: `Buyer ${k}`, address: { city: 'Chicago', country: 'US' } }, products: [{ id: 400 + (k % 40), reference_id: `SKU-${k % 40}`, quantity: 1 }], shipments: [], tags: [], financials: { total_price: 30 + k }, gift_message: null });
  // 300 orders, one every 6 hours over the last 75 days (the newest today).
  const orders = Array.from({ length: 300 }, (_, k) => order(k, MIDNIGHT - (299 - k) * 6 * HOUR + HOUR));
  const products = Array.from({ length: 40 }, (_, k) => ({ id: 400 + k, reference_id: `SKU-${k}`, bundle_root_information: null, created_date: iso(MIDNIGHT - 300 * DAY), channel: { id: 11, name: 'Shopify store' }, sku: `SKU-${k}`, name: `Product ${k}`, barcode: null, gtin: null, upc: `0000${k}`, unit_price: 19.99, total_fulfillable_quantity: 100 - k, total_onhand_quantity: 110 - k, total_committed_quantity: 10, fulfillable_inventory_items: [{ id: 800 + k, name: `Product ${k}`, quantity: 1 }], fulfillable_quantity_by_fulfillment_center: [{ id: 1, name: 'Cicero (IL)', fulfillable_quantity: 100 - k }] }));
  const inventory = Array.from({ length: 40 }, (_, k) => ({ id: 800 + k, name: `Product ${k}`, is_digital: false, is_case_pick: false, is_lot: k % 10 === 0, dimensions: { weight: 1, length: 6, width: 4, depth: 2 }, weight: 1, value: 19.99, total_fulfillable_quantity: 100 - k, total_onhand_quantity: 110 - k, total_committed_quantity: 10, total_sellable_quantity: 100 - k, total_awaiting_quantity: 0, total_exception_quantity: 0, total_internal_transfer_quantity: 0, total_backordered_quantity: 0, is_active: true, fulfillable_quantity_by_fulfillment_center: [] }));
  const centers = ['Cicero (IL)', 'Moreno Valley (CA)', 'Bethlehem (PA)'].map((name, k) => ({ id: k + 1, name, address1: `${k} Fulfillment Way`, address2: null, city: name.split(' (')[0], state: name.slice(-3, -1), country: 'US', zip_code: '00000', phone_number: null, email: null, timezone: 'Central Standard Time' }));
  const channels = [{ id: 11, name: 'Shopify store', application_name: 'Shopify', scopes: ['orders_read'] }, { id: 12, name: 'API', application_name: 'SMA', scopes: ['orders_read', 'products_read'] }];

  const paged = (req, rows) => {
    const limit = Number(req.query.get('Limit') || 50);
    if (limit > 250) return fail(400, 'Bad Request', 'Limit must be 250 or less');
    const page = Number(req.query.get('Page') || 1);
    const pages = Math.max(1, Math.ceil(rows.length / limit));
    return { headers: { 'page-number': String(page), 'total-pages': String(pages), 'total-count': String(rows.length) }, json: rows.slice((page - 1) * limit, page * limit) };
  };

  const handler = (req) => {
    if (req.headers.authorization !== `Bearer ${TOKEN}`) return fail(401, 'Unauthorized', 'The access token is not valid');
    calls += 1;
    if (calls === 3) return { status: 429, headers: { 'retry-after': '1' }, ...fail(429, 'Too Many Requests', 'Rate limit exceeded') };
    const p = req.path.replace(/^\/1\.0/, '');
    if (p === '/order') {
      const from = req.query.get('StartDate');
      if (from && Number.isNaN(Date.parse(from))) return fail(400, 'Bad Request', 'StartDate is not a date');
      return paged(req, from ? orders.filter((r) => r.created_date >= iso(Date.parse(from))) : orders);
    }
    if (p === '/product') return paged(req, products);
    if (p === '/inventory') return paged(req, inventory);
    if (p === '/fulfillmentCenter') return { json: centers };
    if (p === '/channel') return { json: channels };
    return fail(404, 'Not Found', 'No such route');
  };

  return {
    token: TOKEN,
    handler,
    // An order made five days ago ships, and a new order comes in.
    advance: () => {
      orders[279] = order(279, MIDNIGHT - 20 * 6 * HOUR + HOUR, 'Completed');
      orders.push(order(300, MIDNIGHT + 2 * HOUR));
    },
  };
};

module.exports = { createShipBobApi, ORIGIN };
