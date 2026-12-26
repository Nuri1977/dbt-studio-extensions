'use strict';
// Recorded Productive API (v2, JSON:API) for the tests, written by hand in
// the shape of Productive's developer documentation (developer.productive.io);
// NOT captured from a real organization. Every name in it is made up.
//
// X-Auth-Token and X-Organization-Id headers on
// https://api.productive.io/api/v2. Lists answer { data: [{ id, type,
// attributes, relationships }], meta } and take page[number] and page[size]
// (200 at most). Errors are { errors: [{ status, detail }] }; one 429.

const ORIGIN = 'https://api.productive.io';
const TOKEN = 'productive-token-123';
const ORG = '4242';
const t = '2026-11-02T09:00:00.000+01:00';
const one = (type, id) => ({ data: id === null ? null : { type, id: String(id) } });
const res = (type, id, attributes, relationships = {}) => ({ id: String(id), type, attributes, relationships });

const createProductiveApi = () => {
  let calls = 0;
  const projects = Array.from({ length: 8 }, (_, k) => res('projects', 100 + k, { name: `Project ${k}`, project_number: `${k}`, project_type_id: 2, public_access: true, archived_at: null, created_at: t, last_activity_at: t }, { company: one('companies', 300 + (k % 4)), project_manager: one('people', 200), workflow: one('workflows', 1) }));
  const people = Array.from({ length: 15 }, (_, k) => res('people', 200 + k, { first_name: 'Ada', last_name: `${k}`, email: `ada${k}@example.com`, title: 'Developer', status: 1, joined_at: t, archived_at: null, created_at: t, last_seen_at: t }, { manager: one('people', k ? 200 : null), company: one('companies', 300) }));
  const companies = Array.from({ length: 4 }, (_, k) => res('companies', 300 + k, { name: `Client ${k}`, company_code: `C${k}`, billing_name: `Client ${k} Ltd`, domain: null, default_currency: 'EUR', tag_list: ['retainer'], archived_at: null, created_at: t, last_activity_at: t }, { default_subsidiary: one('subsidiaries', 1) }));
  const deals = Array.from({ length: 6 }, (_, k) => res('deals', 400 + k, { name: `Deal ${k}`, number: `${k}`, date: '2026-11-01', end_date: null, budget: k % 2 === 0, probability: 50, currency: 'EUR', closed_at: null, created_at: t, updated_at: t }, { company: one('companies', 300), project: one('projects', 100 + k), responsible: one('people', 200), deal_status: one('deal_statuses', 1) }));
  const tasks = Array.from({ length: 25 }, (_, k) => res('tasks', 500 + k, { title: `Task ${k}`, number: k, closed: k % 5 === 0, due_date: '2026-12-31', initial_estimate: 120, worked_time: 60, created_at: t, updated_at: t, closed_at: null }, { project: one('projects', 100 + (k % 8)), assignee: one('people', 200 + (k % 15)), task_list: one('task_lists', 9), workflow_status: one('workflow_statuses', 3) }));
  const timeEntries = [];
  const addEntry = (k) => timeEntries.push(res('time_entries', 1000 + k, { date: '2026-11-0' + (1 + (k % 9)), time: 30 + k, billable_time: 30, note: 'Work', approved: false, created_at: t, updated_at: t }, { person: one('people', 200 + (k % 15)), service: one('services', 7), task: one('tasks', 500 + (k % 25)) }));
  for (let k = 0; k < 250; k += 1) addEntry(k);
  const all = { projects, people, companies, deals, tasks, time_entries: timeEntries, organization_memberships: people };
  const handler = (req) => {
    if (req.headers['x-auth-token'] !== TOKEN || req.headers['x-organization-id'] !== ORG) return { status: 401, json: { errors: [{ status: '401', title: 'Unauthorized', detail: 'Invalid token' }] } };
    calls += 1;
    if (calls === 3) return { status: 429, headers: { 'retry-after': '1' }, json: { errors: [{ status: '429', detail: 'Rate limit exceeded' }] } };
    const rows = all[req.path.replace('/api/v2/', '')];
    if (!rows) return { status: 404, json: { errors: [{ status: '404', detail: 'Not found' }] } };
    const per = Math.min(Number(req.query.get('page[size]') || 30), 200);
    const page = Number(req.query.get('page[number]') || 1);
    return { json: { data: rows.slice((page - 1) * per, page * per), meta: { current_page: page, total_pages: Math.ceil(rows.length / per), total_count: rows.length, page_size: per } } };
  };
  return { token: TOKEN, org: ORG, handler, advance: () => addEntry(250) };
};

module.exports = { createProductiveApi, ORIGIN };
