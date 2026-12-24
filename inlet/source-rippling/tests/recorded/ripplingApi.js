'use strict';
// Recorded Rippling Platform API for the tests, written by hand in the shape
// of Rippling's developer reference (developer.rippling.com); NOT captured
// from a real company. Every name in it is made up.
//
// https://api.rippling.com/platform/api with "Authorization: Bearer <token>".
// Lists answer a plain JSON list; employees, departments and teams take limit
// (at most 100) and offset. Errors are { detail }; one 429 on the way.

const ORIGIN = 'https://api.rippling.com';
const TOKEN = 'rippling_recorded_token';
const HOUR = 3600000;
const DAY = 24 * HOUR;

const iso = (t) => new Date(t).toISOString();
const day = (t) => iso(t).slice(0, 10);

const createRipplingApi = () => {
  let calls = 0;
  const MIDNIGHT = Math.floor(Date.now() / DAY) * DAY;
  const employees = Array.from({ length: 230 }, (_, k) => ({ id: `role${k}`, name: `First${k} Last${k}`, firstName: `First${k}`, lastName: `Last${k}`, workEmail: `p${k}@acme.example`, roleState: k % 23 ? 'ACTIVE' : 'TERMINATED', title: 'Analyst', department: `dep${k % 5}`, manager: k ? 'role0' : null, workLocation: `loc${k % 2}`, employmentType: k % 9 ? 'SALARIED_FT' : 'CONTRACTOR', flsaStatus: 'EXEMPT', startDate: '2023-05-01', endDate: k % 23 ? null : '2026-08-31', spokeId: null }));
  const named = (p, n) => Array.from({ length: n }, (_, k) => ({ id: `${p}${k}`, name: `${p} ${k}`, parent: k ? `${p}0` : null }));
  // 90 leave requests, one changed a day over the last 90 days, the newest
  // two days ago.
  const leave = (k, t) => ({ id: `lr${k}`, role: `role${k % 230}`, roleName: `First${k % 230}`, status: k % 5 ? 'APPROVED' : 'PENDING', startDate: day(t + 14 * DAY), endDate: day(t + 15 * DAY), numHours: 8, leavePolicy: 'pol1', policyDisplayName: 'PTO', reasonForLeave: '', processedBy: k % 5 ? 'role0' : null, processedAt: k % 5 ? iso(t + HOUR) : null, createdAt: iso(t - DAY), updatedAt: iso(t + HOUR) });
  const leaves = Array.from({ length: 90 }, (_, k) => leave(k, MIDNIGHT - (91 - k) * DAY));
  const data = {
    'employees/include_terminated': employees,
    departments: named('dep', 5),
    teams: named('team', 7),
    levels: named('lvl', 4),
    work_locations: [{ id: 'loc0', nickname: 'HQ', address: { city: 'San Francisco', country: 'US' } }, { id: 'loc1', nickname: 'Remote', address: null }],
    leave_requests: leaves,
  };
  const paged = new Set(['employees/include_terminated', 'departments', 'teams']);

  const handler = (req) => {
    if (req.headers.authorization !== `Bearer ${TOKEN}`) return { status: 401, json: { detail: 'Invalid token.' } };
    calls += 1;
    if (calls === 4) return { status: 429, headers: { 'retry-after': '1' }, json: { detail: 'Request was throttled.' } };
    const p = req.path.replace(/^\/platform\/api\//, '');
    if (p === 'companies/current') return { json: { id: 'co1', name: 'Acme Corp', primaryEmail: 'hr@acme.example' } };
    const rows = data[p];
    if (!rows) return { status: 404, json: { detail: 'Not found.' } };
    if (!paged.has(p)) return { json: rows };
    const limit = Number(req.query.get('limit') || 100);
    if (limit > 100) return { status: 400, json: { detail: 'limit must be at most 100' } };
    const offset = Number(req.query.get('offset') || 0);
    return { json: rows.slice(offset, offset + limit) };
  };

  return {
    token: TOKEN,
    handler,
    // A leave request is approved today, and a new one comes in.
    advance: () => { leaves[89] = { ...leaves[89], status: 'APPROVED', updatedAt: iso(MIDNIGHT + HOUR) }; leaves.push(leave(90, MIDNIGHT)); },
  };
};

module.exports = { createRipplingApi, ORIGIN };
