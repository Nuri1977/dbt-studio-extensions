'use strict';
// Recorded Klaviyo API (revision 2026-10-15) for the tests: profiles, events,
// lists, segments, campaigns (no channel filter needed since this revision),
// flows and metrics as JSON:API resources in the shape of Klaviyo's API
// reference, served the way the endpoints answer: links.next with
// page[cursor], page[size] (at most 100 for profiles), filter=greater-than(...)
// on updated and datetime, sort, the Klaviyo-API-Key authorization, the
// revision header, and one 429. Not captured from a real account.

const KEY = 'pk_recorded0000000000000000000000000000';
const ORIGIN = 'https://a.klaviyo.com';
const T0 = Date.parse('2025-01-01T00:00:00Z');
const HOUR = 3600000;
const iso = (ms) => new Date(ms).toISOString().replace('.000Z', '+00:00');

const profile = (i, updated) => ({
  type: 'profile', id: `01JPROF${String(i).padStart(19, '0')}`,
  attributes: { email: `shopper${i}@example.com`, phone_number: i % 3 ? null : `+38970${String(100000 + i).slice(-6)}`, external_id: i % 4 ? null : `shop-${i}`, first_name: 'Shopper', last_name: String(i), organization: null, locale: 'en-US', title: null, image: null, created: iso(T0 + i * 10 * HOUR), updated: iso(updated || T0 + i * 10 * HOUR + (i % 5) * HOUR), last_event_date: iso(T0 + i * 10 * HOUR + 6 * HOUR), location: { address1: null, city: 'Skopje', country: 'North Macedonia', latitude: null, longitude: null, region: null, zip: null, timezone: 'Europe/Skopje', ip: null }, properties: { favorite_color: ['red', 'blue', 'green'][i % 3] } },
  relationships: { lists: { links: { self: '', related: '' } }, segments: { links: { self: '', related: '' } } }, links: { self: `${ORIGIN}/api/profiles/${i}/` },
});
const METRICS = ['Placed Order', 'Opened Email', 'Clicked Email', 'Viewed Product', 'Active on Site'];
const event = (k, at) => ({
  type: 'event', id: `5TEVENT${String(k).padStart(12, '0')}`,
  attributes: { timestamp: Math.floor(at / 1000), event_properties: { value: (k * 7) % 300, $event_id: `e${k}`, items: k % METRICS.length ? undefined : ['Mug'] }, datetime: iso(at), uuid: `00000000-0000-4000-8000-${String(k).padStart(12, '0')}` },
  relationships: { profile: { data: { type: 'profile', id: profile(1 + (k % 800)).id }, links: {} }, metric: { data: { type: 'metric', id: `MET${k % METRICS.length}` }, links: {} }, attributions: { links: {} } }, links: { self: `${ORIGIN}/api/events/${k}/` },
});
const named = (type, prefix, names, extra = () => ({})) => names.map((name, k) => ({ type, id: `${prefix}${k}`, attributes: { name, created: iso(T0 + k * 24 * HOUR), updated: iso(T0 + k * 48 * HOUR), ...extra(k) }, links: { self: '' } }));

const createKlaviyoApi = () => {
  let data;
  let calls = 0;
  const build = () => {
    data = {
      profiles: Array.from({ length: 800 }, (_, k) => profile(k + 1)),
      events: Array.from({ length: 1500 }, (_, k) => event(k + 1, T0 + (k + 1) * 5 * HOUR)),
      lists: named('list', 'LST', Array.from({ length: 14 }, (_, k) => `List ${k + 1}`), (k) => ({ opt_in_process: k % 2 ? 'double_opt_in' : 'single_opt_in' })),
      segments: named('segment', 'SEG', ['Engaged 30 days', 'VIP', 'Lapsed', 'New', 'Repeat buyers', 'Skopje'], (k) => ({ definition: { condition_groups: [{ conditions: [{ type: 'profile-metric', metric_id: 'MET0' }] }] }, is_active: k !== 2, is_processing: false, is_starred: k === 1 })),
      campaigns: Array.from({ length: 30 }, (_, k) => ({ type: 'campaign', id: `CMP${k}`, attributes: { name: `Campaign ${k + 1}`, status: k % 5 ? 'Sent' : 'Draft', archived: k === 0, audiences: { included: ['LST0'], excluded: [] }, send_options: { use_smart_sending: true }, tracking_options: { add_tracking_params: false }, send_strategy: { method: 'static', datetime: iso(T0 + k * 72 * HOUR) }, created_at: iso(T0 + k * 70 * HOUR), scheduled_at: k % 5 ? iso(T0 + k * 71 * HOUR) : null, updated_at: iso(T0 + k * 72 * HOUR), send_time: k % 5 ? iso(T0 + k * 72 * HOUR) : null }, relationships: {}, links: { self: '' } })),
      flows: named('flow', 'FLW', ['Welcome series', 'Abandoned cart', 'Browse abandonment', 'Post-purchase', 'Win back', 'Birthday', 'Sunset', 'Back in stock', 'Price drop'], (k) => ({ status: k === 6 ? 'draft' : 'live', archived: false, trigger_type: ['Added to List', 'Metric', 'Metric', 'Metric', 'Metric', 'Date Based', 'Metric', 'Metric', 'Metric'][k] })),
      metrics: named('metric', 'MET', Array.from({ length: 20 }, (_, k) => METRICS[k % METRICS.length] + (k >= METRICS.length ? ` ${k}` : '')), (k) => ({ integration: { object: 'integration', id: 'int1', name: k % 2 ? 'Klaviyo' : 'Shopify', category: 'eCommerce' } })),
    };
  };
  build();

  const parseFilter = (f, field) => {
    if (!f) return -Infinity;
    const m = new RegExp(`^greater-than\\(${field},([0-9T:\\-+Z.]+)\\)$`).exec(f);
    return m ? Date.parse(m[1]) : NaN;
  };
  const paged = (req, rows, max, def) => {
    const size = Number(req.query.get('page[size]') || def);
    if (size > max) return { status: 400, json: { errors: [{ status: 400, code: 'invalid', title: 'Invalid input.', detail: `page[size] must be less than or equal to ${max}`, source: { parameter: 'page[size]' } }] } };
    const from = req.query.get('page[cursor]') ? Number(Buffer.from(req.query.get('page[cursor]'), 'base64url').toString()) : 0;
    let next = null;
    if (from + size < rows.length) {
      const q = new URLSearchParams(req.query);
      q.set('page[cursor]', Buffer.from(String(from + size)).toString('base64url'));
      next = `${ORIGIN}${req.path}?${q}`;
    }
    return { json: { data: rows.slice(from, from + size), links: { self: `${ORIGIN}${req.path}`, next, prev: null } } };
  };
  const filtered = (req, rows, field, at) => {
    const from = parseFilter(req.query.get('filter'), field);
    if (Number.isNaN(from)) return null;
    const out = rows.filter((r) => Date.parse(at(r)) > from);
    const sort = req.query.get('sort');
    if (sort === field || sort === `-${field}`) out.sort((a, b) => (sort[0] === '-' ? -1 : 1) * (Date.parse(at(a)) - Date.parse(at(b))));
    return out;
  };
  const badFilter = { status: 400, json: { errors: [{ status: 400, code: 'invalid', title: 'Invalid input.', detail: 'Invalid filter provided', source: { parameter: 'filter' } }] } };

  const handler = (req) => {
    if (req.headers.authorization !== `Klaviyo-API-Key ${KEY}`) return { status: 401, json: { errors: [{ id: 'e1', status: 401, code: 'not_authenticated', title: 'Authentication credentials were not provided.', detail: 'Missing or invalid private key.', source: { pointer: '/data/' } }] } };
    if (req.headers.revision !== '2026-10-15') return { status: 400, json: { errors: [{ status: 400, code: 'invalid', title: 'Invalid input.', detail: 'Invalid revision header' }] } };
    calls += 1;
    if (calls === 6) return { status: 429, headers: { 'retry-after': '1' }, json: { errors: [{ status: 429, code: 'throttled', title: 'Request was throttled.', detail: 'Request was throttled. Expected available in 1 second.' }] } };
    switch (req.path) {
      case '/api/accounts':
        return { json: { data: [{ type: 'account', id: 'AbC123', attributes: { test_account: false, contact_information: { default_sender_name: 'Rosetta', default_sender_email: 'news@example.com', website_url: 'https://example.com', organization_name: 'Rosetta Shop', street_address: {} }, industry: 'Retail', timezone: 'Europe/Skopje', preferred_currency: 'EUR', public_api_key: 'AbC123', locale: 'en-US' }, links: { self: '' } }], links: { self: '', next: null, prev: null } } };
      case '/api/profiles': {
        const rows = filtered(req, data.profiles, 'updated', (p) => p.attributes.updated);
        return rows ? paged(req, rows, 100, 20) : badFilter;
      }
      case '/api/events': {
        const rows = filtered(req, data.events, 'datetime', (e) => e.attributes.datetime);
        return rows ? paged(req, rows, 200, 200) : badFilter;
      }
      case '/api/lists':
        return paged(req, data.lists, 10, 10);
      case '/api/segments':
        return paged(req, data.segments, 10, 10);
      case '/api/campaigns':
        return paged(req, data.campaigns, 10, 10);
      case '/api/flows':
        return paged(req, data.flows, 50, 50);
      case '/api/metrics':
        return paged(req, data.metrics, 200, 200);
      default:
        return { status: 404, json: { errors: [{ status: 404, code: 'not_found', title: 'Not found.', detail: 'Not found.' }] } };
    }
  };

  return {
    key: KEY,
    handler,
    reset: build,
    // 5 new and 3 changed profiles, 10 new events.
    advance: () => {
      const now = Date.now() - 5 * 60000;
      for (let k = 1; k <= 5; k += 1) data.profiles.push(profile(800 + k, now + k * 1000));
      for (const i of [2, 20, 200]) data.profiles[i - 1].attributes = { ...data.profiles[i - 1].attributes, first_name: 'Returning', updated: iso(now + 10000 + i) };
      for (let k = 1; k <= 10; k += 1) data.events.push(event(1500 + k, now + 20000 + k * 1000));
    },
  };
};

module.exports = { createKlaviyoApi, KEY };
