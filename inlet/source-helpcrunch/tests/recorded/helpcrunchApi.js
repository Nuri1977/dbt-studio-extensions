'use strict';
// Recorded HelpCrunch REST API v1 for the tests, written by hand in the shape
// of HelpCrunch's API reference (docs.helpcrunch.com/en/rest-api-v1); NOT
// captured from a real organization. Every name in it is made up.
//
// Bearer API key. Lists are { data, meta: { total, limit, offset } }, read
// with offset and limit (100 at most). Times are Unix seconds. One 429.

const ORIGIN = 'https://api.helpcrunch.com';
const KEY = 'helpcrunch_recorded_key';

const createHelpcrunchApi = () => {
  let calls = 0;
  const T0 = Math.floor(Date.now() / 1000) - 30 * 86400;
  const customers = [];
  const addCustomer = (k) => customers.push({ id: 100 + k, userId: k % 2 ? `u-${k}` : null, name: `Customer ${k}`, email: `c${k}@mail.example`, phone: null, company: k % 3 ? null : 'Acme', city: 'Skopje', country: 'MK', language: 'en', unsubscribed: false, tagsData: k % 4 ? [] : [{ name: 'vip', color: 'red' }], customData: [{ property: 'plan', value: 'pro' }], firstSeen: T0 + k * 600, lastSeen: T0 + k * 900, createdAt: T0 + k * 600 });
  for (let k = 0; k < 130; k += 1) addCustomer(k);
  const chats = [];
  const messages = {};
  const addChat = (k) => {
    const id = 7000 + k;
    chats.push({ id, status: k % 2 ? 5 : 1, customer: { id: 100 + (k % 130) }, assignee: k % 3 ? { id: 1 } : null, department: { id: 2 }, application: { id: 3 }, rating: k % 5 ? null : 'good', lastMessageText: 'Thanks!', createdAt: T0 + k * 3600, closedAt: k % 2 ? T0 + k * 3600 + 600 : null, lastMessageAt: T0 + k * 3600 + 300 });
    messages[id] = Array.from({ length: k === 0 ? 120 : 2 }, (_, i) => ({ id: i + 1, from: i % 2 ? 'agent' : 'customer', type: 'message', text: `Message ${i} in ${k}`, read: true, agent: i % 2 ? { id: 1 } : null, createdAt: T0 + k * 3600 + i }));
  };
  for (let k = 0; k < 60; k += 1) addChat(k);
  const departments = [{ id: 2, name: 'Support', isDefault: true }, { id: 4, name: 'Billing', isDefault: false }];
  const agents = [1, 2, 3].map((k) => ({ id: k, name: `Agent ${k}`, email: `agent${k}@help.example`, role: k === 1 ? 'admin' : 'agent', status: 'online', departments: [2] }));

  const list = (rows, req) => {
    const offset = Number(req.query.get('offset') || 0);
    const limit = Math.min(100, Number(req.query.get('limit') || 20));
    return { json: { data: rows.slice(offset, offset + limit), meta: { total: rows.length, limit, offset } } };
  };
  const handler = (req) => {
    if (req.headers.authorization !== `Bearer ${KEY}`) return { status: 401, json: { errors: [{ code: 'unauthorized', message: 'Invalid API key' }] } };
    calls += 1;
    if (calls === 3) return { status: 429, headers: { 'retry-after': '1' }, json: { errors: [{ message: 'Too many requests' }] } };
    const p = req.path.replace('/v1', '');
    if (p === '/customers') return list(customers, req);
    if (p === '/chats') return list(chats, req);
    if (p === '/departments') return { json: { data: departments } };
    if (p === '/agents') return { json: { data: agents } };
    const m = p.match(/^\/chats\/(\d+)\/messages$/);
    if (m && messages[m[1]]) return list(messages[m[1]], req);
    return { status: 404, json: { errors: [{ message: 'Not found' }] } };
  };
  return { key: KEY, handler, advance: () => { addCustomer(130); addChat(60); } };
};

module.exports = { createHelpcrunchApi, ORIGIN };
