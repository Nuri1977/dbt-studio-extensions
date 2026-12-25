'use strict';
// Recorded Factorial API for the tests, written by hand in the shape of
// Factorial's API reference (apidoc.factorialhr.com); NOT captured from a
// real company. Every name in it is made up.
//
// x-api-key header; dated versions in the path (/api/<version>/resources/...).
// Lists take limit and after (a cursor) and answer { data: [...], meta: {
// has_next_page, has_previous_page, start_cursor, end_cursor, limit, total } }.
// Errors are { error: { message } }; one 429 on the way.

const ORIGIN = 'https://api.factorialhr.com';
const KEY = 'recorded-factorial-key';
const DAY = 86400000;
const iso = (t) => new Date(t).toISOString();
const day = (t) => iso(t).slice(0, 10);

const createFactorialApi = () => {
  let calls = 0;
  const T0 = Date.parse('2026-06-01T00:00:00Z');
  const stamp = (t) => ({ created_at: iso(t), updated_at: iso(t + DAY) });
  const employee = (k) => ({ id: 3000 + k, access_id: 9000 + k, company_id: 1, first_name: `First${k}`, last_name: `Last${k}`, full_name: `First${k} Last${k}`, email: `p${k}@acme.example`, manager_id: k ? 3000 : null, timeoff_manager_id: k ? 3000 : null, location_id: 10 + (k % 2), legal_entity_id: 1, terminated_on: k === 40 ? '2026-10-31' : null, active: k !== 40, ...stamp(T0 + k * DAY) });
  const data = {
    'employees/employees': Array.from({ length: 130 }, (_, k) => employee(k)),
    'teams/teams': [0, 1, 2].map((k) => ({ id: 50 + k, company_id: 1, name: ['Product', 'People', 'Sales'][k], description: '', employee_ids: [3000 + k, 3003 + k], lead_ids: [3000 + k] })),
    'locations/locations': [0, 1].map((k) => ({ id: 10 + k, company_id: 1, name: ['Barcelona', 'Remote'][k], timezone: 'Europe/Madrid', country: 'es', city: k ? '' : 'Barcelona', main: k === 0 })),
    'timeoff/leave_types': [0, 1].map((k) => ({ id: 70 + k, company_id: 1, name: ['Holidays', 'Sick leave'][k], color: '#fff', accrues: k === 0, approval_required: k === 0, active: true, half_days_units_enabled: true })),
    'timeoff/leaves': Array.from({ length: 60 }, (_, k) => ({ id: 80000 + k, employee_id: 3000 + (k % 130), leave_type_id: 70 + (k % 2), start_on: day(T0 + k * 3 * DAY), finish_on: day(T0 + (k * 3 + 1) * DAY), half_day: null, approved: k % 7 !== 3, status: k % 7 === 3 ? 'pending' : 'approved', description: '', duration_attributes: { days: 2, hours: 16 }, ...stamp(T0 + k * 3 * DAY - 10 * DAY) })),
    'attendance/shifts': Array.from({ length: 210 }, (_, k) => ({ id: 90000 + k, employee_id: 3000 + (k % 30), date: day(T0 + Math.floor(k / 30) * DAY), reference_date: day(T0 + Math.floor(k / 30) * DAY), clock_in: '09:00', clock_out: k % 30 === 29 ? null : '17:30', minutes: k % 30 === 29 ? null : 510, location_type: k % 3 ? 'office' : 'work_from_home', workable: true, automatic_clock_in: false, automatic_clock_out: false, ...stamp(T0 + Math.floor(k / 30) * DAY) })),
  };

  const handler = (req) => {
    if (req.headers['x-api-key'] !== KEY) return { status: 401, json: { error: { message: 'Invalid API key' } } };
    calls += 1;
    if (calls === 3) return { status: 429, headers: { 'retry-after': '1' }, json: { error: { message: 'Too many requests' } } };
    const m = /^\/api\/(\d{4}-\d\d-\d\d)\/resources\/(.+)$/.exec(req.path);
    if (!m || !data[m[2]]) return { status: 404, json: { error: { message: 'Not found' } } };
    const rows = data[m[2]];
    const limit = Number(req.query.get('limit') || 100);
    const after = req.query.get('after');
    if (after === '') return { status: 400, json: { error: { message: 'after cannot be empty' } } };
    const from = after ? Number(Buffer.from(after, 'base64').toString()) : 0;
    const page = rows.slice(from, from + limit);
    const end = from + page.length;
    return { json: { data: page, meta: { has_next_page: end < rows.length, has_previous_page: from > 0, start_cursor: Buffer.from(String(from)).toString('base64'), end_cursor: Buffer.from(String(end)).toString('base64'), limit, total: rows.length } } };
  };

  return { key: KEY, handler, advance: () => { data['employees/employees'].push(employee(130)); Object.assign(data['employees/employees'][41], { terminated_on: '2026-12-20', active: false }); } };
};

module.exports = { createFactorialApi, ORIGIN };
