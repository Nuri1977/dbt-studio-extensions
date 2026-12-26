'use strict';
// Recorded Freshteam API for the tests, written by hand in the shape of
// Freshteam's API reference (developers.freshteam.com/api); NOT captured from
// a real account. Every name in it is made up.
//
// Bearer key on https://{domain}.freshteam.com/api. Lists answer a bare JSON
// array, 50 a page, take page and give the next page in a Link header.
// Errors are { code, message }; one 429.

const ORIGIN = 'https://acme.freshteam.com';
const KEY = 'freshteam_recorded_key';
const HOUR = 3600000;
const iso = (t) => new Date(t).toISOString();
const day = (t) => iso(t).slice(0, 10);

const createFreshteamApi = () => {
  let calls = 0;
  const T0 = Date.now() - 400 * 24 * HOUR;
  const stamp = (k) => ({ created_at: iso(T0 + k * HOUR), updated_at: iso(T0 + k * HOUR) });
  const departments = [{ id: 1, name: 'Engineering', deleted: false, ...stamp(0) }, { id: 2, name: 'Sales', deleted: false, ...stamp(0) }];
  const branches = [{ id: 5, name: 'HQ', city: 'Chennai', country_code: 'IN', time_zone: 'Asia/Kolkata', main_office: true, deleted: false, ...stamp(0) }];
  const teams = [{ id: 8, name: 'Platform', deleted: false, ...stamp(0) }];
  const employees = [];
  const addEmployee = (k) => employees.push({ id: 1000 + k, employee_id: `E${k}`, first_name: `Ravi ${k}`, last_name: 'Kumar', official_email: `ravi${k}@acme.example`, employee_type: 'full_time', status: k % 25 ? 'active' : 'inactive', designation: 'Engineer', department_id: 1 + (k % 2), branch_id: 5, reporting_to_id: k ? 1000 : null, team_ids: [8], joining_date: day(T0 + k * 24 * HOUR), termination_date: k % 25 ? null : day(T0 + 300 * 24 * HOUR), terminated: k % 25 === 0 && k > 0, deleted: false, ...stamp(k) });
  for (let k = 0; k < 120; k += 1) addEmployee(k);
  const jobs = [{ id: 70, title: 'Backend engineer', status: 'published', type: 'full_time', experience: '3-5 years', remote: true, department: { id: 1, name: 'Engineering' }, branch: { id: 5, name: 'HQ' }, closing_date: null, applicant_count: 14, deleted: false, ...stamp(0) }];
  const timeOffs = Array.from({ length: 7 }, (_, k) => ({ id: 300 + k, user_id: 1000 + k, leave_type_id: 2, start_date: day(T0 + k * 24 * HOUR), end_date: day(T0 + (k + 1) * 24 * HOUR), status: k % 2 ? 'approved' : 'pending', leave_units: 2, comments: '', ...stamp(k) }));
  const handler = (req) => {
    if (req.headers.authorization !== `Bearer ${KEY}`) return { status: 401, json: { code: 'unauthorized', message: 'Invalid API key' } };
    calls += 1;
    if (calls === 3) return { status: 429, headers: { 'retry-after': '1' }, json: { code: 'too_many_requests', message: 'Rate limit reached' } };
    const all = { '/api/employees': employees, '/api/departments': departments, '/api/branches': branches, '/api/teams': teams, '/api/job_postings': jobs, '/api/time_offs': timeOffs }[req.path];
    if (!all) return { status: 404, json: { code: 'not_found', message: 'Not found' } };
    const page = Number(req.query.get('page') || 1);
    const headers = { 'total-objects': String(all.length), 'total-pages': String(Math.ceil(all.length / 50)) };
    if (page * 50 < all.length) headers.link = `<${ORIGIN}${req.path}?page=${page + 1}>; rel="next"`;
    return { headers, json: all.slice((page - 1) * 50, page * 50) };
  };
  return { key: KEY, handler, advance: () => addEmployee(120) };
};

module.exports = { createFreshteamApi, ORIGIN };
