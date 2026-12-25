'use strict';
// Recorded Zammad REST API for the tests, written by hand in the shape of
// Zammad's API reference (docs.zammad.org/en/latest/api); NOT captured from a
// real helpdesk. Every name in it is made up.
//
// Authorization: Token token=... Lists are plain arrays, paged with page and
// per_page. Tickets come from /tickets/search with an updated_at query,
// sorted, and expand=true for names. Times are ISO text. One 429 on the way.

const ORIGIN = 'https://acme.zammad.com';
const TOKEN = 'zammad_recorded_token';
const HOUR = 3600000;

const createZammadApi = () => {
  let calls = 0;
  const T0 = Date.now() - 30 * 24 * HOUR;
  const iso = (t) => new Date(t).toISOString();
  const users = Array.from({ length: 25 }, (_, k) => ({ id: k + 1, login: `u${k}@mail.example`, firstname: 'User', lastname: String(k), email: `u${k}@mail.example`, phone: '', organization_id: k % 3 ? 1 : null, active: true, vip: k === 4, role_ids: k < 2 ? [1, 2] : [3], created_at: iso(T0), updated_at: iso(T0 + k * HOUR) }));
  const organizations = [1, 2, 3].map((k) => ({ id: k, name: `Org ${k}`, shared: true, domain: `org${k}.example`, active: true, note: '', created_at: iso(T0), updated_at: iso(T0) }));
  const groups = [{ id: 1, name: 'Users', active: true, email_address_id: 1, note: '', created_at: iso(T0), updated_at: iso(T0) }, { id: 2, name: 'Billing', active: true, email_address_id: null, note: 'Invoices', created_at: iso(T0), updated_at: iso(T0) }];
  const tickets = [];
  const articles = {};
  const addArticle = (id, i, t) => articles[id].push({ id: id * 10 + i, ticket_id: id, from: i % 2 ? 'Agent 1 <agent1@help.example>' : `u${id % 25}@mail.example`, to: '', subject: null, body: `Message ${i}`, content_type: 'text/plain', internal: i === 2, sender: i % 2 ? 'Agent' : 'Customer', type: 'email', created_by_id: 1, created_at: iso(t) });
  const addTicket = (k, t = T0 + k * 600000) => {
    const id = 100 + k;
    tickets.push({ id, number: String(31000 + k), title: `Question ${k}`, group_id: 1, group: 'Users', state_id: k % 3 ? 4 : 1, state: k % 3 ? 'closed' : 'new', priority_id: 2, priority: '2 normal', owner_id: k % 2 ? 1 : 0, customer_id: 1 + (k % 25), organization_id: k % 3 ? 1 : null, article_count: 2, created_at: iso(t), updated_at: iso(t + 60000), close_at: k % 3 ? iso(t + 60000) : null });
    articles[id] = [];
    for (let i = 0; i < 2; i += 1) addArticle(id, i, t + i * 1000);
  };
  for (let k = 0; k < 130; k += 1) addTicket(k);

  const page = (rows, req) => {
    const n = Number(req.query.get('page') || 1);
    const size = Number(req.query.get('per_page') || 100);
    return { json: rows.slice((n - 1) * size, n * size) };
  };
  const handler = (req) => {
    if (req.headers.authorization !== `Token token=${TOKEN}`) return { status: 401, json: { error: 'Invalid token!', error_human: 'Invalid token!' } };
    calls += 1;
    if (calls === 3) return { status: 429, headers: { 'retry-after': '1' }, json: { error: 'Too many requests' } };
    const p = req.path.replace('/api/v1', '');
    if (p === '/users/me') return { json: users[0] };
    if (p === '/users') return page(users, req);
    if (p === '/organizations') return page(organizations, req);
    if (p === '/groups') return page(groups, req);
    if (p === '/tickets/search') {
      const m = /^updated_at:>=(.+)$/.exec(req.query.get('query') || '');
      if (!m || req.query.get('sort_by') !== 'updated_at' || req.query.get('expand') !== 'true') return { status: 422, json: { error: 'bad search' } };
      const from = Date.parse(m[1]);
      return page(tickets.filter((x) => Date.parse(x.updated_at) >= from).sort((a, b) => a.updated_at.localeCompare(b.updated_at)), req);
    }
    const a = p.match(/^\/ticket_articles\/by_ticket\/(\d+)$/);
    if (a && articles[a[1]]) return { json: articles[a[1]] };
    return { status: 404, json: { error: 'Not found' } };
  };
  return { token: TOKEN, handler, advance: () => {
    const t = tickets[5];
    addArticle(t.id, 2, Date.now() - 60000);
    t.article_count = 3;
    t.updated_at = iso(Date.now() - 60000);
  } };
};

module.exports = { createZammadApi, ORIGIN };
