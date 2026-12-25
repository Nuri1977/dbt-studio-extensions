'use strict';
// Recorded Kit API v4 (api.kit.com/v4) for the tests, written by hand from
// Kit's developer documentation (developers.kit.com), in the shape it
// documents. NOT captured from a real account: every record here is sample
// data made up for the tests.
//
// The key goes in X-Kit-Api-Key; a wrong one is a 401 { errors: [...] }.
// Lists answer { <things>: [...], pagination: { has_next_page, end_cursor,
// per_page } } and take per_page (at most 1000) and after. GET /subscribers
// takes status=all, created_after and sort_field=created_at. One 429.

const ORIGIN = 'https://api.kit.com';
const KEY = 'kit_recorded_0000000000000001';
const DAY = 86400000;
const T0 = Date.parse('2025-01-01T00:00:00Z');
const iso = (t) => new Date(t).toISOString().replace('.000Z', 'Z');
const STATES = ['active', 'active', 'active', 'inactive', 'bounced', 'cancelled'];

const createKitApi = () => {
  let data;
  let calls = 0;
  // Subscriber k joined 6 hours after k-1, from 10 days before the start date.
  const subscriber = (k, at = T0 - 10 * DAY + k * 6 * 3600000) => ({ id: 3000 + k, first_name: k % 4 ? `Reader ${k}` : null, email_address: `reader${k}@example.com`, state: STATES[k % 6], created_at: iso(at), fields: { company: k % 2 ? 'Acme' : null } });
  const build = () => {
    data = {
      subscribers: Array.from({ length: 1200 }, (_, k) => subscriber(k)),
      tags: Array.from({ length: 8 }, (_, k) => ({ id: 40 + k, name: `tag-${k}`, created_at: iso(T0 - 100 * DAY) })),
      forms: Array.from({ length: 5 }, (_, k) => ({ id: 60 + k, uid: `f${k}abc`, name: `Form ${k}`, type: k % 2 ? 'embed' : 'hosted', format: k % 2 ? 'inline' : null, embed_js: '', embed_url: `https://example.kit.com/f${k}abc`, archived: k === 4, created_at: iso(T0 - 90 * DAY) })),
      sequences: Array.from({ length: 3 }, (_, k) => ({ id: 80 + k, name: `Course ${k}`, hold: k === 2, repeat: false, created_at: iso(T0 - 80 * DAY) })),
      broadcasts: Array.from({ length: 20 }, (_, k) => ({ id: 90 + k, created_at: iso(T0 + k * DAY), subject: `Letter ${k}`, preview_text: 'This week', description: null, content: '<p>Hi</p>', public: k % 2 === 0, published_at: k < 15 ? iso(T0 + k * DAY + 3600000) : null, send_at: k < 15 ? iso(T0 + k * DAY + 3600000) : null, thumbnail_alt_text: null, thumbnail_url: null, email_address: 'me@example.com', email_template: { id: 2, name: 'Text only' }, subscriber_filter: [{ all: [{ type: 'all_subscribers' }] }] })),
    };
  };
  build();

  const handler = (req) => {
    if (req.headers['x-kit-api-key'] !== KEY) return { status: 401, json: { errors: ['The API key is invalid'] } };
    calls += 1;
    if (calls === 5) return { status: 429, headers: { 'retry-after': '1' }, json: { errors: ['Too many requests'] } };
    const p = req.path.replace(/^\/v4\//, '').replace(/\/+$/, '');
    if (p === 'account') return { json: { user: { email: 'me@example.com' }, account: { id: 7, name: 'Acme Letters', plan_type: 'creator' } } };
    if (!data[p]) return { status: 404, json: { errors: ['Not Found'] } };
    const per = Number(req.query.get('per_page') ?? 500);
    if (!(per >= 1 && per <= 1000)) return { status: 422, json: { errors: ['per_page must be between 1 and 1000'] } };
    let rows = data[p];
    if (p === 'subscribers') {
      if (req.query.get('status') !== 'all') rows = rows.filter((s) => s.state === 'active');
      const after = req.query.get('created_after');
      if (after) rows = rows.filter((s) => Date.parse(s.created_at) >= Date.parse(after));
      if (req.query.get('sort_field') === 'created_at') rows = rows.slice().sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at) || a.id - b.id);
    }
    const from = req.query.get('after') ? Number(Buffer.from(req.query.get('after'), 'base64').toString()) : 0;
    const page = rows.slice(from, from + per);
    const more = from + per < rows.length;
    return { json: { [p]: page, pagination: { has_previous_page: from > 0, has_next_page: more, start_cursor: Buffer.from(String(from)).toString('base64'), end_cursor: Buffer.from(String(from + page.length)).toString('base64'), per_page: per } } };
  };

  return {
    key: KEY,
    origin: ORIGIN,
    handler,
    // Six new subscribers and a new broadcast.
    advance: () => {
      const now = Math.floor(Date.now() / 1000) * 1000;
      for (let k = 0; k < 6; k += 1) data.subscribers.push(subscriber(1200 + k, now - (6 - k) * 60000));
      data.broadcasts.push({ ...data.broadcasts[0], id: 110, subject: 'Holiday letter', created_at: iso(now) });
    },
  };
};

module.exports = { createKitApi, ORIGIN };
