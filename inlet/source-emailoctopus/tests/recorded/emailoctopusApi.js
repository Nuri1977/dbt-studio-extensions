'use strict';
// Recorded EmailOctopus API (v2) for the tests, written by hand in the shape
// of EmailOctopus's API reference (emailoctopus.com/api-documentation/v2); NOT
// captured from a real account. Every name in it is made up.
//
// Bearer key on https://api.emailoctopus.com. Lists answer
// { data, paging: { next: { url, starting_after } | null } } and take limit (at
// most 100) and starting_after. Errors are problem details
// { type, title, detail, status }; one 429.

const ORIGIN = 'https://api.emailoctopus.com';
const KEY = 'eo_recorded_key';
const HOUR = 3600000;
const iso = (t) => new Date(t).toISOString();
const uuid = (p, k) => `${p}0000000-0000-4000-8000-${String(k).padStart(12, '0')}`;

const createEmailoctopusApi = () => {
  let calls = 0;
  const T0 = Date.now() - 30 * 24 * HOUR;
  const lists = [0, 1].map((k) => ({ id: uuid('a', k), name: `List ${k}`, double_opt_in: k === 1, fields: [{ tag: 'FirstName', type: 'text', label: 'First name' }], tags: ['vip'], counts: { pending: 1, subscribed: k ? 5 : 120, unsubscribed: 2 }, created_at: iso(T0), last_updated_at: iso(T0) }));
  const contacts = { [lists[0].id]: [], [lists[1].id]: [] };
  const addContact = (list, k) => contacts[list].push({ id: uuid('c', contacts[list].length + (list === lists[0].id ? 0 : 5000)), email_address: `pat${k}@readers.example`, status: k % 9 ? 'subscribed' : 'unsubscribed', fields: { FirstName: `Pat ${k}` }, tags: k % 2 ? ['vip'] : [], created_at: iso(T0 + k * HOUR), last_updated_at: iso(T0 + k * HOUR) });
  for (let k = 0; k < 120; k += 1) addContact(lists[0].id, k);
  for (let k = 0; k < 5; k += 1) addContact(lists[1].id, k);
  const campaigns = [0, 1, 2].map((k) => ({ id: uuid('b', k), status: k ? 'sent' : 'draft', name: `Campaign ${k}`, subject: `News ${k}`, to: [lists[0].id], from: { name: 'Acme', email_address: 'news@acme.example' }, created_at: iso(T0), sent_at: k ? iso(T0 + HOUR) : null }));
  const page = (req, rows) => {
    const limit = Math.min(Number(req.query.get('limit') || 50), 100);
    const after = req.query.get('starting_after');
    const at = after ? rows.findIndex((r) => r.id === after) + 1 : 0;
    const slice = rows.slice(at, at + limit);
    const more = at + limit < rows.length;
    return { json: { data: slice, paging: { next: more ? { url: `${req.path}?starting_after=${slice[slice.length - 1].id}`, starting_after: slice[slice.length - 1].id } : null } } };
  };
  const handler = (req) => {
    if (req.headers.authorization !== `Bearer ${KEY}`) return { status: 401, json: { type: 'https://emailoctopus.com/api-documentation/v2#unauthorised', title: 'Unauthorised.', detail: 'Your API key is invalid.', status: 401 } };
    calls += 1;
    if (calls === 3) return { status: 429, headers: { 'retry-after': '1' }, json: { title: 'Too many requests.', status: 429 } };
    if (req.path === '/lists') return page(req, lists);
    if (req.path === '/campaigns') return page(req, campaigns);
    const m = /^\/lists\/([^/]+)\/contacts$/.exec(req.path);
    if (m && contacts[m[1]]) return page(req, contacts[m[1]]);
    return { status: 404, json: { title: 'Not found.', status: 404 } };
  };
  return { key: KEY, handler, advance: () => addContact(lists[1].id, 5) };
};

module.exports = { createEmailoctopusApi, ORIGIN };
