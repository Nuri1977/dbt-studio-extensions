'use strict';
// Recorded Aircall API (v1) for the tests, written by hand in the shape of
// Aircall's own API documentation (developer.aircall.io); NOT captured from
// a real account. Every name, number and call in it is made up.
//
// https://api.aircall.io/v1, HTTP Basic with the API ID and API token.
// Lists take page (from 1) and per_page (at most 50) and answer
// { <name>: [...], meta: { total, count, current_page, per_page,
// next_page_link, previous_page_link } }; next_page_link is null on the last
// page. Calls take from and to (seconds since 1970) and order. Times are
// seconds since 1970 for calls, ISO text elsewhere. Errors are
// { error, troubleshoot }; one 429 on the way.

const ORIGIN = 'https://api.aircall.io';
const ID = 'recordedApiId0000';
const TOKEN = 'recordedApiToken0000000000';
const MINUTE = 60000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

const fail = (status, error, troubleshoot) => ({ status, json: { error, troubleshoot } });

const createAircallApi = () => {
  let calls = 0;
  const NOW = Date.now();
  const MIDNIGHT = Math.floor(NOW / DAY) * DAY;
  const call = (k, t) => {
    const s = Math.floor(t / 1000);
    const answered = k % 5 !== 0;
    return { id: 800000 + k, direct_link: `https://api.aircall.io/v1/calls/${800000 + k}`, direction: k % 2 ? 'inbound' : 'outbound', status: 'done', missed_call_reason: answered ? null : 'no_available_agent', started_at: s, answered_at: answered ? s + 8 : null, ended_at: s + 8 + (k % 600), duration: 8 + (k % 600), raw_digits: `+1 415-555-${String(k % 10000).padStart(4, '0')}`, user: answered ? { id: 10 + (k % 8), name: '' } : null, number: { id: 60 + (k % 3), digits: '' }, contact: k % 4 ? null : { id: 3000 + (k % 120) }, assigned_to: null, archived: false, cost: '0.0', country_code_a2: 'US', recording: answered ? `https://recordings.example/${k}.mp3` : null, voicemail: answered ? null : `https://voicemails.example/${k}.mp3`, tags: k % 6 ? [] : [{ id: 1, name: 'sales' }], teams: [{ id: 70 }], comments: [] };
  };
  // A call every two hours for 60 days, the newest two hours before UTC
  // midnight (720).
  const list = Array.from({ length: 720 }, (_, k) => call(k, MIDNIGHT - 2 * HOUR - (719 - k) * 2 * HOUR + 30000));
  const iso = (t) => new Date(t).toISOString();
  const data = {
    company: { company: { name: 'Acme Support', users_count: 8, numbers_count: 3 } },
    users: Array.from({ length: 8 }, (_, k) => ({ id: 10 + k, direct_link: '', name: `Agent ${k}`, email: `agent${k}@acme.example`, available: k % 2 === 0, availability_status: 'available', language: 'en-US', time_zone: 'America/Los_Angeles', state: 'always_opened', created_at: iso(Date.parse('2024-01-01T00:00:00Z') + k * DAY) })),
    numbers: Array.from({ length: 3 }, (_, k) => ({ id: 60 + k, direct_link: '', name: `Line ${k}`, digits: `+1 415-555-01${k}0`, country: 'US', time_zone: 'America/Los_Angeles', open: true, availability_status: 'open', is_ivr: k === 0, live_recording_activated: true, priority: null, created_at: '2024-01-02T00:00:00.000Z' })),
    teams: [{ id: 70, name: 'Support', users: [{ id: 10 }, { id: 11 }], created_at: '2024-01-03T00:00:00.000Z' }, { id: 71, name: 'Sales', users: [{ id: 12 }], created_at: '2024-01-03T00:00:00.000Z' }],
    contacts: Array.from({ length: 120 }, (_, k) => ({ id: 3000 + k, first_name: `Caller${k}`, last_name: 'Customer', company_name: `Client ${k % 10}`, information: '', is_shared: true, phone_numbers: [{ id: k, label: 'Work', value: `+14155550${String(k).padStart(3, '0')}` }], emails: [], created_at: Math.floor(Date.parse('2025-01-01T00:00:00Z') / 1000) + k * 3600, updated_at: Math.floor(Date.parse('2025-06-01T00:00:00Z') / 1000) + k * 3600 })),
    tags: [{ id: 1, name: 'sales', color: '#00B388', description: '' }, { id: 2, name: 'support', color: '#FF0000', description: 'Help requests' }],
  };

  const page = (req, rows, key, keep = '') => {
    const per = Number(req.query.get('per_page') || 20);
    if (per > 50) return fail(400, 'Bad request', 'per_page must be at most 50');
    const n = Number(req.query.get('page') || 1);
    const items = rows.slice((n - 1) * per, n * per);
    const link = (m) => `${ORIGIN}${req.path}?page=${m}&per_page=${per}${keep}`;
    return { json: { [key]: items, meta: { total: rows.length, count: items.length, current_page: n, per_page: per, next_page_link: n * per < rows.length ? link(n + 1) : null, previous_page_link: n > 1 ? link(n - 1) : null } } };
  };

  const handler = (req) => {
    calls += 1;
    const auth = Buffer.from(String(req.headers.authorization || '').replace(/^Basic /, ''), 'base64').toString();
    if (auth !== `${ID}:${TOKEN}`) return fail(401, 'Unauthorized', 'Wrong api_id or api_token');
    if (calls === 6) return { status: 429, headers: { 'retry-after': '1' }, json: { error: 'Too Many Requests', troubleshoot: 'Rate limit reached' } };
    const p = req.path.replace(/^\/v1/, '');
    if (p === '/company') return { json: data.company };
    if (p === '/calls') {
      const from = Number(req.query.get('from'));
      const to = req.query.has('to') ? Number(req.query.get('to')) : Infinity;
      if (!Number.isFinite(from)) return fail(400, 'Bad request', 'from must be a timestamp');
      const rows = list.filter((c) => c.started_at >= from && c.started_at <= to).sort((a, b) => a.started_at - b.started_at);
      return page(req, rows, 'calls', `&from=${from}&to=${req.query.get('to')}&order=asc`);
    }
    const key = p.slice(1);
    if (data[key]) return page(req, data[key], key);
    return fail(404, 'Not found', p);
  };

  return {
    id: ID,
    token: TOKEN,
    handler,
    // Two new calls today; a new contact.
    advance: () => {
      const now = Date.now();
      list.push(call(5000, now - 30 * MINUTE), call(5001, now - 10 * MINUTE));
      data.contacts.push({ ...data.contacts[0], id: 3999, first_name: 'New' });
    },
  };
};

module.exports = { createAircallApi, ORIGIN };
