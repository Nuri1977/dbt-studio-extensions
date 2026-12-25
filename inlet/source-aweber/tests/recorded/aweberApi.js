'use strict';
// Recorded AWeber API 1.0 for the tests, written by hand in the shape of
// AWeber's API reference (api.aweber.com); NOT captured from a real account.
// Every name in it is made up.
//
// Sign-in: POST auth.aweber.com/oauth2/token with a refresh token gives a
// bearer access token. Collections answer { entries, total_size,
// next_collection_link } and take ws.start and ws.size; each list links to
// its subscribers. Errors are { error: { message, status } }; one 429 on the
// way.

const ORIGIN = 'https://api.aweber.com';
const AUTH_ORIGIN = 'https://auth.aweber.com';
const CLIENT_ID = 'aweber_recorded_client';
const CLIENT_SECRET = 'aweber_recorded_secret';
const REFRESH = 'aweber_recorded_refresh';
const HOUR = 3600000;
const iso = (t) => new Date(t).toISOString().replace('.000Z', '+00:00');
const B = `${ORIGIN}/1.0`;

const createAweberApi = () => {
  let calls = 0;
  let issued = 0;
  const T0 = Date.UTC(2026, 2, 1);
  const accounts = [{ id: 1234, uuid: 'acc-uuid', company: 'Bakery', lists_collection_link: `${B}/accounts/1234/lists`, self_link: `${B}/accounts/1234` }];
  const list = (id, name, n) => ({ id, uuid: `l-${id}`, name, unique_list_id: `awlist${id}`, total_subscribers: n, total_subscribed_subscribers: n, total_unsubscribed_subscribers: 0, total_unconfirmed_subscribers: 0, subscribers_collection_link: `${B}/accounts/1234/lists/${id}/subscribers`, self_link: `${B}/accounts/1234/lists/${id}` });
  const lists = [list(11, 'Newsletter', 140), list(12, 'Recipes', 15)];
  const sub = (l, k) => ({ id: l * 1000 + k, email: `s${k}@mail.example`, name: `Subscriber ${k}`, status: k % 12 === 0 ? 'unsubscribed' : 'subscribed', subscription_method: 'webform', subscription_url: 'https://bakery.example', ad_tracking: 'site', area_code: null, city: 'Bitola', region: null, country: 'North Macedonia', postal_code: null, latitude: 41.03, longitude: 21.33, misc_notes: '', tags: k % 3 ? [] : ['vip'], custom_fields: { Favorite: 'Bread' }, last_followup_message_number_sent: 1, is_verified: true, subscribed_at: iso(T0 + k * HOUR), unsubscribed_at: k % 12 === 0 ? iso(T0 + k * HOUR + 24 * HOUR) : null, verified_at: iso(T0 + k * HOUR), last_followup_sent_at: null, self_link: `${B}/accounts/1234/lists/${l}/subscribers/${l * 1000 + k}` });
  const subs = { 11: Array.from({ length: 140 }, (_, k) => sub(11, k)), 12: Array.from({ length: 15 }, (_, k) => sub(12, k)) };
  const broadcasts = { 11: [0, 1, 2].map((k) => ({ broadcast_id: 700 + k, subject: `Weekly ${k}`, status: 'sent', archive_url: `https://archive.example/${k}`, is_archived: true, click_tracking_enabled: true, total_opens: 60, total_clicks: 12, total_sent: 140, total_spam_complaints: 0, total_undelivered: 1, total_unsubscribes: 1, created_at: iso(T0 + k * 7 * 24 * HOUR), scheduled_for: null, sent_at: iso(T0 + k * 7 * 24 * HOUR + HOUR) })), 12: [] };

  const coll = (path, rows, q) => {
    const start = Number(q.get('ws.start') || 0);
    const size = Number(q.get('ws.size') || 100);
    const extra = [...q.entries()].filter(([k]) => !k.startsWith('ws.')).map(([k, v]) => `&${k}=${v}`).join('');
    return { json: { entries: rows.slice(start, start + size), start, total_size: rows.length, resource_type_link: `${B}/#x`, next_collection_link: start + size < rows.length ? `${B}${path}?ws.start=${start + size}&ws.size=${size}${extra}` : undefined } };
  };
  const auth = (req) => {
    const b = req.body || {};
    if (req.method !== 'POST' || req.path !== '/oauth2/token') return { status: 404, json: { error: 'not_found' } };
    if (b.client_id !== CLIENT_ID || b.client_secret !== CLIENT_SECRET) return { status: 401, json: { error: 'invalid_client', error_description: 'Invalid client credentials' } };
    if (b.grant_type !== 'refresh_token' || b.refresh_token !== REFRESH) return { status: 400, json: { error: 'invalid_grant', error_description: 'Invalid refresh token' } };
    issued += 1;
    return { json: { access_token: `aweber_access_${issued}`, token_type: 'bearer', expires_in: 7200, refresh_token: REFRESH } };
  };
  const handler = (req) => {
    if (!/^Bearer aweber_access_\d+$/.test(req.headers.authorization || '')) return { status: 401, json: { error: { status: 401, message: 'Invalid access token', type: 'UnauthorizedError' } } };
    calls += 1;
    if (calls === 3) return { status: 429, headers: { 'retry-after': '1' }, json: { error: { status: 429, message: 'Too many requests' } } };
    const p = req.path.replace('/1.0', '');
    if (p === '/accounts') return coll(p, accounts, req.query);
    if (p === '/accounts/1234/lists') return coll(p, lists, req.query);
    let m = p.match(/^\/accounts\/1234\/lists\/(\d+)\/subscribers$/);
    if (m && subs[m[1]]) return coll(p, subs[m[1]], req.query);
    m = p.match(/^\/accounts\/1234\/lists\/(\d+)\/broadcasts$/);
    if (m && broadcasts[m[1]]) {
      if (req.query.get('status') !== 'sent') return { status: 400, json: { error: { status: 400, message: 'status is required' } } };
      return coll(p, broadcasts[m[1]], req.query);
    }
    return { status: 404, json: { error: { status: 404, message: 'Not found' } } };
  };

  return { clientId: CLIENT_ID, clientSecret: CLIENT_SECRET, refresh: REFRESH, handler, auth, advance: () => { subs[12].push(sub(12, 15)); } };
};

module.exports = { createAweberApi, ORIGIN, AUTH_ORIGIN };
