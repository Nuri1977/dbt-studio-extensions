'use strict';
// Recorded Freshservice API (v2) for the tests, written by hand in the shape
// of Freshservice's own API documentation (api.freshservice.com); NOT
// captured from a real account. Every name, address and ticket is made up.
//
// https://acme.freshservice.com/api/v2, HTTP Basic with the API key as the
// user and X as the password. Lists take page (from 1) and per_page (at most
// 100) and answer { <name>: [...] }. Tickets, problems and changes take
// updated_since (ISO time, UTC). Errors are { code, message } or
// { description, errors }; one 429 on the way.

const ORIGIN = 'https://acme.freshservice.com';
const KEY = 'recordedFreshserviceKey0000';
const MINUTE = 60000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

const iso = (t) => `${new Date(t).toISOString().slice(0, 19)}Z`;
const fail = (status, message) => ({ status, json: { code: 'error', message } });

const createFreshserviceApi = () => {
  let calls = 0;
  const NOW = Date.now();
  const MIDNIGHT = Math.floor(NOW / DAY) * DAY;
  const ticket = (k, created, updated) => ({ id: k + 1, subject: `Laptop issue ${k}`, type: k % 3 ? 'Incident' : 'Service Request', status: 2 + (k % 4), priority: 1 + (k % 4), urgency: 1 + (k % 3), impact: 1 + (k % 3), source: 2, requester_id: 1000 + (k % 130), responder_id: k % 5 ? 500 + (k % 12) : null, group_id: 70 + (k % 6), department_id: 80 + (k % 4), category: 'Hardware', sub_category: 'Computer', item_category: 'Laptop', due_by: iso(created + 3 * DAY), fr_due_by: iso(created + DAY), is_escalated: k % 17 === 0, spam: false, deleted: false, tags: k % 2 ? ['vip'] : [], custom_fields: { site: 'HQ' }, stats: { first_responded_at: iso(created + HOUR), resolved_at: null }, created_at: iso(created), updated_at: iso(updated) });
  // 250 tickets made over 25 days before today, each updated two hours
  // later; the last updated two hours before UTC midnight.
  const tickets = Array.from({ length: 250 }, (_, k) => ticket(k, MIDNIGHT - 25 * DAY + k * 2.4 * HOUR - 4 * HOUR, MIDNIGHT - 25 * DAY + k * 2.4 * HOUR - 2 * HOUR - 0.4 * HOUR + 0.4 * HOUR));
  tickets[249].updated_at = iso(MIDNIGHT - 2 * HOUR);
  const itil = (kind, k, t) => ({ id: k + 1, subject: `${kind} ${k}`, status: 1 + (k % 3), priority: 1 + (k % 4), impact: 1 + (k % 3), risk: 1 + (k % 4), change_type: 1 + (k % 4), approval_status: 1, agent_id: 500 + (k % 12), requester_id: 1000 + k, group_id: 70 + (k % 6), department_id: 80 + (k % 4), category: 'Network', known_error: k % 4 === 0, due_by: iso(t + 7 * DAY), planned_start_date: iso(t + DAY), planned_end_date: iso(t + 2 * DAY), custom_fields: {}, created_at: iso(t - DAY), updated_at: iso(t) });
  // 30 problems over the last 30 days; 45 changes over 90 days, 15 of them
  // before the start date (60 days back).
  const problems = Array.from({ length: 30 }, (_, k) => itil('Problem', k, MIDNIGHT - 30 * DAY + k * DAY + 3 * HOUR));
  const changes = Array.from({ length: 45 }, (_, k) => itil('Change', k, MIDNIGHT - 90 * DAY + k * 2 * DAY + 5 * HOUR));
  const stamp = { created_at: '2024-02-01T09:00:00Z', updated_at: '2025-02-01T09:00:00Z' };
  const data = {
    me: { agent: { id: 500, first_name: 'Ada', last_name: 'Admin', email: 'ada@acme.example' } },
    requesters: Array.from({ length: 130 }, (_, k) => ({ id: 1000 + k, first_name: `Req${k}`, last_name: 'Person', primary_email: `req${k}@acme.example`, job_title: 'Analyst', active: k % 20 !== 19, department_ids: [80 + (k % 4)], reporting_manager_id: null, location_id: 3, time_zone: 'Eastern Time (US & Canada)', language: 'en', custom_fields: {}, ...stamp })),
    agents: Array.from({ length: 12 }, (_, k) => ({ id: 500 + k, first_name: `Agent${k}`, last_name: 'Desk', email: `agent${k}@acme.example`, job_title: 'IT support', active: true, occasional: k === 11, department_ids: [], member_of: [70 + (k % 6)], roles: [{ role_id: 1, assignment_scope: 'entire_helpdesk' }], last_login_at: '2026-12-01T08:00:00Z', ...stamp })),
    groups: Array.from({ length: 6 }, (_, k) => ({ id: 70 + k, name: `Group ${k}`, description: '', escalate_to: null, unassigned_for: '30m', business_hours_id: null, members: [500 + k], observers: [], restricted: false, ...stamp })),
    departments: Array.from({ length: 4 }, (_, k) => ({ id: 80 + k, name: `Department ${k}`, description: '', head_user_id: 1000 + k, prime_user_id: null, domains: ['acme.example'], custom_fields: {}, ...stamp })),
    assets: Array.from({ length: 220 }, (_, k) => ({ id: 3000 + k, display_id: k + 1, name: `Laptop ${k}`, description: '', asset_type_id: 9, asset_tag: `ASSET-${k + 1}`, impact: 'low', usage_type: 'permanent', user_id: 1000 + (k % 130), location_id: 3, department_id: 80 + (k % 4), agent_id: null, group_id: null, assigned_on: '2025-01-15T00:00:00Z', ...stamp })),
  };

  const page = (req, rows, key) => {
    const per = Number(req.query.get('per_page') || 30);
    if (per > 100) return fail(400, 'per_page must be at most 100');
    const n = Number(req.query.get('page') || 1);
    return { json: { [key]: rows.slice((n - 1) * per, n * per) } };
  };
  const since = (req, rows) => {
    const s = req.query.get('updated_since');
    if (s && !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(s)) return null;
    return rows.filter((r) => !s || r.updated_at >= s);
  };

  const handler = (req) => {
    calls += 1;
    const auth = Buffer.from(String(req.headers.authorization || '').replace(/^Basic /, ''), 'base64').toString();
    if (auth !== `${KEY}:X`) return fail(401, 'You have to be logged in to perform this action.');
    if (calls === 5) return { status: 429, headers: { 'retry-after': '1' }, json: { message: 'You have exceeded the limit of requests per minute' } };
    const p = req.path.replace(/^\/api\/v2/, '');
    if (p === '/agents/me') return { json: data.me };
    const live = { tickets, problems, changes }[p.slice(1)];
    if (live) {
      const rows = since(req, live);
      if (!rows) return { status: 400, json: { description: 'Validation failed', errors: [{ field: 'updated_since', message: 'invalid date' }] } };
      return page(req, rows.slice().sort((a, b) => a.created_at.localeCompare(b.created_at)), p.slice(1));
    }
    if (data[p.slice(1)]) return page(req, data[p.slice(1)], p.slice(1));
    return fail(404, `Not found: ${p}`);
  };

  return {
    key: KEY,
    handler,
    // Two tickets updated and one new; one problem updated; a new asset.
    advance: () => {
      const now = Date.now();
      tickets[10].updated_at = iso(now - 20 * MINUTE);
      tickets[11].updated_at = iso(now - 15 * MINUTE);
      tickets.push(ticket(250, now - 10 * MINUTE, now - 10 * MINUTE));
      problems[3].updated_at = iso(now - 5 * MINUTE);
      data.assets.push({ ...data.assets[0], id: 3999, display_id: 999, name: 'New laptop' });
    },
  };
};

module.exports = { createFreshserviceApi, ORIGIN };
