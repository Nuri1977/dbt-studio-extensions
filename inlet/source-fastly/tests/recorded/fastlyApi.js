'use strict';
// Recorded Fastly API for the tests, written by hand in the shape of Fastly's
// API reference (fastly.com/documentation/reference/api); NOT captured from a
// real account. Every name in it is made up.
//
// https://api.fastly.com with "Fastly-Key: <token>". /service takes page and
// per_page and answers an array. /stats/service/<id>?by=day&from&to (Unix
// seconds) answers { status, data: [...] }. The TLS lists and /events are
// JSON:API: page[number], page[size] (at most 100), { data, links: { next } };
// /events takes filter[created_at][gte] and sort=created_at. Errors are
// { msg, detail } (JSON:API ones { errors: [...] }); one 429 on the way.

const ORIGIN = 'https://api.fastly.com';
const TOKEN = 'fastly-recorded-token-0000000000';
const DAY = 86400;
const iso = (t) => new Date(t * 1000).toISOString().replace(/\.\d{3}Z$/, 'Z');

const createFastlyApi = () => {
  let calls = 0;
  const NOW = Math.floor(Date.now() / 1000 / DAY) * DAY;
  const services = Array.from({ length: 3 }, (_, k) => ({ id: `svc${k}`, name: `www-${k}`, type: k === 2 ? 'wasm' : 'vcl', comment: '', customer_id: 'cust1', version: 10 + k, paused: false, created_at: iso(NOW - 400 * DAY), updated_at: iso(NOW - DAY), deleted_at: null }));
  // Daily stats for the last 60 days (the last one is today, still counting).
  let today = 1000;
  const stat = (s, t) => ({ service_id: s, start_time: t, requests: t === NOW ? today : 5000, hits: 4500, miss: 400, pass: 100, errors: 2, bandwidth: 1e8, body_size: 9e7, header_size: 1e7, status_2xx: 4900, status_3xx: 50, status_4xx: 48, status_5xx: 2, hit_ratio: 0.918 });
  const event = (k, t) => ({ id: `ev${String(k).padStart(4, '0')}`, type: 'event', attributes: { event_type: k % 3 ? 'version.activate' : 'user.login', description: `Event ${k}`, service_id: k % 3 ? `svc${k % 3}` : null, user_id: 'user1', ip: '203.0.113.9', admin: false, metadata: { version: k }, created_at: iso(t) } });
  // 240 audit events, two a day over the last 120 days, oldest first.
  const events = Array.from({ length: 240 }, (_, k) => event(k, NOW - (119 - Math.floor(k / 2)) * DAY + (k % 2) * 3600));
  const certificates = Array.from({ length: 4 }, (_, k) => ({ id: `cert${k}`, type: 'tls_certificate', attributes: { name: `acme-${k}`, issuer: "Let's Encrypt", serial_number: `0${k}`, signature_algorithm: 'SHA256-RSA', replace: false, not_before: iso(NOW - 30 * DAY), not_after: iso(NOW + 60 * DAY), created_at: iso(NOW - 30 * DAY), updated_at: iso(NOW - 30 * DAY) } }));
  const domains = Array.from({ length: 5 }, (_, k) => ({ id: `www${k}.acme.example`, type: 'tls_domain', relationships: { tls_certificates: { data: [{ id: `cert${k % 4}`, type: 'tls_certificate' }] } } }));

  const jsonApi = (req, rows) => {
    const size = Number(req.query.get('page[size]') || 20);
    if (size > 100) return { status: 400, json: { errors: [{ title: 'Bad request', detail: 'page[size] must be at most 100' }] } };
    const number = Number(req.query.get('page[number]') || 1);
    const links = {};
    if (number * size < rows.length) {
      const next = new URLSearchParams(req.query);
      next.set('page[number]', String(number + 1));
      links.next = `${ORIGIN}${req.path}?${next}`;
    }
    return { json: { data: rows.slice((number - 1) * size, number * size), links, meta: { total: rows.length } } };
  };

  const handler = (req) => {
    calls += 1;
    if (req.headers['fastly-key'] !== TOKEN) return { status: 401, json: { msg: 'Provided credentials are missing or invalid', detail: 'Invalid token' } };
    if (calls === 4) return { status: 429, headers: { 'retry-after': '1' }, json: { msg: 'Too Many Requests', detail: 'Rate limit exceeded' } };
    if (req.path === '/current_user') return { json: { id: 'user1', name: 'Dev One', customer_id: 'cust1' } };
    if (req.path === '/service') {
      const per = Number(req.query.get('per_page') || 20);
      const page = Number(req.query.get('page') || 1);
      return { json: services.slice((page - 1) * per, page * per) };
    }
    const m = /^\/stats\/service\/(svc\d+)$/.exec(req.path);
    if (m) {
      if (req.query.get('by') !== 'day') return { status: 400, json: { msg: 'Bad request', detail: 'by must be day' } };
      const from = Math.max(Number(req.query.get('from')), NOW - 59 * DAY);
      const to = Number(req.query.get('to'));
      const data = [];
      for (let t = Math.ceil(from / DAY) * DAY; t <= Math.min(to, NOW); t += DAY) data.push(stat(m[1], t));
      return { json: { status: 'success', msg: null, meta: { by: 'day' }, data } };
    }
    if (req.path === '/tls/certificates') return jsonApi(req, certificates);
    if (req.path === '/tls/domains') return jsonApi(req, domains);
    if (req.path === '/events') {
      if (req.query.get('sort') !== 'created_at') return { status: 400, json: { errors: [{ title: 'Bad request', detail: 'sort' }] } };
      const gte = req.query.get('filter[created_at][gte]');
      return jsonApi(req, events.filter((e) => !gte || e.attributes.created_at >= iso(Date.parse(gte) / 1000)));
    }
    return { status: 404, json: { msg: 'Record not found', detail: 'Cannot find what you asked for' } };
  };

  return {
    token: TOKEN,
    handler,
    // More traffic today, and a new audit event.
    advance: () => { today = 2500; events.push(event(240, NOW + 7200 + 1800)); },
  };
};

module.exports = { createFastlyApi, ORIGIN };
