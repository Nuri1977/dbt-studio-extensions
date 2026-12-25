'use strict';
// Recorded Shippo API for the tests, written by hand in the shape of Shippo's
// API reference (docs.goshippo.com); NOT captured from a real account. Every
// name in it is made up.
//
// "Authorization: ShippoToken <token>". Lists take results (at most 100) and
// page, and answer { next, previous, results }, next a whole URL. Shipments
// take object_created_gt and orders start_date (ISO times). Errors are
// { detail }; one 429 on the way.

const ORIGIN = 'https://api.goshippo.com';
const TOKEN = 'shippo_test_recordedtoken';
const HOUR = 3600000;
const DAY = 24 * HOUR;
const iso = (t) => new Date(t).toISOString();

const createShippoApi = () => {
  let calls = 0;
  const MIDNIGHT = Math.floor(Date.now() / DAY) * DAY;
  const address = { name: 'Mr Hippo', city: 'San Francisco', state: 'CA', country: 'US' };
  const shipment = (k, t) => ({ object_id: `shp_${k}`, object_created: iso(t), object_updated: iso(t + HOUR), object_owner: 'owner@shop.example', status: 'SUCCESS', shipment_date: iso(t), address_from: address, address_to: { ...address, name: `Buyer ${k}` }, address_return: address, parcels: [{ length: '10', width: '8', height: '4', distance_unit: 'in', weight: '2', mass_unit: 'lb' }], carrier_accounts: [], extra: {}, customs_declaration: null, order: k % 3 ? null : `ord_${k}`, rates: [{ object_id: `rate_${k}` }], metadata: `Order ${k}`, test: false });
  // 150 shipments, one every 12 hours over the last 75 days (the newest today).
  const shipments = Array.from({ length: 150 }, (_, k) => shipment(k, MIDNIGHT - (149 - k) * 12 * HOUR + HOUR));
  const transactions = Array.from({ length: 50 }, (_, k) => ({ object_id: `txn_${k}`, object_state: 'VALID', status: k === 4 ? 'REFUNDED' : 'SUCCESS', object_created: iso(MIDNIGHT - (50 - k) * DAY), object_updated: iso(MIDNIGHT - (50 - k) * DAY), object_owner: 'owner@shop.example', rate: `rate_${k}`, tracking_number: `9205${k}`, tracking_status: 'TRANSIT', tracking_url_provider: `https://tools.usps.com/go/TrackConfirmAction?tLabels=9205${k}`, label_url: `https://shippo-delivery.example/${k}.pdf`, commercial_invoice_url: null, eta: iso(MIDNIGHT - (48 - k) * DAY), metadata: '', messages: [], test: false }));
  const order = (k, t) => ({ object_id: `ord_${k}`, order_number: `#${1000 + k}`, order_status: k % 4 ? 'SHIPPED' : 'PAID', placed_at: iso(t), to_address: { ...address, name: `Buyer ${k}` }, from_address: address, line_items: [{ title: 'Hippo mug', quantity: 1, total_price: '12.00', currency: 'USD' }], shipping_cost: '5.00', shipping_cost_currency: 'USD', shipping_method: 'USPS Priority', subtotal_price: '12.00', total_price: '17.00', total_tax: '0.00', currency: 'USD', weight: '1.2', weight_unit: 'lb', transactions: [], notes: null, object_owner: 'owner@shop.example' });
  // 40 orders, one every two days over the last 80 days.
  const orders = Array.from({ length: 40 }, (_, k) => order(k, MIDNIGHT - (39 - k) * 2 * DAY + HOUR));
  const refunds = Array.from({ length: 4 }, (_, k) => ({ object_id: `ref_${k}`, status: 'SUCCESS', transaction: `txn_${k * 4}`, object_created: iso(MIDNIGHT - 10 * DAY), object_updated: iso(MIDNIGHT - 9 * DAY), object_owner: 'owner@shop.example', test: false }));
  const accounts = ['usps', 'ups', 'fedex'].map((carrier, k) => ({ object_id: `ca_${k}`, carrier, carrier_name: carrier.toUpperCase(), account_id: `acct-${k}`, active: true, is_shippo_account: k === 0, test: false, parameters: {} }));

  const list = (req, rows, filter) => {
    const size = Number(req.query.get('results') || 25);
    if (size > 100) return { status: 400, json: { detail: 'results must be 100 or less' } };
    let kept = rows;
    for (const [param, field, strict] of filter) {
      const v = req.query.get(param);
      if (!v) continue;
      if (Number.isNaN(Date.parse(v))) return { status: 400, json: { detail: `${param} is not a date` } };
      kept = kept.filter((r) => (strict ? r[field] > iso(Date.parse(v)) : r[field] >= iso(Date.parse(v))));
    }
    const page = Number(req.query.get('page') || 1);
    const next = new URLSearchParams(req.query);
    next.set('page', String(page + 1));
    return { json: { next: page * size < kept.length ? `${ORIGIN}${req.path}?${next}` : null, previous: null, results: kept.slice((page - 1) * size, page * size) } };
  };

  const handler = (req) => {
    if (req.headers.authorization !== `ShippoToken ${TOKEN}`) return { status: 401, json: { detail: 'Invalid token.' } };
    calls += 1;
    if (calls === 3) return { status: 429, headers: { 'retry-after': '1' }, json: { detail: 'Request was throttled.' } };
    if (req.path === '/shipments') return list(req, shipments, [['object_created_gt', 'object_created', true]]);
    if (req.path === '/orders') return list(req, orders, [['start_date', 'placed_at', false]]);
    if (req.path === '/transactions') return list(req, transactions, []);
    if (req.path === '/refunds') return list(req, refunds, []);
    if (req.path === '/carrier_accounts') return list(req, accounts, []);
    return { status: 404, json: { detail: 'Not found.' } };
  };

  return {
    token: TOKEN,
    handler,
    // A new shipment and a new order come in.
    advance: () => {
      shipments.push(shipment(150, MIDNIGHT + 2 * HOUR));
      orders.push(order(40, MIDNIGHT + 2 * HOUR));
    },
  };
};

module.exports = { createShippoApi, ORIGIN };
