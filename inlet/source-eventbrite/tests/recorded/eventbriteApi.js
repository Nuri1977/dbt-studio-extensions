'use strict';
// Recorded Eventbrite API (v3) for the tests, written by hand in the shape of
// Eventbrite's own API reference (eventbrite.com/platform/api); NOT captured
// from a real account. Every name, address and order in it is made up.
//
// https://www.eventbriteapi.com/v3, signed in with "Authorization: Bearer
// <private token>". Lists answer { <things>: [...], pagination: {
// object_count, page_number, page_size, page_count, continuation,
// has_more_items } } and take continuation (and page_size, 50 by default,
// at most 200 here). Attendees and orders of an organization take status
// and changed_since (a UTC time like 2025-01-01T00:00:00Z). Money is
// { currency, value (minor units), major_value, display }. Errors are
// { error, error_description, status_code }; one 429 on the way.

const ORIGIN = 'https://www.eventbriteapi.com';
const TOKEN = 'RECORDEDEVENTBRITEPRIVATETOKEN00';
const MINUTE = 60000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const T0 = Date.parse('2025-01-01T00:00:00Z');
const ORGS = ['111111111111', '222222222222', '333333333333'];
const COUNTS = { events: [130, 20, 5], venues: 12, attendees: 1800, orders: 900 };

const z = (t) => `${new Date(t).toISOString().slice(0, 19)}Z`;
const money = (cents) => ({ currency: 'EUR', value: cents, major_value: (cents / 100).toFixed(2), display: `€${(cents / 100).toFixed(2)}` });
const fail = (status, error, description) => ({ status, json: { error, error_description: description, status_code: status } });

const createEventbriteApi = () => {
  let calls = 0;
  const NOW = Date.now();
  const events = [];
  ORGS.forEach((org, o) => {
    for (let k = 0; k < COUNTS.events[o]; k += 1) {
      const id = String(700000000000 + o * 1000 + k);
      const start = T0 + k * 2 * DAY;
      events.push({
        id, organization_id: org, name: { text: `Meetup ${o}-${k}`, html: `Meetup ${o}-${k}` }, summary: `A meetup, number ${k}`, description: { text: 'Talks and snacks.', html: '<p>Talks and snacks.</p>' },
        url: `https://www.eventbrite.com/e/meetup-${id}`, start: { timezone: 'Europe/Berlin', local: new Date(start + HOUR).toISOString().slice(0, 19), utc: z(start) }, end: { timezone: 'Europe/Berlin', local: new Date(start + 4 * HOUR).toISOString().slice(0, 19), utc: z(start + 3 * HOUR) },
        status: start + 3 * HOUR < NOW ? 'completed' : k % 11 === 0 ? 'draft' : 'live', currency: 'EUR', online_event: k % 4 === 0, listed: true, shareable: true, invite_only: false, capacity: 100, is_free: k % 5 === 0, is_series: false, is_series_parent: false, series_id: null,
        venue_id: k % 4 === 0 ? null : String(900000 + (k % COUNTS.venues)), category_id: '102', subcategory_id: '2004', format_id: '9', organizer_id: '44440000', logo_id: null, created: z(T0 - 30 * DAY + k * DAY), changed: z(T0 - 30 * DAY + k * DAY + HOUR), published: z(T0 - 30 * DAY + k * DAY + 2 * HOUR),
      });
    }
  });
  const attendee = (k, changed) => {
    const e = events[k % 130];
    return { id: String(3000000000 + k), event_id: e.id, order_id: String(1500000000 + Math.floor(k / 2)), ticket_class_id: `${e.id}01`, ticket_class_name: 'General admission', status: k % 15 === 0 ? 'Checked In' : 'Attending', checked_in: k % 15 === 0, cancelled: k % 40 === 0, refunded: k % 80 === 0, quantity: 1, profile: { first_name: 'Guest', last_name: String(k), email: `guest${k}@example.com`, name: `Guest ${k}`, company: k % 3 ? null : 'Acme' }, costs: { gross: money(1500), base_price: money(1300), eventbrite_fee: money(150), tax: money(50) }, answers: k % 6 ? [] : [{ question_id: '1', question: 'Diet?', type: 'text', answer: 'None' }], barcodes: [{ barcode: `BC${k}`, status: 'unused' }], created: z(changed - HOUR), changed: z(changed) };
  };
  const order = (k, changed) => {
    const e = events[(2 * k) % 130];
    return { id: String(1500000000 + k), event_id: e.id, status: k % 50 === 0 ? 'refunded' : 'placed', name: `Guest ${2 * k}`, first_name: 'Guest', last_name: String(2 * k), email: `guest${2 * k}@example.com`, costs: { gross: money(3000), base_price: money(2600), eventbrite_fee: money(300), tax: money(100) }, time_remaining: null, created: z(changed - HOUR), changed: z(changed) };
  };
  const span = NOW - 2 * HOUR - T0;
  const data = {
    me: { id: '44440001', name: 'Acme Events', first_name: 'Acme', last_name: 'Events', emails: [{ email: 'events@example.com', verified: true, primary: true }] },
    organizations: ORGS.map((id, o) => ({ id, name: `Acme Org ${o}`, vertical: 'default', image_id: null, parent_id: null, locale: 'de_DE', created: z(T0 - 400 * DAY), _type: 'organization' })),
    events,
    venues: Array.from({ length: COUNTS.venues }, (_, k) => ({ id: String(900000 + k), name: `Hall ${k}`, capacity: 200, age_restriction: null, address: { address_1: `Street ${k}`, address_2: null, city: 'Berlin', region: 'BE', postal_code: '10115', country: 'DE', latitude: '52.5200', longitude: '13.4050' }, latitude: '52.5200', longitude: '13.4050' })),
    // Attendees and orders of the first organization only.
    attendees: Array.from({ length: COUNTS.attendees }, (_, k) => attendee(k, T0 + Math.floor((k * span) / (COUNTS.attendees - 1)))),
    orders: Array.from({ length: COUNTS.orders }, (_, k) => order(k, T0 + Math.floor((k * span) / (COUNTS.orders - 1)))),
    categories: ['Music', 'Business & Professional', 'Food & Drink', 'Science & Technology'].map((name, k) => ({ id: String(101 + k), name, name_localized: name, short_name: name.split(' ')[0], short_name_localized: name.split(' ')[0], resource_uri: `https://www.eventbriteapi.com/v3/categories/${101 + k}/` })),
  };

  // Pages of size page_size; the continuation is the next offset, encoded.
  const page = (key, rows, query) => {
    const size = Number(query.get('page_size') || 50);
    if (size > 200) return fail(400, 'ARGUMENTS_ERROR', 'page_size must be at most 200');
    const cont = query.get('continuation');
    let offset = 0;
    if (cont) {
      try { offset = JSON.parse(Buffer.from(cont, 'base64url').toString()).o; } catch (e) { return fail(400, 'INVALID_CONTINUATION_TOKEN', 'The continuation token is not valid'); }
    }
    const more = offset + size < rows.length;
    return { json: { [key]: rows.slice(offset, offset + size), pagination: { object_count: rows.length, page_number: Math.floor(offset / size) + 1, page_size: size, page_count: Math.max(1, Math.ceil(rows.length / size)), has_more_items: more, ...(more ? { continuation: Buffer.from(JSON.stringify({ o: offset + size })).toString('base64url') } : {}) } } };
  };
  const since = (rows, query) => {
    const c = query.get('changed_since');
    if (!c) return rows;
    if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(c)) return null;
    return rows.filter((r) => r.changed >= c);
  };

  const handler = (req) => {
    calls += 1;
    if (req.headers.authorization !== `Bearer ${TOKEN}`) return fail(401, 'INVALID_AUTH', 'The OAuth token you provided was invalid.');
    if (calls === 6) return { status: 429, headers: { 'retry-after': '1' }, json: { error: 'HIT_RATE_LIMIT', error_description: 'Hourly rate limit has been reached for this token.', status_code: 429 } };
    const p = req.path.replace(/^\/v3/, '');
    if (p === '/users/me/') return { json: data.me };
    if (p === '/users/me/organizations/') return page('organizations', data.organizations, req.query);
    if (p === '/categories/') return page('categories', data.categories, req.query);
    let m = /^\/organizations\/(\d+)\/(events|venues|attendees|orders)\/$/.exec(p);
    if (m) {
      const [, org, what] = m;
      if (!ORGS.includes(org)) return fail(404, 'NOT_FOUND', 'The organization you requested does not exist.');
      if (what === 'events') {
        if (req.query.get('status') !== 'all') return fail(400, 'ARGUMENTS_ERROR', 'status: all expected in this recording');
        return page('events', data.events.filter((e) => e.organization_id === org).sort((a, b) => a.created.localeCompare(b.created)), req.query);
      }
      if (what === 'venues') return page('venues', org === ORGS[0] ? data.venues : [], req.query);
      const rows = since(org === ORGS[0] ? data[what] : [], req.query);
      if (!rows) return fail(400, 'ARGUMENTS_ERROR', 'changed_since: Enter a valid date/time.');
      return page(what, rows, req.query);
    }
    m = /^\/events\/(\d+)\/ticket_classes\/$/.exec(p);
    if (m) {
      const e = data.events.find((x) => x.id === m[1]);
      if (!e) return fail(404, 'NOT_FOUND', 'The event you requested does not exist.');
      const classes = [{ id: `${e.id}01`, event_id: e.id, name: 'General admission', description: null, free: e.is_free, donation: false, cost: e.is_free ? null : money(1300), fee: e.is_free ? null : money(150), quantity_total: 90, quantity_sold: 40, minimum_quantity: 1, maximum_quantity: 10, hidden: false, on_sale_status: 'AVAILABLE', sales_start: e.created, sales_end: e.start.utc }];
      if (Number(e.id.slice(-3)) % 3 === 0) classes.push({ ...classes[0], id: `${e.id}02`, name: 'VIP', cost: e.is_free ? null : money(5000), quantity_total: 10, quantity_sold: 2 });
      return page('ticket_classes', classes, req.query);
    }
    return fail(404, 'NOT_FOUND', `Not found: ${p}`);
  };

  return {
    token: TOKEN,
    handler,
    data: () => data,
    // Six new attendees and three new orders, two attendees checked in, an
    // order refunded, and a new event.
    advance: () => {
      const now = Date.now();
      for (let j = 0; j < 6; j += 1) data.attendees.push(attendee(COUNTS.attendees + j, now - (6 - j) * 5 * MINUTE));
      for (let j = 0; j < 3; j += 1) data.orders.push(order(COUNTS.orders + j, now - (3 - j) * 5 * MINUTE));
      for (const k of [10, 20]) Object.assign(data.attendees[k], { status: 'Checked In', checked_in: true, changed: z(now - 3 * MINUTE) });
      Object.assign(data.orders[7], { status: 'refunded', changed: z(now - 2 * MINUTE) });
      const e = data.events[129];
      data.events.push({ ...e, id: '700000000999', name: { text: 'New meetup', html: 'New meetup' }, created: z(now - HOUR), changed: z(now - HOUR) });
    },
  };
};

module.exports = { createEventbriteApi, ORIGIN, ORGS };
