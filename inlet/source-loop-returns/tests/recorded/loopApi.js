'use strict';
// Recorded Loop Returns API (v1) for the tests, written by hand in the shape
// of Loop's developer documentation (docs.loopreturns.com); NOT captured from
// a real shop. Every name in it is made up.
//
// The key goes in an "X-Authorization" header. GET
// /api/v1/warehouse/return/list takes from and to ("YYYY-MM-DD HH:MM:SS",
// UTC), filter (created_at or updated_at), paginate and pageSize (at most
// 250), and answers { returns, nextPageUrl, previousPageUrl }, each return
// with its line items and exchanges. Errors are { message }; one 429 on the way.

const ORIGIN = 'https://api.loopreturns.com';
const KEY = 'loop-recorded-key';
const HOUR = 3600000;
const DAY = 24 * HOUR;
const iso = (t) => new Date(t).toISOString();
const STAMP = /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/;
const fromStamp = (s) => Date.parse(`${s.replace(' ', 'T')}Z`);

const createLoopApi = () => {
  let calls = 0;
  const MIDNIGHT = Math.floor(Date.now() / DAY) * DAY;
  const ret = (k, t, state = 'open') => ({ id: String(40000 + k), state, order_id: String(6000 + k), order_name: `#${6000 + k}`, provider_order_id: String(990000 + k), currency: 'USD', customer: `c${k}@mail.example`, outcome: k % 4 ? 'refund' : 'exchange', total: '40.00', return_product_total: '40.00', return_discount_total: '0.00', return_tax_total: '0.00', return_total: '40.00', return_credit_total: '0.00', exchange_product_total: k % 4 ? '0.00' : '20.00', exchange_discount_total: '0.00', exchange_tax_total: '0.00', exchange_total: k % 4 ? '0.00' : '20.00', exchange_credit_total: '0.00', gift_card: '0.00', handling_fee: '2.00', refund: k % 4 ? '38.00' : '18.00', upsell: '0.00', label_status: 'new', label_updated_at: null, tracking_number: null, carrier: null, destination_id: 'd1', line_items: [0, 1].map((j) => ({ line_item_id: `${40000 + k}-${j}`, provider_line_item_id: String(1e6 + k * 2 + j), product_id: String(700 + j), variant_id: String(7000 + j), sku: `SKU-${j}`, title: `Item ${j}`, price: '20.00', discount: '0.00', tax: '0.00', refund: '19.00', returned_at: iso(MIDNIGHT - (119 - k) * 12 * HOUR), return_reason: 'Too small', parent_return_reason: 'Size', outcome: 'refund', exchange_variant: null, barcode: null })), exchanges: k % 4 ? [] : [{ id: `x${k}`, product_id: '701', variant_id: '7011', sku: 'SKU-1L', title: 'Item 1 (L)', price: '20.00', tax: '0.00', total: '20.00', provider_order_id: null, provider_order_name: null }], created_at: iso(MIDNIGHT - (119 - k) * 12 * HOUR), updated_at: iso(t) });
  // 120 returns, one changed every 12 hours over the last 60 days (the newest
  // an hour before midnight, so before the sync's "to" at any time of day).
  const returns = Array.from({ length: 120 }, (_, k) => ret(k, MIDNIGHT - (119 - k) * 12 * HOUR - HOUR));

  const handler = (req) => {
    if (req.headers['x-authorization'] !== KEY) return { status: 401, json: { message: 'Unauthenticated.' } };
    calls += 1;
    if (calls === 3) return { status: 429, headers: { 'retry-after': '1' }, json: { message: 'Too Many Attempts.' } };
    if (req.path !== '/api/v1/warehouse/return/list') return { status: 404, json: { message: 'Not found' } };
    const from = req.query.get('from');
    const to = req.query.get('to');
    if (!from || !STAMP.test(from) || (to && !STAMP.test(to))) return { status: 422, json: { message: 'The from field must be a date in the format Y-m-d H:i:s.' } };
    const size = Number(req.query.get('pageSize') || 50);
    if (size > 250) return { status: 422, json: { message: 'The page size may not be greater than 250.' } };
    const field = req.query.get('filter') || 'created_at';
    const kept = returns.filter((r) => Date.parse(r[field]) >= fromStamp(from) && (!to || Date.parse(r[field]) <= fromStamp(to) + 999));
    const at = Number(req.query.get('cursor') || 0);
    const next = new URLSearchParams(req.query);
    next.set('cursor', String(at + size));
    return { json: { returns: kept.slice(at, at + size), nextPageUrl: at + size < kept.length ? `${ORIGIN}${req.path}?${next}` : null, previousPageUrl: null } };
  };

  return {
    key: KEY,
    handler,
    // A return is closed today and a new one comes in.
    advance: () => {
      returns[5] = ret(5, Date.now() - 60000, 'closed');
      returns.push(ret(120, Date.now() - 30000));
    },
  };
};

module.exports = { createLoopApi, ORIGIN };
