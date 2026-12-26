'use strict';
// Recorded Tito Admin API (v3) for the tests, written by hand in the shape of
// Tito's API reference (ti.to/docs/api/admin); NOT captured from a real
// account. Every name in it is made up.
//
// Authorization: Token token=<token>. Lists under /<account>/<event>/ answer
// { <name>: [...], meta: { current_page, next_page, total_pages, total_count } }
// and take page[number] and page[size]. Errors are { message }; one 429.

const ORIGIN = 'https://api.tito.io';
const TOKEN = 'tito_recorded_token';
const HOUR = 3600000;
const iso = (t) => new Date(t).toISOString();

const createTitoApi = () => {
  let calls = 0;
  const T0 = Date.now() - 60 * 24 * HOUR;
  const data = {};
  let id = 100;
  const addEvent = (slug, n) => {
    const releases = [{ id: (id += 1), slug: 'general', title: 'General', description: '', price: '120.0', quantity: 500, tickets_count: n, state: 'on_sale', secret: false, start_at: iso(T0), end_at: null, created_at: iso(T0), updated_at: iso(T0) }];
    data[slug] = { releases, registrations: [], tickets: [] };
    for (let k = 0; k < n; k += 1) addRegistration(slug, k);
  };
  const addRegistration = (slug, k) => {
    const r = data[slug].releases[0];
    const reg = { id: (id += 1), slug: `reg-${id}`, reference: `R${id}`, name: `Guest ${k}`, email: `guest${k}@mail.example`, phone_number: null, company_name: k % 3 ? 'Acme' : null, state: 'complete', source: k % 2 ? 'web' : 'admin', total: '120.0', currency: 'EUR', paid: true, payment_reference: `ch_${id}`, tickets_count: 1, completed_at: iso(T0 + k * HOUR), created_at: iso(T0 + k * HOUR), updated_at: iso(T0 + k * HOUR) };
    data[slug].registrations.push(reg);
    data[slug].tickets.push({ id: (id += 1), slug: `tix-${id}`, reference: `T${id}`, state: 'complete', name: reg.name, first_name: 'Guest', last_name: String(k), email: reg.email, company_name: reg.company_name, release_id: r.id, release_title: r.title, registration_id: reg.id, price: '120.0', responses: { diet: k % 4 ? 'none' : 'vegan' }, created_at: reg.created_at, updated_at: reg.updated_at });
  };
  addEvent('summit-2027', 130);
  addEvent('meetup-may', 12);
  const handler = (req) => {
    if (req.headers.authorization !== `Token token=${TOKEN}`) return { status: 401, json: { message: 'Not authorized' } };
    calls += 1;
    if (calls === 3) return { status: 429, headers: { 'retry-after': '1' }, json: { message: 'Rate limited' } };
    if (req.path === '/v3/hello') return { json: { authenticated: true, accounts: ['acme'] } };
    const m = req.path.match(/^\/v3\/acme\/([^/]+)\/(registrations|tickets|releases)$/);
    if (m && data[m[1]]) {
      const rows = data[m[1]][m[2]];
      const size = Math.min(Number(req.query.get('page[size]') || 20), 100);
      const p = Number(req.query.get('page[number]') || 1);
      const pages = Math.max(1, Math.ceil(rows.length / size));
      return { json: { [m[2]]: rows.slice((p - 1) * size, p * size), meta: { current_page: p, next_page: p < pages ? p + 1 : null, total_pages: pages, total_count: rows.length } } };
    }
    return { status: 404, json: { message: 'Not found' } };
  };
  return { token: TOKEN, handler, advance: () => addRegistration('summit-2027', 130) };
};

module.exports = { createTitoApi, ORIGIN };
