'use strict';
// Recorded EasyPost API (v2) for the tests, written by hand in the shape of
// EasyPost's API reference (docs.easypost.com); NOT captured from a real
// account. Every name in it is made up.
//
// Basic auth with the API key as the user name and no password. Lists answer
// newest first as { <objects>: [...], has_more }, take page_size (at most
// 100), before_id (the page after that object) and start_datetime (ISO
// time). Errors are { error: { code, message } }; one 429 on the way.

const ORIGIN = 'https://api.easypost.com';
const KEY = 'EZTKrecordedkey';
const HOUR = 3600000;
const DAY = 24 * HOUR;
const iso = (t) => new Date(t).toISOString();
const fail = (status, code, message) => ({ status, json: { error: { code, message, errors: [] } } });

const createEasyPostApi = () => {
  let calls = 0;
  const MIDNIGHT = Math.floor(Date.now() / DAY) * DAY;
  const addr = (k) => ({ id: `adr_${k}`, object: 'Address', mode: 'production', name: `Name ${k}`, company: null, street1: `${k} Main St`, street2: null, city: 'Seattle', state: 'WA', zip: '98101', country: 'US', phone: null, email: null, residential: k % 2 === 0, verifications: {}, created_at: iso(MIDNIGHT - (40 - k) * DAY), updated_at: iso(MIDNIGHT - (40 - k) * DAY) });
  const shipment = (k, t) => ({ id: `shp_${String(k).padStart(4, '0')}`, object: 'Shipment', mode: 'production', reference: `order-${k}`, status: 'delivered', tracking_code: `EZ${k}`, is_return: k === 9, batch_id: k % 10 ? null : 'batch_0', refund_status: null, usps_zone: 1 + (k % 8), to_address: addr(k % 30), from_address: addr(0), parcel: { id: `prcl_${k}`, weight: 16 }, selected_rate: { carrier: 'USPS', service: 'Priority', rate: '7.90' }, postage_label: { label_url: `https://easypost-files.example/${k}.png` }, fees: [{ type: 'LabelFee', amount: '0.01' }], options: {}, created_at: iso(t), updated_at: iso(t + HOUR) });
  // 150 shipments, one every 12 hours over the last 75 days (the newest today).
  const shipments = Array.from({ length: 150 }, (_, k) => shipment(k, MIDNIGHT - (149 - k) * 12 * HOUR + HOUR));
  const tracker = (k, t) => ({ id: `trk_${String(k).padStart(4, '0')}`, object: 'Tracker', mode: 'production', tracking_code: `EZ${k}`, status: k % 6 ? 'delivered' : 'in_transit', status_detail: 'arrived_at_destination', signed_by: null, weight: 16, est_delivery_date: iso(t + 3 * DAY), shipment_id: `shp_${String(k).padStart(4, '0')}`, carrier: 'USPS', public_url: `https://track.easypost.example/${k}`, tracking_details: [{ status: 'pre_transit', datetime: iso(t) }], carrier_detail: { service: 'Priority' }, created_at: iso(t), updated_at: iso(t + 2 * HOUR) });
  // 60 trackers, one a day over the last 60 days.
  const trackers = Array.from({ length: 60 }, (_, k) => tracker(k, MIDNIGHT - (59 - k) * DAY + HOUR));
  const addresses = Array.from({ length: 30 }, (_, k) => addr(k));
  const refunds = Array.from({ length: 3 }, (_, k) => ({ id: `rfnd_${k}`, object: 'Refund', mode: 'production', tracking_code: `EZ${k}`, confirmation_number: null, status: 'refunded', carrier: 'USPS', shipment_id: `shp_000${k}`, created_at: iso(MIDNIGHT - (5 - k) * DAY), updated_at: iso(MIDNIGHT - (5 - k) * DAY) }));
  const batches = Array.from({ length: 2 }, (_, k) => ({ id: `batch_${k}`, object: 'Batch', mode: 'production', state: 'purchased', reference: null, num_shipments: 10, status: { created: 0, postage_purchased: 10, postage_purchase_failed: 0 }, label_url: null, created_at: iso(MIDNIGHT - (20 - k) * DAY), updated_at: iso(MIDNIGHT - (20 - k) * DAY) }));

  const list = (req, key, rows) => {
    const size = Number(req.query.get('page_size') || 20);
    if (size > 100) return fail(422, 'PARAMETER.INVALID', 'page_size must be 100 or less');
    const from = req.query.get('start_datetime');
    if (from && Number.isNaN(Date.parse(from))) return fail(422, 'PARAMETER.INVALID', 'start_datetime is not a date');
    let kept = [...rows].sort((a, b) => (a.created_at < b.created_at ? 1 : -1));
    if (from) kept = kept.filter((r) => r.created_at >= iso(Date.parse(from)));
    const before = req.query.get('before_id');
    if (before) kept = kept.slice(kept.findIndex((r) => r.id === before) + 1);
    return { json: { [key]: kept.slice(0, size), has_more: kept.length > size } };
  };

  const handler = (req) => {
    if (req.headers.authorization !== `Basic ${Buffer.from(`${KEY}:`).toString('base64')}`) return fail(401, 'APIKEY.INACTIVE', 'This api key is no longer active');
    calls += 1;
    if (calls === 3) return { status: 429, headers: { 'retry-after': '1' }, ...fail(429, 'RATE_LIMITED', 'Too many requests') };
    const name = req.path.replace(/^\/v2\//, '');
    const table = { shipments, trackers, addresses, refunds, batches }[name];
    if (table) return list(req, name, table);
    return fail(404, 'NOT_FOUND', 'The requested resource could not be found.');
  };

  return {
    key: KEY,
    handler,
    // A new shipment is bought and tracked.
    advance: () => {
      shipments.push(shipment(150, MIDNIGHT + 2 * HOUR));
      trackers.push(tracker(150, MIDNIGHT + 2 * HOUR));
    },
  };
};

module.exports = { createEasyPostApi, ORIGIN };
