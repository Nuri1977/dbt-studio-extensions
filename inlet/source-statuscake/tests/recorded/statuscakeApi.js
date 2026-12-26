'use strict';
// Recorded StatusCake API (v1) for the tests, written by hand in the shape of
// StatusCake's API reference (developers.statuscake.com); NOT captured from a
// real account. Every name in it is made up.
//
// Bearer token on https://api.statuscake.com/v1. Lists answer { data, metadata:
// { page, per_page, page_count, total_count } } and take page and limit (100 at
// most); an uptime check's history and alerts answer { data, links: { next } }
// and take limit, before and after (Unix seconds). Errors are { message };
// one 429 on the way.

const ORIGIN = 'https://api.statuscake.com';
const TOKEN = 'sc-token-123';
const HOUR = 3600000;
const iso = (t) => new Date(t).toISOString();

const createStatuscakeApi = () => {
  let calls = 0;
  const T0 = Date.now() - 20 * 24 * HOUR;
  const uptime = Array.from({ length: 3 }, (_, k) => ({ id: String(600 + k), name: `Site ${k}`, test_type: 'HTTP', website_url: `https://site${k}.example`, check_rate: 300, status: 'up', paused: false, uptime: 99.9, contact_groups: ['70'], tags: [] }));
  const history = [];
  const addRow = (test, t) => history.push({ test, created_at: iso(t), location: 'UK1', status_code: 200, performance: 150 });
  // 150 rows for the first check, 10 for each of the others, an hour apart.
  for (let k = 0; k < 150; k += 1) addRow('600', T0 + k * HOUR);
  for (const test of ['601', '602']) for (let k = 0; k < 10; k += 1) addRow(test, T0 + k * HOUR);
  const alerts = [{ test: '600', id: '9001', status: 'down', status_code: 500, triggered_at: iso(T0 + 5 * HOUR) }, { test: '600', id: '9002', status: 'up', status_code: 200, triggered_at: iso(T0 + 6 * HOUR) }];
  const ssl = [{ id: '700', website_url: 'https://site0.example', check_rate: 86400, paused: false, certificate_status: 'CERT_OK', issuer_common_name: 'Test CA', cipher: 'TLS_AES_128_GCM_SHA256', valid_from: iso(T0), valid_until: iso(T0 + 2000 * HOUR), alert_at: [7, 14, 30], contact_groups: [], updated_at: iso(T0) }];
  const pagespeed = [{ id: '800', name: 'Home speed', website_url: 'https://site0.example', check_rate: 3600, location_iso: 'UK', region: 'UK', paused: false, latest_stats: { loadtime: 1200, filesize: 300, requests: 20 }, contact_groups: [] }];
  const heartbeat = [{ id: '900', name: 'Nightly job', period: 86400, status: 'up', paused: false, contact_groups: [], tags: [] }];
  const groups = [{ id: '70', name: 'Ops', email_addresses: ['ops@example.com'], integrations: [] }];
  const lists = { uptime, ssl, pagespeed, heartbeat, 'contact-groups': groups };
  const handler = (req) => {
    if (req.headers.authorization !== `Bearer ${TOKEN}`) return { status: 401, json: { message: 'The provided API key is invalid' } };
    calls += 1;
    if (calls === 3) return { status: 429, headers: { 'retry-after': '1' }, json: { message: 'Too many requests' } };
    const q = req.query;
    const limit = Math.min(Number(q.get('limit') || 25), 100);
    const list = lists[req.path.replace('/v1/', '')];
    if (list) {
      const page = Number(q.get('page') || 1);
      return { json: { data: list.slice((page - 1) * limit, page * limit), metadata: { page, per_page: limit, page_count: Math.ceil(list.length / limit), total_count: list.length } } };
    }
    const m = /^\/v1\/uptime\/(\d+)\/(history|alerts)$/.exec(req.path);
    if (!m) return { status: 404, json: { message: 'Not found' } };
    const key = m[2] === 'history' ? 'created_at' : 'triggered_at';
    const after = Number(q.get('after') || 0) * 1000;
    const before = q.get('before') ? Number(q.get('before')) * 1000 : Infinity;
    const rows = (m[2] === 'history' ? history : alerts).filter((r) => r.test === m[1] && Date.parse(r[key]) > after && Date.parse(r[key]) < before).sort((a, b) => Date.parse(b[key]) - Date.parse(a[key])).slice(0, limit);
    const out = rows.map(({ test, ...r }) => r);
    let next;
    if (rows.length === limit) { const n = new URLSearchParams(q); n.set('before', String(Math.floor(Date.parse(rows[rows.length - 1][key]) / 1000))); next = `${ORIGIN}${req.path}?${n}`; }
    return { json: { data: out, links: { self: `${ORIGIN}${req.path}`, ...(next ? { next } : {}) } } };
  };
  return { token: TOKEN, handler, advance: () => addRow('602', Date.now() - 1000) };
};

module.exports = { createStatuscakeApi, ORIGIN };
