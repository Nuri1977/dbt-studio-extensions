'use strict';
// Recorded Freshdesk API (v2) for the tests: tickets with stats, contacts,
// companies, agents, groups and satisfaction ratings in the shape of
// Freshdesk's API reference, served the way the endpoints answer: page and
// per_page (at most 100) with a Link header, updated_since with order_by and
// order_type on tickets, _updated_since on contacts, created_since on
// ratings, basic auth with the API key as the user name, and one 429 with
// Retry-After. Not captured from a real help desk.

const KEY = 'RecordedFreshdeskKey0';
const DOMAIN = 'rosetta';
const ORIGIN = `https://${DOMAIN}.freshdesk.com`;
const T0 = Date.parse('2025-01-01T00:00:00Z');
const HOUR = 3600000;
const iso = (ms) => new Date(ms).toISOString().replace('.000Z', 'Z');

const ticket = (i, updated) => {
  const created = T0 + i * 12 * HOUR;
  return {
    id: i, subject: `Order ${i} has not arrived`, type: ['Question', 'Incident', 'Problem', 'Refund'][i % 4], status: [2, 3, 4, 5][i % 4], priority: 1 + (i % 4), source: [1, 2, 3, 7, 9][i % 5], requester_id: 7000 + (i % 300), responder_id: i % 6 ? 8000 + (i % 12) : null, group_id: 9000 + (i % 5), company_id: i % 3 ? 6000 + (i % 45) : null, product_id: null, email_config_id: 3000,
    support_email: `support@${DOMAIN}.freshdesk.com`, to_emails: null, cc_emails: i % 9 ? [] : ['manager@example.com'], fwd_emails: [], reply_cc_emails: [], ticket_cc_emails: [], spam: false, is_escalated: i % 20 === 0, fr_escalated: false, association_type: null, tags: i % 7 ? [] : ['vip'],
    custom_fields: { cf_order_number: `ORD-${i}`, cf_channel: i % 2 ? 'web' : 'phone' }, due_by: iso(created + 72 * HOUR), fr_due_by: iso(created + 24 * HOUR), created_at: iso(created), updated_at: iso(updated || created + (i % 10) * HOUR),
    stats: { agent_responded_at: iso(created + 2 * HOUR), requester_responded_at: null, first_responded_at: iso(created + 2 * HOUR), status_updated_at: iso(created + 3 * HOUR), reopened_at: null, resolved_at: i % 4 === 2 ? iso(created + 5 * HOUR) : null, closed_at: i % 4 === 3 ? iso(created + 6 * HOUR) : null, pending_since: null },
  };
};
const contact = (i, updated) => {
  const created = T0 + i * 20 * HOUR;
  return { id: 7000 + i, name: `Customer ${i}`, email: `customer${i}@example.com`, phone: i % 3 ? null : `+3897000${String(i).padStart(4, '0')}`, mobile: null, twitter_id: null, job_title: i % 5 ? null : 'Buyer', company_id: i % 3 ? 6000 + (i % 45) : null, active: i % 25 !== 0, deleted: false, language: 'en', time_zone: 'Belgrade', address: null, unique_external_id: `cust-${i}`, view_all_tickets: false, other_emails: [], other_companies: [], tags: [], custom_fields: { plan: i % 2 ? 'pro' : 'free' }, description: null, avatar: null, created_at: iso(created), updated_at: iso(updated || created + 3 * HOUR) };
};

const createFreshdeskApi = () => {
  let data;
  let calls = 0;
  const build = () => {
    data = {
      tickets: Array.from({ length: 650 }, (_, k) => ticket(k + 1)),
      contacts: Array.from({ length: 300 }, (_, k) => contact(k + 1)),
      companies: Array.from({ length: 45 }, (_, k) => ({ id: 6000 + k, name: `Company ${k}`, description: null, note: null, domains: [`company${k}.example.com`], health_score: ['Happy', 'Doing okay', 'At risk'][k % 3], account_tier: ['Basic', 'Premium', 'Enterprise'][k % 3], renewal_date: iso(T0 + 365 * 24 * HOUR), industry: 'Retail', custom_fields: {}, created_at: iso(T0 + k * HOUR), updated_at: iso(T0 + k * 2 * HOUR) })),
      agents: Array.from({ length: 12 }, (_, k) => ({ id: 8000 + k, available: k % 4 !== 0, occasional: k === 11, signature: null, ticket_scope: k === 0 ? 1 : 2, group_ids: [9000 + (k % 5)], role_ids: [1], skill_ids: [], available_since: null, type: 'support_agent', focus_mode: true, contact: { name: `Agent ${k}`, email: `agent${k}@example.com`, active: true, job_title: 'Support', language: 'en', time_zone: 'Belgrade', mobile: null, phone: null, last_login_at: iso(T0) }, last_active_at: iso(T0 + 30 * 24 * HOUR), created_at: iso(T0 - 100 * 24 * HOUR), updated_at: iso(T0) })),
      groups: ['Support', 'Billing', 'Shipping', 'Returns', 'Escalations'].map((name, k) => ({ id: 9000 + k, name, description: `${name} team`, escalate_to: k === 4 ? null : 8000, unassigned_for: '30m', business_hour_id: null, group_type: 'support_agent_group', auto_ticket_assign: 0, created_at: iso(T0 - 200 * 24 * HOUR), updated_at: iso(T0) })),
      ratings: Array.from({ length: 120 }, (_, k) => {
        const at = T0 + (k + 1) * 60 * HOUR;
        return { id: 5000000 + k, survey_id: 4000, user_id: 7000 + (k % 300), agent_id: 8000 + (k % 12), feedback: k % 4 ? null : 'Fast and friendly', group_id: 9000 + (k % 5), ticket_id: 5 * (k + 1), ratings: { default_question: [103, 102, 101, -103][k % 4] }, created_at: iso(at), updated_at: iso(at) };
      }),
    };
  };
  build();

  const page = (req, rows) => {
    const per = Math.min(Number(req.query.get('per_page') || 30), 100);
    const p = Number(req.query.get('page') || 1);
    if (p > 300) return { status: 400, json: { description: 'Validation failed', errors: [{ field: 'page', message: 'You cannot access pages beyond 300', code: 'invalid_value' }] } };
    const headers = {};
    if (p * per < rows.length) {
      const q = new URLSearchParams(req.query);
      q.set('page', String(p + 1));
      headers.link = `<${ORIGIN}${req.path}?${q}>; rel="next"`;
    }
    return { json: rows.slice((p - 1) * per, p * per), headers };
  };
  const since = (req, name) => (req.query.get(name) ? Date.parse(req.query.get(name)) : -Infinity);

  const handler = (req) => {
    const auth = `Basic ${Buffer.from(`${KEY}:X`).toString('base64')}`;
    if (req.headers.authorization !== auth) return { status: 401, json: { code: 'invalid_credentials', message: 'You have to be logged in to perform this action.' } };
    calls += 1;
    if (calls === 6) return { status: 429, headers: { 'retry-after': '1' }, json: { code: 'too_many_requests', message: 'You have exceeded the limit of requests per minute' } };
    switch (req.path) {
      case '/api/v2/agents/me':
        return { json: data.agents[0] };
      case '/api/v2/tickets': {
        if (req.query.get('include') !== 'stats') return { json: [] };
        const from = since(req, 'updated_since');
        // Without updated_since, only tickets created in the last 30 days, as Freshdesk does.
        const rows = data.tickets.filter((t) => (Number.isFinite(from) ? Date.parse(t.updated_at) >= from : Date.parse(t.created_at) > Date.now() - 30 * 24 * HOUR));
        const dir = req.query.get('order_type') === 'asc' ? 1 : -1;
        const key = req.query.get('order_by') || 'created_at';
        rows.sort((a, b) => dir * (Date.parse(a[key]) - Date.parse(b[key]) || a.id - b.id));
        return page(req, rows);
      }
      case '/api/v2/contacts': {
        const from = since(req, '_updated_since');
        return page(req, data.contacts.filter((c) => Date.parse(c.updated_at) >= from));
      }
      case '/api/v2/companies':
        return page(req, data.companies);
      case '/api/v2/agents':
        return page(req, data.agents);
      case '/api/v2/groups':
        return page(req, data.groups);
      case '/api/v2/surveys/satisfaction_ratings': {
        // Without created_since, only the last 30 days, as Freshdesk does.
        const from = Number.isFinite(since(req, 'created_since')) ? since(req, 'created_since') : Date.now() - 30 * 24 * HOUR;
        return page(req, data.ratings.filter((r) => Date.parse(r.created_at) >= from));
      }
      default:
        return { status: 404, json: { code: 'invalid_url', message: 'There is no route matching this request' } };
    }
  };

  return {
    key: KEY,
    domain: DOMAIN,
    handler,
    reset: build,
    // 6 new and 4 changed tickets, 3 new and 2 changed contacts, a company, 4 ratings.
    advance: () => {
      const now = Date.now() - 5 * 60000;
      for (let k = 1; k <= 6; k += 1) data.tickets.push(ticket(650 + k, now + k * 1000));
      for (const i of [1, 2, 99, 300]) Object.assign(data.tickets[i - 1], { status: 5, updated_at: iso(now + 10000 + i) });
      for (let k = 1; k <= 3; k += 1) data.contacts.push(contact(300 + k, now + 20000 + k * 1000));
      for (const i of [10, 20]) Object.assign(data.contacts[i - 1], { job_title: 'Owner', updated_at: iso(now + 30000 + i) });
      data.companies.push({ ...data.companies[0], id: 6045, name: 'Company 45' });
      for (let k = 0; k < 4; k += 1) data.ratings.push({ ...data.ratings[0], id: 5000200 + k, ticket_id: 651 + k, created_at: iso(now + 40000 + k), updated_at: iso(now + 40000 + k) });
    },
  };
};

module.exports = { createFreshdeskApi, KEY };
