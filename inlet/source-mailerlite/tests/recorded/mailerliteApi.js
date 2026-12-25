'use strict';
// Recorded MailerLite API (connect.mailerlite.com/api) for the tests, written
// by hand from MailerLite's API reference (developers.mailerlite.com), in the
// shape it documents. NOT captured from a real account: every record here is
// sample data made up for the tests.
//
// Bearer token; a wrong one is a 401 { message: 'Unauthenticated.' }. Lists
// answer { data, links, meta }: subscribers page by cursor (meta.next_cursor),
// the rest by page and limit (meta.current_page, meta.last_page). Campaigns
// need filter[status] (sent, draft or ready). Times are 'YYYY-MM-DD HH:MM:SS'
// in UTC. One 429 on the way.

const ORIGIN = 'https://connect.mailerlite.com';
const TOKEN = 'recorded-mailerlite-token-0001';
const DAY = 86400000;
const T0 = Date.parse('2025-01-01T00:00:00Z');
const ts = (t) => new Date(t).toISOString().slice(0, 19).replace('T', ' ');
const STATUSES = ['active', 'active', 'active', 'unsubscribed', 'bounced'];
const rate = (f) => ({ float: f, string: `${(f * 100).toFixed(2)}%` });

const createMailerliteApi = () => {
  let data;
  let calls = 0;
  const subscriber = (k, at = T0 + k * 3600000) => ({
    id: String(100000 + k), email: `reader${k}@example.com`, status: STATUSES[k % 5], source: k % 4 ? 'api' : 'import',
    sent: k % 30, opens_count: k % 12, clicks_count: k % 5, open_rate: 0.4, click_rate: 0.1, ip_address: null,
    subscribed_at: ts(at), unsubscribed_at: STATUSES[k % 5] === 'unsubscribed' ? ts(at + DAY) : null, created_at: ts(at), updated_at: ts(at + DAY), opted_in_at: k % 3 ? null : ts(at),
    fields: { name: `Reader ${k}`, city: k % 2 ? 'Skopje' : null }, groups: [{ id: String(500 + (k % 5)), name: `Group ${k % 5}` }],
  });
  const build = () => {
    data = {
      subscribers: Array.from({ length: 250 }, (_, k) => subscriber(k)),
      groups: Array.from({ length: 5 }, (_, k) => ({ id: String(500 + k), name: `Group ${k}`, active_count: 40 + k, sent_count: 10, opens_count: 5, open_rate: rate(0.5), clicks_count: 2, click_rate: rate(0.2), unsubscribed_count: 1, unconfirmed_count: 0, bounced_count: 0, junk_count: 0, created_at: ts(T0 - 30 * DAY) })),
      segments: Array.from({ length: 3 }, (_, k) => ({ id: String(700 + k), name: `Segment ${k}`, total: 10 * (k + 1), open_rate: rate(0.3), click_rate: rate(0.05), created_at: ts(T0 - 10 * DAY) })),
      campaigns: Array.from({ length: 12 }, (_, k) => ({ id: String(900 + k), account_id: '42', name: `Newsletter ${k}`, type: k % 4 ? 'regular' : 'ab', status: k < 6 ? 'sent' : k < 10 ? 'draft' : 'ready', emails: [{ subject: `Issue ${k}`, from: 'news@example.com' }], stats: { sent: k < 6 ? 200 : 0, opens_count: k < 6 ? 80 : 0 }, created_at: ts(T0 + k * DAY), updated_at: ts(T0 + k * DAY), scheduled_for: null, started_at: k < 6 ? ts(T0 + k * DAY + 3600000) : null, finished_at: k < 6 ? ts(T0 + k * DAY + 7200000) : null })),
      automations: Array.from({ length: 4 }, (_, k) => ({ id: String(1100 + k), name: `Welcome ${k}`, enabled: k !== 3, trigger_data: { trigger: 'subscriber_joins_group', group_id: String(500 + k) }, stats: { completed_subscribers_count: 10 * k }, emails_count: 2 + k, created_at: ts(T0 - 50 * DAY) })),
    };
  };
  build();

  const handler = (req) => {
    if (req.headers.authorization !== `Bearer ${TOKEN}`) return { status: 401, json: { message: 'Unauthenticated.' } };
    calls += 1;
    if (calls === 3) return { status: 429, headers: { 'retry-after': '1' }, json: { message: 'Too Many Attempts.' } };
    const p = req.path.replace(/^\/api\//, '').replace(/\/+$/, '');
    if (!data[p]) return { status: 404, json: { message: 'Not found.' } };
    const limit = Number(req.query.get('limit') ?? 25);
    if (!(limit >= 1 && limit <= 1000)) return { status: 422, json: { message: 'The limit must be between 1 and 1000.' } };
    if (p === 'subscribers') {
      const from = Number(req.query.get('cursor') ? Buffer.from(req.query.get('cursor'), 'base64').toString() : 0);
      const page = data.subscribers.slice(from, from + limit);
      const more = from + limit < data.subscribers.length;
      const next = more ? Buffer.from(String(from + limit)).toString('base64') : null;
      return { json: { data: page, links: { next: next ? `${ORIGIN}/api/subscribers?cursor=${next}` : null }, meta: { path: `${ORIGIN}/api/subscribers`, per_page: limit, next_cursor: next, prev_cursor: null } } };
    }
    let rows = data[p];
    if (p === 'campaigns') {
      const status = req.query.get('filter[status]') ?? 'sent';
      rows = rows.filter((c) => c.status === status);
    }
    const n = Number(req.query.get('page') ?? 1);
    const last = Math.max(1, Math.ceil(rows.length / limit));
    return { json: { data: rows.slice((n - 1) * limit, n * limit), meta: { current_page: n, last_page: last, per_page: limit, total: rows.length } } };
  };

  return {
    token: TOKEN,
    origin: ORIGIN,
    handler,
    data: () => data,
    // Three new subscribers and a new draft campaign.
    advance: () => {
      for (let k = 0; k < 3; k += 1) data.subscribers.push(subscriber(250 + k, Date.now() - k * 60000));
      data.campaigns.push({ ...data.campaigns[6], id: '912', name: 'Holiday draft' });
    },
  };
};

module.exports = { createMailerliteApi, ORIGIN };
