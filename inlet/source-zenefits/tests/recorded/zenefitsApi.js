'use strict';
// Recorded Zenefits REST API for the tests, written by hand in the shape of
// Zenefits' developer reference (developers.zenefits.com); NOT captured from
// a real company. Every name and amount in it is made up.
//
// https://api.zenefits.com with "Authorization: Bearer <token>". Lists take
// limit (at most 100) and starting_after (an id) and answer
// { status, object, data: { object: '/meta/list', url, next_url, data }, error },
// next_url null on the last page. Links to other objects are
// { object: '/meta/ref/detail', ref_object, url }. Errors are { error };
// one 429 on the way.

const ORIGIN = 'https://api.zenefits.com';
const TOKEN = 'zenefits_recorded_token';
const DAY = 86400000;

const iso = (t) => new Date(t).toISOString();
const day = (t) => iso(t).slice(0, 10);
const ref = (kind, id) => (id === null ? null : { object: '/meta/ref/detail', ref_object: kind, url: `${ORIGIN}${kind}/${id}` });

const createZenefitsApi = () => {
  let calls = 0;
  const MIDNIGHT = Math.floor(Date.now() / DAY) * DAY;
  const people = Array.from({ length: 170 }, (_, k) => ({ id: String(700 + k), object: '/core/people', first_name: `First${k}`, last_name: `Last${k}`, preferred_name: null, work_email: `p${k}@acme.example`, status: k % 17 ? 'active' : 'terminated', title: 'Associate', type: 'employee', department: ref('/core/departments', 40 + (k % 3)), location: ref('/core/locations', 60 + (k % 2)), manager: ref('/core/people', k ? 700 : null) }));
  const employments = people.map((p, k) => ({ id: String(2000 + k), object: '/core/employments', person: ref('/core/people', p.id), hire_date: '2023-06-01', termination_date: k % 17 ? null : '2026-03-31', termination_type: k % 17 ? null : 'voluntary', employment_type: 'full_time', comp_type: k % 3 ? 'salary' : 'hourly', annual_salary: k % 3 ? '85000.00' : null, pay_rate: k % 3 ? null : '28.50', working_hours_per_week: '40' }));
  // 100 vacation requests, one made a day, the newest today.
  const vacation = (k, t) => ({ id: String(9000 + k), object: '/time_off/vacation_requests', status: k % 4 ? 'approved' : 'requested', start_date: day(t + 20 * DAY), end_date: day(t + 21 * DAY), hours: '16.00', reason: '', deny_reason: null, person: ref('/core/people', 700 + (k % 170)), vacation_type: ref('/time_off/vacation_types', 80 + (k % 2)), created_date: iso(t), approved_date: k % 4 ? iso(t + DAY) : null });
  const vacations = Array.from({ length: 100 }, (_, k) => vacation(k, MIDNIGHT - (99 - k) * DAY));
  const data = {
    '/core/companies': [{ id: '1', name: 'Acme Corp' }],
    '/core/people': people,
    '/core/employments': employments,
    '/core/departments': Array.from({ length: 3 }, (_, k) => ({ id: String(40 + k), name: `Dept ${k}` })),
    '/core/locations': [{ id: '60', name: 'HQ', city: 'San Francisco', state: 'CA', country: 'US' }, { id: '61', name: 'Austin', city: 'Austin', state: 'TX', country: 'US' }],
    '/time_off/vacation_types': [{ id: '80', name: 'PTO', status: 'active', counts_as: 'vacation' }, { id: '81', name: 'Sick', status: 'active', counts_as: 'sick' }],
    '/time_off/vacation_requests': vacations,
  };

  const handler = (req) => {
    if (req.headers.authorization !== `Bearer ${TOKEN}`) return { status: 401, json: { status: 401, error: 'Invalid token', data: null } };
    calls += 1;
    if (calls === 4) return { status: 429, headers: { 'retry-after': '1' }, json: { status: 429, error: 'Too many requests', data: null } };
    const rows = data[req.path];
    if (!rows) return { status: 404, json: { status: 404, error: 'Not found', data: null } };
    const limit = Number(req.query.get('limit') || 20);
    if (limit > 100) return { status: 400, json: { status: 400, error: 'limit must be at most 100', data: null } };
    const after = req.query.get('starting_after');
    const from = after ? rows.findIndex((r) => r.id === after) + 1 : 0;
    const page = rows.slice(from, from + limit);
    const more = from + limit < rows.length;
    return { json: { status: 200, object: '/meta/response', error: null, data: { object: '/meta/list', url: req.path, next_url: more ? `${ORIGIN}${req.path}?limit=${limit}&starting_after=${page[page.length - 1].id}` : null, data: page } } };
  };

  return {
    token: TOKEN,
    handler,
    // A new vacation request made today.
    advance: () => { vacations.push(vacation(100, MIDNIGHT + 3600000)); },
  };
};

module.exports = { createZenefitsApi, ORIGIN };
