'use strict';
// Recorded Tidio OpenAPI for the tests, written by hand in the shape of
// Tidio's OpenAPI reference (developers.tidio.com); NOT captured from a real
// project. Every name in it is made up.
//
// X-Tidio-Openapi-Client-Id and -Secret headers and Accept: application/json;
// version=1. Contacts and tickets answer { contacts | tickets, meta: { cursor,
// limit } }, the cursor null on the last page. Errors are { message }; one 429.

const ORIGIN = 'https://api.tidio.com';
const ID = 'tidio_recorded_id';
const SECRET = 'tidio_recorded_secret';
const HOUR = 3600000;
const iso = (t) => new Date(t).toISOString();

const createTidioApi = () => {
  let calls = 0;
  const T0 = Date.now() - 40 * 24 * HOUR;
  const operators = [1, 2, 3].map((k) => ({ id: `op-${k}`, name: `Operator ${k}`, email: `op${k}@help.example`, role: k === 1 ? 'admin' : 'operator', region: 'eu' }));
  const departments = [{ id: 'dep-1', name: 'Support', operator_ids: ['op-1', 'op-2'] }, { id: 'dep-2', name: 'Sales', operator_ids: ['op-3'] }];
  const contacts = [];
  const addContact = (k) => contacts.push({ id: `ct-${String(k).padStart(4, '0')}`, distinct_id: k % 2 ? `user${k}` : null, email: `c${k}@mail.example`, first_name: 'Chris', last_name: String(k), phone: null, language: 'en', country: 'MK', city: 'Skopje', email_consent: 'subscribed', properties: k % 5 ? {} : { plan: 'pro' }, created_at: iso(T0 + k * HOUR) });
  for (let k = 0; k < 120; k += 1) addContact(k);
  const tickets = [];
  const addTicket = (k) => tickets.push({ id: 900 + k, subject: `Ticket ${k}`, status: k % 3 ? 'solved' : 'open', priority: k % 4 ? 'normal' : 'urgent', contact_id: `ct-${String(k % 120).padStart(4, '0')}`, assigned_operator_id: k % 2 ? 'op-1' : null, department_id: 'dep-1', created_at: iso(T0 + k * HOUR), updated_at: iso(T0 + k * HOUR + 600000) });
  for (let k = 0; k < 75; k += 1) addTicket(k);
  const page = (key, rows, q) => {
    const at = Number(q.get('cursor') || 0);
    const limit = 50;
    return { json: { [key]: rows.slice(at, at + limit), meta: { cursor: at + limit < rows.length ? String(at + limit) : null, limit } } };
  };
  const handler = (req) => {
    if (req.headers['x-tidio-openapi-client-id'] !== ID || req.headers['x-tidio-openapi-client-secret'] !== SECRET) return { status: 401, json: { message: 'Invalid client credentials' } };
    if (req.headers.accept !== 'application/json; version=1') return { status: 406, json: { message: 'Pick an API version' } };
    calls += 1;
    if (calls === 3) return { status: 429, headers: { 'retry-after': '1' }, json: { message: 'Too many requests' } };
    if (req.path === '/operators') return { json: { operators } };
    if (req.path === '/departments') return { json: { departments } };
    if (req.path === '/contacts') return page('contacts', contacts, req.query);
    if (req.path === '/tickets') return page('tickets', tickets, req.query);
    return { status: 404, json: { message: 'Not found' } };
  };
  return { id: ID, secret: SECRET, handler, advance: () => { addContact(120); addTicket(75); } };
};

module.exports = { createTidioApi, ORIGIN };
