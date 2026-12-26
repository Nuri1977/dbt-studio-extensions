'use strict';
// Recorded Sendcloud Shipping API (v2) for the tests, written by hand in the
// shape of Sendcloud's API reference (api.sendcloud.dev); NOT captured from a
// real account. Every name in it is made up.
//
// Basic auth with the public and secret key. GET /parcels answers
// { parcels, next, previous } (next is a whole URL with a cursor) and takes
// updated_after; times are DD-MM-YYYY HH:MM:SS. Errors are
// { error: { code, message } }; one 429.

const ORIGIN = 'https://panel.sendcloud.sc';
const AUTH = `Basic ${Buffer.from('pub_recorded:sec_recorded').toString('base64')}`;
const DAY = 24 * 3600000;
const two = (n) => String(n).padStart(2, '0');
const sc = (t) => { const d = new Date(t); return `${two(d.getUTCDate())}-${two(d.getUTCMonth() + 1)}-${d.getUTCFullYear()} ${d.toISOString().slice(11, 19)}`; };
const back = (s) => { const [d, m, y, hms] = s.match(/^(\d\d)-(\d\d)-(\d{4}) (.+)$/).slice(1); return Date.parse(`${y}-${m}-${d}T${hms}Z`); };

const createSendcloudApi = () => {
  let calls = 0;
  const T0 = Date.now() - 400 * DAY;
  const parcels = [];
  const add = (k) => parcels.push({ id: 80000 + k, name: `Buyer ${k}`, company_name: '', email: `buyer${k}@mail.example`, city: 'Utrecht', postal_code: '3511 AA', country: { iso_2: k % 2 ? 'NL' : 'BE', name: 'Netherlands' }, order_number: `ORD-${k}`, external_order_id: String(k), tracking_number: `3SABCD${k}`, tracking_url: `https://tracking.sendcloud.example/${k}`, status: { id: k % 4 ? 11 : 1000, message: k % 4 ? 'Delivered' : 'Ready to send' }, carrier: { code: 'postnl' }, shipment: { id: 8, name: 'PostNL Standard 0-23kg' }, weight: '1.250', total_order_value: '24.95', total_order_value_currency: 'EUR', parcel_items: [{ description: 'Mug', quantity: 1 }], date_created: sc(T0 + k * 2 * DAY), date_updated: sc(T0 + k * 2 * DAY + 3600000), date_announced: k % 4 ? sc(T0 + k * 2 * DAY) : null });
  for (let k = 0; k < 180; k += 1) add(k);
  const methods = [{ id: 8, name: 'PostNL Standard 0-23kg', carrier: 'postnl', min_weight: '0.001', max_weight: '23.001', service_point_input: 'none', countries: [{ iso_2: 'NL', price: 6.95 }] }];
  const handler = (req) => {
    if (req.headers.authorization !== AUTH) return { status: 401, json: { error: { code: 401, message: 'Invalid username/password.' } } };
    calls += 1;
    if (calls === 3) return { status: 429, headers: { 'retry-after': '1' }, json: { error: { code: 429, message: 'Too many requests' } } };
    if (req.path === '/api/v2/user') return { json: { user: { username: 'acme', company_name: 'Acme Mugs' } } };
    if (req.path === '/api/v2/shipping_methods') return { json: { shipping_methods: methods } };
    if (req.path === '/api/v2/parcels') {
      const after = Date.parse(req.query.get('updated_after') || '1970-01-01');
      const rows = parcels.filter((p) => back(p.date_updated) >= after);
      const from = Number(req.query.get('cursor') || 0);
      const next = from + 100 < rows.length ? `${ORIGIN}/api/v2/parcels?cursor=${from + 100}&updated_after=${encodeURIComponent(req.query.get('updated_after') || '')}` : null;
      return { json: { parcels: rows.slice(from, from + 100), next, previous: null } };
    }
    return { status: 404, json: { error: { code: 404, message: 'Not found' } } };
  };
  return { handler, advance: () => add(181) };
};

module.exports = { createSendcloudApi, ORIGIN };
