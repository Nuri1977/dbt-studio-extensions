'use strict';
// Recorded Float API (v3) for the tests, written by hand in the shape of
// Float's API reference (developer.float.com); NOT captured from a real team.
// Every name in it is made up.
//
// Bearer API key on https://api.float.com/v3, which asks for a User-Agent.
// Lists answer a bare array, take page and per-page (200 at most) and say
// the page count in X-Pagination headers. Errors are { message }; one 429.

const ORIGIN = 'https://api.float.com';
const TOKEN = 'float-key-123';
const ts = '2026-11-02 09:00:00';

const createFloatApi = () => {
  let calls = 0;
  const people = Array.from({ length: 230 }, (_, k) => ({ people_id: 1000 + k, name: `Pat ${k}`, email: `pat${k}@example.com`, job_title: 'Designer', department: { department_id: 1 + (k % 2), name: 'Design' }, active: 1, employee_type: 1, people_type_id: 1, work_days_hours: [0, 8, 8, 8, 8, 8, 0], start_date: '2025-01-06', end_date: null, default_hourly_rate: '80.00', tags: [], created: ts, modified: ts }));
  const projects = Array.from({ length: 12 }, (_, k) => ({ project_id: 200 + k, name: `Project ${k}`, client_id: 30 + (k % 3), color: '3ca0ff', notes: '', tags: ['web'], budget_type: 0, budget_total: null, non_billable: 0, tentative: 0, active: 1, project_manager: 9, start_date: '2026-01-05', end_date: null, created: ts, modified: ts }));
  const clients = [30, 31, 32].map((id) => ({ client_id: id, name: `Client ${id}` }));
  const tasks = Array.from({ length: 40 }, (_, k) => ({ task_id: 5000 + k, project_id: 200 + (k % 12), phase_id: 0, people_id: 1000 + k, name: 'Design', notes: '', start_date: '2026-12-01', end_date: '2026-12-05', start_time: null, hours: '4.0', status: 2, billable: 1, repeat_state: 0, created: ts, modified: ts }));
  const departments = [{ department_id: 1, name: 'Design', parent_id: null }, { department_id: 2, name: 'Build', parent_id: null }];
  const timeoffs = [{ timeoff_id: 70, timeoff_type_id: 1, timeoff_type_name: 'Holiday', people_ids: [1000, 1001], start_date: '2026-12-24', end_date: '2026-12-26', hours: null, full_day: 1, status: 2, created: ts, modified: ts }];
  const accounts = [{ account_id: 9, name: 'Sam Owner', email: 'sam@example.com', account_type: 1, active: 1, created: ts, modified: ts }];
  const all = { people, projects, clients, tasks, departments, timeoffs, accounts };
  const handler = (req) => {
    if (req.headers.authorization !== `Bearer ${TOKEN}`) return { status: 401, json: { message: 'Your request was made with invalid credentials.' } };
    if (!req.headers['user-agent']) return { status: 400, json: { message: 'User-Agent required' } };
    calls += 1;
    if (calls === 3) return { status: 429, headers: { 'retry-after': '1' }, json: { message: 'Rate limit exceeded' } };
    const m = /^\/v3\/([a-z]+)$/.exec(req.path);
    const rows = m && all[m[1]];
    if (!rows) return { status: 404, json: { message: 'Not found' } };
    const per = Math.min(Number(req.query.get('per-page') || 50), 200);
    const page = Number(req.query.get('page') || 1);
    return { headers: { 'x-pagination-total-count': String(rows.length), 'x-pagination-page-count': String(Math.ceil(rows.length / per)), 'x-pagination-current-page': String(page) }, json: rows.slice((page - 1) * per, page * per) };
  };
  return { token: TOKEN, handler, advance: () => clients.push({ client_id: 33, name: 'Client 33' }) };
};

module.exports = { createFloatApi, ORIGIN };
