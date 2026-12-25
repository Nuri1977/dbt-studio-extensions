'use strict';
// Recorded Groove REST API v1 for the tests, written by hand in the shape of
// Groove's API reference (www.groovehq.com/docs); NOT captured from a real
// account. Every name in it is made up.
//
// Bearer token. Tickets, messages and customers are paged with page and
// per_page (50 at most) and carry { meta: { pagination: { current_page,
// total_pages, total_count, next_page } } }. Times are ISO text. One 429.

const ORIGIN = 'https://api.groovehq.com';
const TOKEN = 'groove_recorded_token';
const HOUR = 3600000;

const createGrooveApi = () => {
  let calls = 0;
  const T0 = Date.now() - 30 * 24 * HOUR;
  const iso = (t) => new Date(t).toISOString();
  const tickets = [];
  const messages = {};
  const addTicket = (k) => {
    const number = 1 + k;
    tickets.unshift({ number, title: `Question ${k}`, state: k % 3 ? 'closed' : 'opened', priority: k % 7 ? null : 'high', assigned_group: k % 2 ? 'Support' : null, assignee: k % 2 ? 'agent1@help.example' : null, closed_by: k % 3 ? 'agent1@help.example' : null, message_count: k === 0 ? 55 : 2, summary: `Summary ${k}`, tags: k % 5 ? [] : ['refund'], links: { customer: { href: `https://api.groovehq.com/v1/customers/c${k}@mail.example` }, mailbox: { href: 'https://api.groovehq.com/v1/mailboxes/mb-1' } }, created_at: iso(T0 + k * HOUR), updated_at: iso(T0 + k * HOUR + 60000) });
    messages[number] = Array.from({ length: k === 0 ? 55 : 2 }, (_, i) => ({ href: `https://api.groovehq.com/v1/messages/${number * 1000 + i}`, note: i === 1 && k === 4, plain_text_body: `Message ${i} on ${k}`, body: `<p>Message ${i} on ${k}</p>`, links: { author: { href: i % 2 ? 'https://api.groovehq.com/v1/agents/agent1@help.example' : `https://api.groovehq.com/v1/customers/c${k}@mail.example` } }, created_at: iso(T0 + k * HOUR + i * 1000), updated_at: iso(T0 + k * HOUR + i * 1000) }));
  };
  for (let k = 0; k < 60; k += 1) addTicket(k);
  const customers = [];
  const addCustomer = (k) => customers.push({ email: `c${k}@mail.example`, name: `Customer ${k}`, first_name: 'Customer', last_name: String(k), title: null, company_name: k % 2 ? 'Acme' : null, phone_number: null, location: 'Skopje', about: null, twitter_username: null, linkedin_username: null, custom: { plan: 'pro' } });
  for (let k = 0; k < 55; k += 1) addCustomer(k);
  const agents = [1, 2].map((k) => ({ email: `agent${k}@help.example`, first_name: 'Agent', last_name: String(k), href: `https://api.groovehq.com/v1/agents/agent${k}@help.example` }));
  const groups = [{ id: 1, name: 'Support', description: null }, { id: 2, name: 'Billing', description: 'Invoices' }];
  const mailboxes = [{ id: 'mb-1', email: 'support@acme.example', name: 'Support' }];

  const list = (key, rows, req) => {
    const n = Number(req.query.get('page') || 1);
    const size = Math.min(50, Number(req.query.get('per_page') || 25));
    const pages = Math.max(1, Math.ceil(rows.length / size));
    return { json: { [key]: rows.slice((n - 1) * size, n * size), meta: { pagination: { current_page: n, total_pages: pages, total_count: rows.length, next_page: n < pages ? `https://api.groovehq.com/v1${req.path.replace('/v1', '')}?page=${n + 1}` : null } } } };
  };
  const handler = (req) => {
    if (req.headers.authorization !== `Bearer ${TOKEN}`) return { status: 401, json: { errors: 'Unauthorized' } };
    calls += 1;
    if (calls === 3) return { status: 429, headers: { 'retry-after': '1' }, json: { errors: 'Rate limit exceeded' } };
    const p = req.path.replace('/v1', '');
    if (p === '/tickets') return list('tickets', tickets, req);
    if (p === '/customers') return list('customers', customers, req);
    if (p === '/agents') return { json: { agents } };
    if (p === '/groups') return { json: { groups } };
    if (p === '/mailboxes') return { json: { mailboxes } };
    const m = p.match(/^\/tickets\/(\d+)\/messages$/);
    if (m && messages[m[1]]) return list('messages', messages[m[1]], req);
    return { status: 404, json: { errors: 'Not found' } };
  };
  return { token: TOKEN, handler, advance: () => { addTicket(60); addCustomer(55); } };
};

module.exports = { createGrooveApi, ORIGIN };
