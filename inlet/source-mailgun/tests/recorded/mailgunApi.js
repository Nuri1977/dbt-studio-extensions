'use strict';
// Recorded Mailgun API for the tests, written by hand in the shape of
// Mailgun's own API documentation (documentation.mailgun.com); NOT captured
// from a real account. Every domain, address and event in it is made up.
//
// https://api.eu.mailgun.net (an account in the EU region), HTTP Basic with
// the user "api" and the private key. GET /v4/domains takes limit and skip
// and answers { total_count, items }. Events (GET /v3/{domain}/events) take
// begin (seconds since 1970, inclusive), ascending and limit (at most 300),
// and answer { items, paging: { next, ... } }; the next link keeps working
// and gives an empty page at the end. Suppression lists (bounces,
// unsubscribes, complaints) and mailing lists page the same way with
// limit (at most 1000) and the address to go on after. Errors are
// { message }; one 429 on the way.

const ORIGIN = 'https://api.eu.mailgun.net';
const KEY = 'key-recorded0000000000000000000000';
const MINUTE = 60000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const DOMAINS = ['mg.acme.example', 'news.acme.example', 'sandbox0a1b2c.mailgun.org'];
const KINDS = ['accepted', 'delivered', 'delivered', 'opened', 'clicked', 'failed'];

const rfc = (t) => new Date(t).toUTCString();
const fail = (status, message) => ({ status, json: { message } });

const createMailgunApi = () => {
  let calls = 0;
  const NOW = Date.now();
  const MIDNIGHT = Math.floor(NOW / DAY) * DAY;
  const event = (d, k, t) => {
    const kind = KINDS[k % KINDS.length];
    return {
      id: `ev-${d}-${String(k).padStart(5, '0')}`, event: kind, timestamp: t / 1000 + 0.25, 'log-level': kind === 'failed' ? 'error' : 'info',
      recipient: `person${k % 90}@example.com`, 'recipient-domain': 'example.com', severity: kind === 'failed' ? (k % 2 ? 'permanent' : 'temporary') : undefined, reason: kind === 'failed' ? 'bounce' : undefined,
      message: { headers: { 'message-id': `${k}.${d}@${DOMAINS[d]}`, subject: `Newsletter ${k % 12}`, from: `news@${DOMAINS[d]}`, to: `person${k % 90}@example.com` }, size: 2000 + k },
      'delivery-status': kind === 'delivered' || kind === 'failed' ? { code: kind === 'failed' ? 550 : 250, message: kind === 'failed' ? 'mailbox unavailable' : 'OK' } : undefined,
      tags: k % 4 ? ['newsletter'] : [], 'user-variables': { campaign: `c${k % 5}` }, url: kind === 'clicked' ? 'https://acme.example/offer' : undefined,
      ip: '192.0.2.10', geolocation: kind === 'opened' ? { country: 'DE', region: 'BE', city: 'Berlin' } : undefined, 'client-info': kind === 'opened' ? { 'client-type': 'browser', 'device-type': 'desktop' } : undefined,
    };
  };
  // Domain 0: an event every 30 minutes for 40 days (1,420 in the last 30);
  // domain 1: one an hour for 250 hours from 20 days ago; domain 2 none.
  const events = [
    Array.from({ length: 1900 }, (_, k) => event(0, k, MIDNIGHT - 40 * DAY + k * 30 * MINUTE + 7 * MINUTE)),
    Array.from({ length: 250 }, (_, k) => event(1, k, MIDNIGHT - 20 * DAY + k * HOUR + MINUTE)),
    [],
  ];
  const addr = (p, k) => `${p}${String(k).padStart(4, '0')}@example.com`;
  const data = {
    domains: DOMAINS.map((name, i) => ({ id: `dom${i}`, name, state: i < 2 ? 'active' : 'unverified', type: i < 2 ? 'custom' : 'sandbox', created_at: rfc(Date.parse('2024-03-01T10:00:00Z') + i * DAY), smtp_login: `postmaster@${name}`, spam_action: 'disabled', wildcard: false, is_disabled: false, require_tls: i === 0, skip_verification: false, web_scheme: 'https', web_prefix: 'email' })),
    bounces: [Array.from({ length: 1050 }, (_, k) => ({ address: addr('bounce', k), code: k % 3 ? '550' : '554', error: 'No such mailbox', created_at: rfc(Date.parse('2025-06-01T00:00:00Z') + k * HOUR) })), [], []],
    unsubscribes: [Array.from({ length: 40 }, (_, k) => ({ address: addr('unsub', k), tags: ['*'], created_at: rfc(Date.parse('2025-07-01T00:00:00Z') + k * DAY) })), Array.from({ length: 5 }, (_, k) => ({ address: addr('news', k), tags: ['newsletter'], created_at: rfc(Date.parse('2025-08-01T00:00:00Z') + k * DAY) })), []],
    complaints: [Array.from({ length: 7 }, (_, k) => ({ address: addr('angry', k), count: k + 1, created_at: rfc(Date.parse('2025-09-01T00:00:00Z') + k * DAY) })), [], []],
    lists: Array.from({ length: 3 }, (_, k) => ({ address: `list${k}@mg.acme.example`, name: `List ${k}`, description: '', access_level: k ? 'members' : 'readonly', reply_preference: 'list', members_count: 100 * k, created_at: rfc(Date.parse('2024-05-01T00:00:00Z') + k * DAY) })),
  };

  const pageAfter = (rows, req, path) => {
    const limit = Number(req.query.get('limit') || 100);
    if (limit > 1000) return fail(400, 'limit must be at most 1000');
    const after = req.query.get('address');
    const sorted = rows.slice().sort((a, b) => a.address.localeCompare(b.address));
    const items = sorted.filter((r) => !after || r.address > after).slice(0, limit);
    const next = `${ORIGIN}${path}?page=next&limit=${limit}${items.length ? `&address=${encodeURIComponent(items[items.length - 1].address)}` : after ? `&address=${encodeURIComponent(after)}` : ''}`;
    return { json: { items, paging: { first: `${ORIGIN}${path}?page=first&limit=${limit}`, last: `${ORIGIN}${path}?page=last&limit=${limit}`, next, previous: `${ORIGIN}${path}?page=prev&limit=${limit}` } } };
  };

  const handler = (req) => {
    calls += 1;
    const auth = Buffer.from(String(req.headers.authorization || '').replace(/^Basic /, ''), 'base64').toString();
    if (auth !== `api:${KEY}`) return fail(401, 'Invalid private key');
    if (calls === 7) return { status: 429, headers: { 'retry-after': '1' }, json: { message: 'Too many requests' } };
    const p = req.path;
    if (p === '/v4/domains') {
      const limit = Number(req.query.get('limit') || 100);
      const skip = Number(req.query.get('skip') || 0);
      return { json: { total_count: data.domains.length, items: data.domains.slice(skip, skip + limit) } };
    }
    if (p === '/v3/lists/pages') return pageAfter(data.lists, req, p);
    let m = /^\/v3\/([^/]+)\/events$/.exec(p);
    if (m) {
      const d = DOMAINS.indexOf(m[1]);
      if (d < 0) return fail(404, 'Domain not found');
      const limit = Number(req.query.get('limit') || 100);
      if (limit > 300) return fail(400, 'limit must be at most 300');
      if (req.query.get('ascending') !== 'yes') return fail(400, 'expected ascending=yes in the recorded API');
      const begin = Number(req.query.get('begin'));
      if (!Number.isFinite(begin)) return fail(400, 'begin: invalid');
      const offset = Number(req.query.get('after') || 0);
      const rows = events[d].filter((e) => e.timestamp >= begin).sort((a, b) => a.timestamp - b.timestamp);
      const items = rows.slice(offset, offset + limit);
      return { json: { items, paging: { next: `${ORIGIN}${p}?page=next&ascending=yes&begin=${begin}&limit=${limit}&after=${offset + items.length}`, previous: `${ORIGIN}${p}?page=prev` } } };
    }
    m = /^\/v3\/([^/]+)\/(bounces|unsubscribes|complaints)$/.exec(p);
    if (m) {
      const d = DOMAINS.indexOf(m[1]);
      if (d < 0) return fail(404, 'Domain not found');
      return pageAfter(data[m[2]][d], req, p);
    }
    return fail(404, `Not found: ${p}`);
  };

  return {
    key: KEY,
    handler,
    data: () => data,
    // Three new events on the first domain and one on the second, a new
    // bounce.
    advance: () => {
      const now = Date.now();
      events[0].push(event(0, 5000, now - 30 * MINUTE), event(0, 5001, now - 20 * MINUTE), event(0, 5002, now - 10 * MINUTE));
      events[1].push(event(1, 5000, now - 5 * MINUTE));
      data.bounces[0].push({ address: addr('bounce', 9999), code: '550', error: 'No such mailbox', created_at: rfc(now) });
    },
  };
};

module.exports = { createMailgunApi, ORIGIN, DOMAINS };
