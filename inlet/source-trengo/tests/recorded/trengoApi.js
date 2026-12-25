'use strict';
// Recorded Trengo REST API v2 for the tests, written by hand in the shape of
// Trengo's API reference (developers.trengo.com); NOT captured from a real
// workspace. Every name in it is made up.
//
// Bearer token. Lists are Laravel pages: { data, links: { next }, meta },
// 25 a page. Times are UTC text without a zone. One 429 on the way.

const ORIGIN = 'https://app.trengo.com';
const TOKEN = 'trengo_recorded_token';
const BASE = `${ORIGIN}/api/v2`;

const createTrengoApi = () => {
  let calls = 0;
  const T0 = Date.now() - 30 * 24 * 3600000;
  const at = (h) => new Date(T0 + h * 3600000).toISOString().slice(0, 19).replace('T', ' ');
  const users = [1, 2, 3].map((k) => ({ id: k, name: `Agent ${k}`, first_name: 'Agent', last_name: String(k), email: `agent${k}@help.example`, phone: null, status: 'ACTIVE', is_online: k % 2, authorization: k === 1 ? 'ADMIN' : 'USER', locale_code: 'en', created_at: at(k) }));
  const teams = [{ id: 1, name: 'Support', assignment_mode: 'ROUND_ROBIN', users: [{ id: 1 }, { id: 2 }] }, { id: 2, name: 'Sales', assignment_mode: null, users: [{ id: 3 }] }];
  const channels = [{ id: 10, name: 'support@acme.example', title: 'Email', type: 'EMAIL', display_name: 'Acme Support', is_private: false }, { id: 11, name: 'Chat', title: 'Website chat', type: 'CHAT', display_name: 'Acme', is_private: false }];
  const contacts = [];
  const addContact = (k) => contacts.push({ id: 500 + k, name: `Customer ${k}`, full_name: `Customer ${k}`, email: `c${k}@mail.example`, phone: k % 2 ? '+38970000000' : null, is_private: false, profile: k % 3 ? [] : [{ id: 1, name: 'Acme' }], custom_field_data: { plan: 'pro' }, created_at: at(k) });
  for (let k = 0; k < 30; k += 1) addContact(k);
  const tickets = [];
  const messages = {};
  const addTicket = (k) => {
    const id = 9000 + k;
    tickets.unshift({ id, status: k % 3 ? 'CLOSED' : 'OPEN', subject: `Question ${k}`, channel: { id: k % 2 ? 10 : 11, type: k % 2 ? 'EMAIL' : 'CHAT' }, contact: { id: 500 + (k % 30), name: `Customer ${k % 30}` }, user_id: k % 3 ? 1 : null, team_id: 1, labels: k % 5 ? [] : [{ id: 7, name: 'vip' }], last_message_type: 'OUTBOUND', messages_count: k === 0 ? 30 : 3, created_at: at(k), updated_at: at(k + 1), closed_at: k % 3 ? at(k + 2) : null });
    messages[id] = Array.from({ length: k === 0 ? 30 : 3 }, (_, i) => ({ id: id * 100 + i, type: i % 2 ? 'OUTBOUND' : 'INBOUND', message: `Message ${i} on ${k}`, agent: i % 2 ? { id: 1 } : null, contact: i % 2 ? null : { id: 500 + (k % 30) }, attachments: [], created_at: at(k + i / 100) }));
  };
  for (let k = 0; k < 40; k += 1) addTicket(k);

  const page = (rows, req) => {
    const n = Number(req.query.get('page') || 1);
    const last = Math.max(1, Math.ceil(rows.length / 25));
    const params = new URLSearchParams(req.query); params.set('page', String(n + 1));
    return { json: { data: rows.slice((n - 1) * 25, n * 25), links: { first: null, last: null, prev: null, next: n < last ? `${BASE}${req.path.replace('/api/v2', '')}?${params}` : null }, meta: { current_page: n, last_page: last, per_page: 25, total: rows.length } } };
  };
  const handler = (req) => {
    if (req.headers.authorization !== `Bearer ${TOKEN}`) return { status: 401, json: { message: 'Unauthenticated.' } };
    calls += 1;
    if (calls === 3) return { status: 429, headers: { 'retry-after': '1' }, json: { message: 'Too Many Attempts.' } };
    const p = req.path.replace('/api/v2', '');
    if (p === '/users') return page(users, req);
    if (p === '/teams') return page(teams, req);
    if (p === '/channels') return page(channels, req);
    if (p === '/contacts') return page(contacts, req);
    if (p === '/tickets') return page(tickets, req);
    const m = p.match(/^\/tickets\/(\d+)\/messages$/);
    if (m && messages[m[1]]) return page(messages[m[1]], req);
    return { status: 404, json: { message: 'Not found' } };
  };
  return { token: TOKEN, handler, advance: () => { addTicket(40); addContact(30); } };
};

module.exports = { createTrengoApi, ORIGIN };
