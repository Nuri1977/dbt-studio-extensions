'use strict';
// Recorded HappyFox Help Desk API 1.1 for the tests, written by hand in the
// shape of HappyFox's API reference (support.happyfox.com, API docs); NOT
// captured from a real account. Every name in it is made up.
//
// Basic sign-in with the API key and auth code. Tickets and contacts are
// { data, page_info: { count, page_count, start_index, end_index } }, paged
// with size (50 at most) and page; the other lists are plain arrays. Times are
// ISO text. One 429 on the way.

const ORIGIN = 'https://acme.happyfox.com';
const KEY = 'happyfox_recorded_key';
const CODE = 'happyfox_recorded_code';
const HOUR = 3600000;

const createHappyfoxApi = () => {
  let calls = 0;
  const T0 = Date.now() - 30 * 24 * HOUR;
  const iso = (t) => new Date(t).toISOString();
  const statuses = [{ id: 1, name: 'New', behavior: 'pending', color: '#e5302e', order: 1, default: true }, { id: 2, name: 'On Hold', behavior: 'pending', color: '#ffaa00', order: 2, default: false }, { id: 3, name: 'Closed', behavior: 'completed', color: '#20bd5f', order: 3, default: false }];
  const categories = [{ id: 1, name: 'Support', public: true, description: '' }, { id: 2, name: 'Billing', public: false, description: 'Invoices' }];
  const staff = [1, 2, 3].map((k) => ({ id: k, name: `Agent ${k}`, email: `agent${k}@help.example`, role: { id: 1, name: k === 1 ? 'Administrator' : 'Agent' }, active: k !== 3, is_account_admin: k === 1, date_joined: iso(T0) }));
  const contacts = [];
  const addContact = (k) => contacts.push({ id: 200 + k, name: `Contact ${k}`, email: `c${k}@mail.example`, phones: k % 2 ? [{ number: '+38970000000', type: 'mo' }] : [], is_login_enabled: true, custom_fields: [], created_at: iso(T0 + k * 1000), updated_at: iso(T0 + k * 1000) });
  for (let k = 0; k < 60; k += 1) addContact(k);
  const tickets = [];
  const addTicket = (k) => tickets.push({ id: 1 + k, display_id: `#SU${String(1 + k).padStart(8, '0')}`, subject: `Question ${k}`, status: k % 3 ? statuses[2] : statuses[0], priority: { id: 2, name: 'Medium' }, category: categories[k % 2], assigned_to: k % 2 ? { id: 1, name: 'Agent 1' } : null, user: { id: 200 + (k % 60), email: `c${k % 60}@mail.example`, name: `Contact ${k % 60}` }, unresponded: k % 3 === 0, messages_count: 2, tags: k % 5 ? [] : ['vip'], custom_fields: [{ id: 4, name: 'Order', value: `A${k}` }], created_at: iso(T0 + k * HOUR), last_updated_at: iso(T0 + k * HOUR + 60000), last_modified: iso(T0 + k * HOUR + 60000), due_date: k % 4 ? null : '2027-01-15' });
  for (let k = 0; k < 70; k += 1) addTicket(k);

  const list = (rows, req) => {
    const n = Number(req.query.get('page') || 1);
    const size = Math.min(50, Number(req.query.get('size') || 10));
    const data = rows.slice((n - 1) * size, n * size);
    return { json: { data, page_info: { count: rows.length, page_count: Math.ceil(rows.length / size), start_index: (n - 1) * size + 1, end_index: (n - 1) * size + data.length } } };
  };
  const handler = (req) => {
    if (req.headers.authorization !== `Basic ${Buffer.from(`${KEY}:${CODE}`).toString('base64')}`) return { status: 401, json: { error: 'Authentication failed' } };
    calls += 1;
    if (calls === 3) return { status: 429, headers: { 'retry-after': '1' }, json: { error: 'Too many requests' } };
    const p = req.path.replace('/api/1.1/json', '');
    if (p === '/tickets/') return list(tickets, req);
    if (p === '/users/') return list(contacts, req);
    if (p === '/staff/') return { json: staff };
    if (p === '/categories/') return { json: categories };
    if (p === '/statuses/') return { json: statuses };
    return { status: 404, json: { error: 'Not found' } };
  };
  return { key: KEY, code: CODE, handler, advance: () => { addTicket(70); addContact(60); } };
};

module.exports = { createHappyfoxApi, ORIGIN };
