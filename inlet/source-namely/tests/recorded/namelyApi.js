'use strict';
// Recorded Namely API (v1) for the tests, written by hand in the shape of
// Namely's developer reference (developers.namely.com); NOT captured from a
// real company. Every name in it is made up.
//
// https://<company>.namely.com/api/v1 with "Authorization: Bearer <token>".
// Lists take page (from 1) and per_page (at most 50) and answer
// { <name>: [...], meta: { count, total_count } }. Times are Unix seconds.
// Errors are { message }; one 429 on the way.

const ORIGIN = 'https://acme.namely.com';
const TOKEN = 'namely_recorded_token';
const DAY = 86400;

const createNamelyApi = () => {
  let calls = 0;
  const MIDNIGHT = Math.floor(Date.now() / 1000 / DAY) * DAY;
  const profile = (k, t) => ({ id: `pr-${k}`, email: `p${k}@acme.example`, first_name: `First${k}`, last_name: `Last${k}`, user_status: k % 17 ? 'active' : 'inactive', job_title: { id: `jt-${k % 3}`, title: `Title ${k % 3}` }, reports_to: k ? [{ id: 'pr-0', first_name: 'First0' }] : [], employee_type: { title: 'Full Time' }, start_date: '2024-01-08', departure_date: k % 17 ? null : '2026-05-31', created_at: MIDNIGHT - 600 * DAY, updated_at: t });
  // 110 profiles, one changed a day, the newest two days ago.
  const profiles = Array.from({ length: 110 }, (_, k) => profile(k, MIDNIGHT - (111 - k) * DAY + 3600));
  const data = {
    profiles,
    groups: Array.from({ length: 8 }, (_, k) => ({ id: `g-${k}`, title: `Group ${k}`, type: k % 2 ? 'Departments' : 'Offices', is_team: k % 2 === 1, count: 10 + k })),
    group_types: [{ id: 'gt-0', title: 'Departments', field_name: 'departments', platform_type: 'groups' }, { id: 'gt-1', title: 'Offices', field_name: 'offices', platform_type: 'groups' }],
    job_titles: Array.from({ length: 3 }, (_, k) => ({ id: `jt-${k}`, title: `Title ${k}`, parent: k ? 'jt-0' : null })),
  };

  const handler = (req) => {
    if (req.headers.authorization !== `Bearer ${TOKEN}`) return { status: 401, json: { message: 'Unauthorized' } };
    calls += 1;
    if (calls === 3) return { status: 429, headers: { 'retry-after': '1' }, json: { message: 'Too many requests' } };
    const name = req.path.replace(/^\/api\/v1\//, '');
    if (name === 'profiles/me') return { json: { profiles: [profiles[0]], meta: { count: 1, status: 200 } } };
    const rows = data[name];
    if (!rows) return { status: 404, json: { message: 'Not found' } };
    const per = Number(req.query.get('per_page') || 30);
    if (per > 50) return { status: 400, json: { message: 'per_page must be at most 50' } };
    const page = Number(req.query.get('page') || 1);
    const out = rows.slice((page - 1) * per, page * per);
    return { json: { [name]: out, meta: { count: out.length, total_count: rows.length, status: 200 } } };
  };

  return {
    token: TOKEN,
    handler,
    // A profile changes today, and a new hire is added.
    advance: () => { profiles[9] = profile(9, MIDNIGHT + 3600); profiles.push(profile(110, MIDNIGHT + 3600)); },
  };
};

module.exports = { createNamelyApi, ORIGIN };
