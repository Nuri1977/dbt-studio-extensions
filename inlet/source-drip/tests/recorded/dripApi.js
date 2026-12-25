'use strict';
// Recorded Drip REST API v2 (api.getdrip.com/v2/<account ID>) for the tests,
// written by hand from Drip's API documentation (developer.drip.com), in the
// shape it documents. NOT captured from a real account: every record here is
// sample data made up for the tests.
//
// HTTP basic sign-in with the API token as the user name; a wrong token is a
// 401 { errors: [{ code, message }] }. Lists answer { links, <things>: [...],
// meta: { page, count, total_pages, total_count } } and take page and per_page
// (at most 1000). Subscribers take status=all, subscribed_after, sort and
// direction. One 429.

const ORIGIN = 'https://api.getdrip.com';
const TOKEN = 'recordeddriptoken000000001';
const ACCOUNT = '9999999';
const DAY = 86400000;
const T0 = Date.parse('2025-01-01T00:00:00Z');
const iso = (t) => new Date(t).toISOString().replace('.000Z', 'Z');

const createDripApi = () => {
  let data;
  let calls = 0;
  // Subscriber k joined 2 hours after k-1, from 5 days before the start date.
  const subscriber = (k, at = T0 - 5 * DAY + k * 2 * 3600000) => ({ id: `z1togz2hcjrkpp5treip${k}`, status: k % 9 === 4 ? 'unsubscribed' : 'active', email: `buyer${k}@example.com`, first_name: `Buyer${k}`, last_name: null, time_zone: 'Europe/Skopje', utc_offset: 60, visitor_uuid: null, custom_fields: { plan: k % 3 ? 'free' : 'pro' }, tags: k % 2 ? ['Customer'] : [], ip_address: null, user_agent: null, lifetime_value: k % 3 ? 0 : 49.5, original_referrer: null, landing_url: null, prospect: k % 5 === 0, base_lead_score: 30, lead_score: k % 60, eu_consent: 'unknown', sms_number: null, sms_consent: false, created_at: iso(at) });
  const build = () => {
    data = {
      subscribers: Array.from({ length: 2100 }, (_, k) => subscriber(k)),
      campaigns: Array.from({ length: 7 }, (_, k) => ({ id: String(5100 + k), status: ['active', 'paused', 'draft'][k % 3], name: `Onboarding ${k}`, from_name: 'Acme', from_email: 'hi@example.com', postal_address: '', minutes_from_midnight: 540, localize_sending_time: true, days_of_the_week_mask: '0111110', start_immediately: true, double_optin: k === 0, send_to_confirmation_page: false, use_custom_confirmation_page: false, email_count: 3 + k, active_subscriber_count: 100 * k, unsubscribed_subscriber_count: k, created_at: iso(T0 - 60 * DAY) })),
      broadcasts: Array.from({ length: 130 }, (_, k) => ({ id: String(7000 + k), status: k < 120 ? 'sent' : k < 125 ? 'scheduled' : 'draft', name: `Weekly ${k}`, subject: `This week ${k}`, from_name: 'Acme', from_email: 'hi@example.com', send_at: k < 125 ? iso(T0 - 130 * DAY + k * DAY) : null, created_at: iso(T0 - 131 * DAY + k * DAY) })),
      workflows: Array.from({ length: 4 }, (_, k) => ({ id: String(8800 + k), name: `Cart recovery ${k}`, status: k === 3 ? 'draft' : 'active', created_at: iso(T0 - 40 * DAY), updated_at: iso(T0 - k * DAY) })),
    };
  };
  build();

  const handler = (req) => {
    if (req.headers.authorization !== `Basic ${Buffer.from(`${TOKEN}:`).toString('base64')}`) return { status: 401, json: { errors: [{ code: 'authentication_error', message: 'The API token is invalid' }] } };
    calls += 1;
    if (calls === 4) return { status: 429, headers: { 'retry-after': '1' }, json: { errors: [{ code: 'too_many_requests', message: 'API rate limit exceeded' }] } };
    if (req.path === `/v2/accounts/${ACCOUNT}`) return { json: { links: {}, accounts: [{ id: ACCOUNT, name: 'Acme Shop', url: 'www.example.com' }] } };
    const m = req.path.match(/^\/v2\/([0-9]+)\/([a-z]+)\/?$/);
    if (!m || m[1] !== ACCOUNT || !data[m[2]]) return { status: 404, json: { errors: [{ code: 'not_found_error', message: 'The resource you requested was not found' }] } };
    const p = m[2];
    const per = Number(req.query.get('per_page') ?? 100);
    if (!(per >= 1 && per <= 1000)) return { status: 422, json: { errors: [{ code: 'invalid_request_error', message: 'per_page must be between 1 and 1000' }] } };
    let rows = data[p];
    if (p !== 'workflows' && req.query.get('status') !== 'all') rows = rows.filter((r) => r.status === 'active' || r.status === 'sent');
    if (p === 'subscribers') {
      const after = req.query.get('subscribed_after');
      if (after) rows = rows.filter((s) => Date.parse(s.created_at) >= Date.parse(after));
      if (req.query.get('sort') === 'created_at') rows = rows.slice().sort((a, b) => (req.query.get('direction') === 'asc' ? 1 : -1) * (Date.parse(a.created_at) - Date.parse(b.created_at)));
    }
    const n = Number(req.query.get('page') ?? 1);
    const page = rows.slice((n - 1) * per, n * per);
    return { json: { links: {}, [p]: page, meta: { page: n, count: page.length, total_pages: Math.max(1, Math.ceil(rows.length / per)), total_count: rows.length } } };
  };

  return {
    token: TOKEN,
    account: ACCOUNT,
    origin: ORIGIN,
    handler,
    // Four new subscribers and a new draft broadcast.
    advance: () => {
      const now = Math.floor(Date.now() / 1000) * 1000;
      for (let k = 0; k < 4; k += 1) data.subscribers.push(subscriber(2100 + k, now - (4 - k) * 60000));
      data.broadcasts.push({ ...data.broadcasts[129], id: '7130', name: 'Holiday' });
    },
  };
};

module.exports = { createDripApi, ORIGIN };
