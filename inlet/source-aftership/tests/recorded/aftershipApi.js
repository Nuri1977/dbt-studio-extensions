'use strict';
// Recorded AfterShip Tracking API (2024-04) for the tests, written by hand in
// the shape of AfterShip's API reference (aftership.com/docs/tracking); NOT
// captured from a real account. Every name in it is made up.
//
// The key goes in an "as-api-key" header. GET /trackings takes limit (at most
// 200), cursor, created_at_min and updated_at_min (ISO times; without
// created_at_min only the last 30 days come back), and answers
// { meta, data: { pagination: { total, next_cursor, has_next_page }, trackings } },
// each tracking with its checkpoints. GET /couriers answers
// { data: { total, couriers } }. Errors are { meta: { code, message } }; one
// 429 on the way.

const ORIGIN = 'https://api.aftership.com';
const KEY = 'asat_recordedkey';
const HOUR = 3600000;
const DAY = 24 * HOUR;
const iso = (t) => new Date(t).toISOString();
const fail = (status, code, message) => ({ status, json: { meta: { code, message, type: 'Error' }, data: {} } });

const createAfterShipApi = () => {
  let calls = 0;
  const MIDNIGHT = Math.floor(Date.now() / DAY) * DAY;
  const checkpoint = (k, j, t) => ({ checkpoint_time: iso(t + j * 6 * HOUR), slug: 'usps', tag: j ? 'InTransit' : 'InfoReceived', subtag: j ? 'InTransit_002' : 'InfoReceived_001', subtag_message: j ? 'Acceptance scan' : 'Info Received', message: `Event ${j} of ${k}`, location: 'Denver, CO', city: 'Denver', state: 'CO', zip: '80202', country_region: 'USA', raw_tag: `RT${j}`, created_at: iso(t + j * 6 * HOUR) });
  // Checkpoints start a day before the tracking's first change, six hours apart.
  const made = (k) => MIDNIGHT - (119 - k) * 12 * HOUR + HOUR - DAY;
  const tracking = (k, t, n = 2) => ({ id: `trk${String(k).padStart(4, '0')}`, tracking_number: `1Z${k}`, slug: 'usps', active: k % 5 !== 0, tag: 'InTransit', subtag: 'InTransit_002', subtag_message: 'Acceptance scan', title: `Order ${k}`, order_id: `o${k}`, order_number: `#${1000 + k}`, order_date: iso(t - 2 * DAY), origin_country_region: 'USA', destination_country_region: 'USA', shipment_type: 'Priority', shipment_weight: { value: 1, unit: 'lb' }, signed_by: null, source: 'api', return_to_sender: false, delivery_time: 2, transit_time: null, shipment_pickup_date: iso(t - DAY), shipment_delivery_date: null, courier_estimated_delivery_date: { estimated_delivery_date: iso(t + 2 * DAY).slice(0, 10) }, customers: [{ name: `Buyer ${k}` }], custom_fields: {}, checkpoints: Array.from({ length: n }, (_, j) => checkpoint(k, j, made(k))), created_at: iso(made(k)), updated_at: iso(t) });
  // 120 trackings, one changed every 12 hours over the last 60 days.
  const trackings = Array.from({ length: 120 }, (_, k) => tracking(k, MIDNIGHT - (119 - k) * 12 * HOUR + HOUR));
  const couriers = ['usps', 'ups', 'fedex'].map((slug) => ({ slug, name: slug.toUpperCase(), phone: null, other_name: '', web_url: `https://www.${slug}.example`, default_language: 'en', required_fields: [], optional_fields: [], support_languages: ['en'], service_from_country_regions: ['USA'] }));

  const handler = (req) => {
    if (req.headers['as-api-key'] !== KEY) return fail(401, 4001, 'Invalid API key.');
    calls += 1;
    if (calls === 3) return { status: 429, headers: { 'retry-after': '1' }, ...fail(429, 429, 'You have exceeded the API call rate limit.') };
    if (req.path === '/tracking/2024-04/couriers') return { json: { meta: { code: 200 }, data: { total: couriers.length, couriers } } };
    if (req.path !== '/tracking/2024-04/trackings') return fail(404, 4004, 'The URI requested is invalid.');
    const limit = Number(req.query.get('limit') || 100);
    if (limit > 200) return fail(400, 4013, 'limit must be 200 or less');
    const created = req.query.get('created_at_min') || iso(Date.now() - 30 * DAY);
    const updated = req.query.get('updated_at_min');
    if (Number.isNaN(Date.parse(created)) || (updated && Number.isNaN(Date.parse(updated)))) return fail(400, 4015, 'The value of a date field is invalid.');
    const kept = trackings.filter((r) => r.created_at >= iso(Date.parse(created)) && (!updated || r.updated_at >= iso(Date.parse(updated))));
    const at = Number(req.query.get('cursor') || 0);
    const more = at + limit < kept.length;
    return { json: { meta: { code: 200, message: 'OK' }, data: { pagination: { total: kept.length, next_cursor: more ? String(at + limit) : null, has_next_page: more }, trackings: kept.slice(at, at + limit) } } };
  };

  return {
    key: KEY,
    handler,
    // A tracking gets a third checkpoint today, and a new tracking comes in.
    advance: () => {
      trackings[5] = tracking(5, MIDNIGHT + 2 * HOUR, 3);
      trackings.push(tracking(120, MIDNIGHT + 3 * HOUR));
    },
  };
};

module.exports = { createAfterShipApi, ORIGIN };
