'use strict';
// Recorded Deskpro API v2 for the tests, written by hand in the shape of
// Deskpro's API reference (support.deskpro.com, API v2); NOT captured from a
// real helpdesk. Every name in it is made up.
//
// Authorization: key <id>:<key>. Lists are { data, meta: { pagination: {
// total, count, per_page, current_page, total_pages } }, linked }, paged with
// page and count. Times are ISO text. One 429 on the way.

const ORIGIN = 'https://acme.deskpro.com';
const KEY = '3:deskpro_recorded_key';
const HOUR = 3600000;

const createDeskproApi = () => {
  let calls = 0;
  const T0 = Date.now() - 30 * 24 * HOUR;
  const iso = (t) => new Date(t).toISOString().replace('.000Z', '+00:00');
  const tickets = [];
  const messages = {};
  const addTicket = (k) => {
    const id = 1 + k;
    tickets.push({ id, ref: `ABCD-${1000 + k}-EFGH`, subject: `Question ${k}`, status: k % 3 ? 'resolved' : 'awaiting_agent', department: 2, agent: k % 2 ? 7 : null, agent_team: null, person: 100 + (k % 40), organization: k % 4 ? 1 : null, language: 1, urgency: 1 + (k % 10), labels: k % 5 ? [] : ['vip'], fields: { 12: { value: 'web' } }, date_created: iso(T0 + k * HOUR), date_status: iso(T0 + k * HOUR + 60000), date_resolved: k % 3 ? iso(T0 + k * HOUR + 60000) : null, date_last_agent_reply: null, date_last_user_reply: iso(T0 + k * HOUR) });
    messages[id] = Array.from({ length: k === 0 ? 150 : 2 }, (_, i) => ({ id: id * 1000 + i, ticket: id, person: i % 2 ? 7 : 100 + (k % 40), message: `<p>Message ${i}</p>`, is_agent_note: i === 3 ? 1 : 0, creation_system: 'web', date_created: iso(T0 + k * HOUR + i * 1000) }));
  };
  for (let k = 0; k < 110; k += 1) addTicket(k);
  const people = [];
  const addPerson = (k) => people.push({ id: 100 + k, name: `Person ${k}`, first_name: 'Person', last_name: String(k), primary_email: `p${k}@mail.example`, organization: k % 4 ? 1 : null, is_agent: false, is_user: true, is_disabled: false, language: 1, labels: [], date_created: iso(T0 + k * 1000), date_last_login: null });
  for (let k = 0; k < 40; k += 1) addPerson(k);
  const organizations = [1, 2, 3].map((k) => ({ id: k, name: `Org ${k}`, summary: '', labels: [], date_created: iso(T0) }));
  const agents = [7, 8].map((id) => ({ id, name: `Agent ${id}`, primary_email: `agent${id}@help.example`, is_disabled: false, can_admin: id === 7, date_created: iso(T0) }));
  const departments = [{ id: 2, title: 'Support', parent: null, display_order: 0, is_tickets_enabled: true }, { id: 3, title: 'Billing', parent: null, display_order: 1, is_tickets_enabled: true }];

  const list = (rows, req) => {
    const n = Number(req.query.get('page') || 1);
    const size = Math.min(200, Number(req.query.get('count') || 10));
    const data = rows.slice((n - 1) * size, n * size);
    return { json: { data, meta: { pagination: { total: rows.length, count: data.length, per_page: size, current_page: n, total_pages: Math.max(1, Math.ceil(rows.length / size)) } }, linked: {} } };
  };
  const handler = (req) => {
    if (req.headers.authorization !== `key ${KEY}`) return { status: 401, json: { status: 401, code: 'unauthorized', message: 'Invalid API key' } };
    calls += 1;
    if (calls === 3) return { status: 429, headers: { 'retry-after': '1' }, json: { status: 429, message: 'Too many requests' } };
    const p = req.path.replace('/api/v2', '');
    if (p === '/me') return { json: { data: { person: { id: 7, name: 'Agent 7' } }, meta: {}, linked: {} } };
    if (p === '/tickets') return list(tickets, req);
    if (p === '/people') return list(people, req);
    if (p === '/organizations') return list(organizations, req);
    if (p === '/agents') return list(agents, req);
    if (p === '/ticket_departments') return list(departments, req);
    const m = p.match(/^\/tickets\/(\d+)\/messages$/);
    if (m && messages[m[1]]) return list(messages[m[1]], req);
    return { status: 404, json: { status: 404, message: 'Not found' } };
  };
  return { key: KEY, handler, advance: () => { addTicket(110); addPerson(40); } };
};

module.exports = { createDeskproApi, ORIGIN };
