'use strict';
// Recorded Zendesk Sell API (v2) for the tests, written by hand in the shape
// of Zendesk Sell's own API documentation (developer.zendesk.com, Sell Core
// API); NOT captured from a real account. Every name, address and deal in
// it is made up.
//
// https://api.getbase.com/v2, signed in with a bearer access token. Lists
// take page (from 1), per_page (at most 100) and sort_by, and answer
// { items: [{ data, meta: { type } }], meta: { type, count, links: { self,
// next_page } } }; next_page is left out on the last page. Errors are
// { errors: [{ error: { code, message, details } }] }; one 429 on the way.

const ORIGIN = 'https://api.getbase.com';
const TOKEN = 'recorded-sell-token-00000000000000000000';
const DAY = 86400000;

const iso = (t) => `${new Date(t).toISOString().slice(0, 19)}Z`;
const fail = (status, code, message) => ({ status, json: { errors: [{ error: { code, message, details: message } }], meta: { type: 'errors' } } });

const createZendeskSellApi = () => {
  let calls = 0;
  const T = Date.parse('2026-06-01T10:00:00Z');
  const stamp = (k) => ({ created_at: iso(T - k * DAY), updated_at: iso(T + k * 3600000) });
  const rows = {
    contacts: Array.from({ length: 260 }, (_, k) => ({ id: 1000 + k, name: k % 4 ? `Person ${k}` : `Org ${k}`, first_name: k % 4 ? `Person` : null, last_name: k % 4 ? String(k) : null, is_organization: k % 4 === 0, contact_id: k % 4 ? 1000 + (k - (k % 4)) : null, parent_organization_id: null, owner_id: 1 + (k % 5), creator_id: 1, title: '', email: `c${k}@example.com`, phone: null, mobile: null, website: null, industry: 'Software', customer_status: k % 3 ? 'none' : 'current', prospect_status: 'none', address: { line1: '1 Main St', city: 'Denver', country: 'US' }, tags: k % 2 ? ['vip'] : [], custom_fields: { tier: 'gold' }, ...stamp(k % 50) })),
    leads: Array.from({ length: 140 }, (_, k) => ({ id: 2000 + k, first_name: `Lead`, last_name: String(k), organization_name: `Prospect ${k}`, status: ['New', 'Working', 'Unqualified'][k % 3], source_id: 7, owner_id: 1 + (k % 5), creator_id: 1, title: '', email: `lead${k}@example.com`, phone: null, mobile: null, industry: null, address: {}, tags: [], custom_fields: {}, ...stamp(k % 30) })),
    deals: Array.from({ length: 95 }, (_, k) => ({ id: 3000 + k, name: `Deal ${k}`, value: k % 5 ? `${1000 * (k + 1)}.00` : 1000 * (k + 1), currency: 'USD', hot: k % 7 === 0, stage_id: 40 + (k % 6), contact_id: 1000 + (k * 2), organization_id: 1000 + (k * 4), owner_id: 1 + (k % 5), creator_id: 1, source_id: 7, loss_reason_id: null, estimated_close_date: '2027-02-01', last_stage_change_at: iso(T), added_at: iso(T - DAY), tags: [], custom_fields: {}, ...stamp(k % 20) })),
    tasks: Array.from({ length: 210 }, (_, k) => ({ id: 4000 + k, content: `Follow up ${k}`, completed: k % 3 === 0, completed_at: k % 3 ? null : iso(T), due_date: iso(T + k * DAY), overdue: false, remind_at: null, resource_type: ['lead', 'contact', 'deal'][k % 3], resource_id: 1000 + k, owner_id: 1 + (k % 5), creator_id: 1, ...stamp(k % 10) })),
    users: Array.from({ length: 5 }, (_, k) => ({ id: 1 + k, name: k ? `Rep ${k}` : 'Ada Lovelace', email: k ? `rep${k}@acme.example` : 'ada@acme.example', status: k === 4 ? 'inactive' : 'active', role: k ? 'user' : 'admin', confirmed: true, invited: false, phone_number: null, timezone: 'US/Mountain', team_name: 'Sales', group: { id: 1, name: 'West' }, reports_to: k ? 1 : null, ...stamp(k) })),
    pipelines: [{ id: 30, name: 'Sales', disabled: false, ...stamp(0) }, { id: 31, name: 'Renewals', disabled: false, ...stamp(1) }],
    stages: Array.from({ length: 6 }, (_, k) => ({ id: 40 + k, name: ['Incoming', 'Qualified', 'Quote', 'Closure', 'Won', 'Unqualified'][k], category: ['incoming', 'in_progress', 'in_progress', 'in_progress', 'won', 'lost'][k], active: k < 4, position: k + 1, likelihood: [10, 25, 50, 75, 100, 0][k], pipeline_id: 30, ...stamp(k) })),
  };
  const types = { contacts: 'contact', leads: 'lead', deals: 'deal', tasks: 'task', users: 'user', pipelines: 'pipeline', stages: 'stage' };

  const handler = (req) => {
    calls += 1;
    if (req.headers.authorization !== `Bearer ${TOKEN}`) return fail(401, 'unauthorized', 'Invalid or expired token');
    if (calls === 5) return { status: 429, headers: { 'retry-after': '1' }, json: { errors: [{ error: { code: 'rate_limit_exceeded', message: 'Too many requests' } }] } };
    const p = req.path.replace(/^\/v2/, '');
    if (p === '/users/self') return { json: { data: rows.users[0], meta: { type: 'user' } } };
    const name = p.slice(1);
    if (!rows[name]) return fail(404, 'not_found', `Not found: ${p}`);
    const per = Number(req.query.get('per_page') || 25);
    if (per > 100) return fail(422, 'invalid', 'per_page must be at most 100');
    const page = Number(req.query.get('page') || 1);
    const all = rows[name].slice().sort((a, b) => a.id - b.id);
    const items = all.slice((page - 1) * per, page * per).map((data) => ({ data, meta: { type: types[name] } }));
    const links = { self: `${ORIGIN}${req.path}?page=${page}&per_page=${per}` };
    if (page * per < all.length) links.next_page = `${ORIGIN}${req.path}?page=${page + 1}&per_page=${per}`;
    return { json: { items, meta: { type: 'collection', count: items.length, links } } };
  };

  return {
    token: TOKEN,
    handler,
    // A new contact and a deal moved to Won.
    advance: () => {
      rows.contacts.push({ ...rows.contacts[1], id: 9999, name: 'New Person', ...stamp(0) });
      Object.assign(rows.deals[0], { stage_id: 44, updated_at: iso(Date.now()) });
    },
  };
};

module.exports = { createZendeskSellApi, ORIGIN };
