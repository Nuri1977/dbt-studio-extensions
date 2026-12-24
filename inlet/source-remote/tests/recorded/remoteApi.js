'use strict';
// Recorded Remote API (v1) for the tests, written by hand in the shape of
// Remote's developer reference (developer.remote.com); NOT captured from a
// real company. Every name and amount in it is made up.
//
// https://gateway.remote.com/v1 with "Authorization: Bearer <token>". Lists
// take page (from 1) and page_size (at most 100) and answer
// { data: { <name>: [...], current_page, total_pages, total_count } }.
// Amounts are in cents. Errors are { message }; one 429 on the way.

const ORIGIN = 'https://gateway.remote.com';
const TOKEN = 'remote_recorded_token';
const DAY = 86400000;

const iso = (t) => new Date(t).toISOString();
const day = (t) => iso(t).slice(0, 10);

const createRemoteApi = () => {
  let calls = 0;
  const MIDNIGHT = Math.floor(Date.now() / DAY) * DAY;
  const employments = Array.from({ length: 210 }, (_, k) => ({ id: `emp-${k}`, full_name: `Person ${k}`, job_title: 'Engineer', work_email: `p${k}@acme.example`, personal_email: `p${k}@mail.example`, country: { code: ['PRT', 'MEX', 'IND'][k % 3], name: 'Somewhere' }, status: k % 21 ? 'active' : 'archived', type: k % 2 ? 'contractor' : 'employee', employment_lifecycle_stage: 'employment_onboarded', department: { id: `dep-${k % 4}`, name: `Dept ${k % 4}` }, provisional_start_date: '2025-03-01', created_at: iso(MIDNIGHT - 300 * DAY), updated_at: iso(MIDNIGHT - 3 * DAY) }));
  const timeoffs = Array.from({ length: 40 }, (_, k) => ({ id: `to-${k}`, employment_id: `emp-${k}`, timeoff_type: k % 4 ? 'paid_time_off' : 'sick_leave', status: 'approved', start_date: day(MIDNIGHT + k * DAY), end_date: day(MIDNIGHT + (k + 1) * DAY), timezone: 'Europe/Lisbon', notes: '', timeoff_days: [{ day: day(MIDNIGHT + k * DAY), hours: 8 }], created_at: iso(MIDNIGHT - 10 * DAY), updated_at: iso(MIDNIGHT - 10 * DAY) }));
  // 180 expenses, one a day over the last 180 days, the newest today.
  const expense = (k, t) => ({ id: `ex-${k}`, employment_id: `emp-${k % 210}`, title: 'Coworking', category: 'coworking', status: k % 5 ? 'approved' : 'pending', amount: 15000 + k, currency: { code: 'EUR', name: 'Euro', symbol: '€' }, expense_date: day(t), reviewed_at: k % 5 ? iso(t + DAY) : null });
  const expenses = Array.from({ length: 180 }, (_, k) => expense(k, MIDNIGHT - (179 - k) * DAY));
  const incentives = Array.from({ length: 15 }, (_, k) => ({ id: `inc-${k}`, employment_id: `emp-${k}`, type: 'signing_bonus', status: 'pending', amount: 100000, amount_tax_type: 'gross', effective_date: day(MIDNIGHT + 30 * DAY), note: '' }));
  const lists = { employments, timeoff: timeoffs, expenses, incentives };
  const keys = { employments: 'employments', timeoff: 'timeoffs', expenses: 'expenses', incentives: 'incentives' };

  const handler = (req) => {
    if (req.headers.authorization !== `Bearer ${TOKEN}`) return { status: 401, json: { message: 'Unauthorized' } };
    calls += 1;
    if (calls === 3) return { status: 429, headers: { 'retry-after': '1' }, json: { message: 'Too Many Requests' } };
    const name = req.path.replace(/^\/v1\//, '');
    const rows = lists[name];
    if (!rows) return { status: 404, json: { message: 'Not found' } };
    const size = Number(req.query.get('page_size') || 20);
    if (size > 100) return { status: 422, json: { message: 'page_size must be at most 100' } };
    const page = Number(req.query.get('page') || 1);
    return { json: { data: { [keys[name]]: rows.slice((page - 1) * size, page * size), current_page: page, total_pages: Math.max(1, Math.ceil(rows.length / size)), total_count: rows.length } } };
  };

  return {
    token: TOKEN,
    handler,
    // A new expense dated today.
    advance: () => { expenses.push(expense(180, MIDNIGHT)); },
  };
};

module.exports = { createRemoteApi, ORIGIN };
