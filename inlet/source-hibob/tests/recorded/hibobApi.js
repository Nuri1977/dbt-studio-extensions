'use strict';
// Recorded HiBob (Bob) API (v1) for the tests, written by hand in the shape of
// HiBob's API reference (apidocs.hibob.com); NOT captured from a real
// company. Every name in it is made up.
//
// https://api.hibob.com/v1 with Basic auth (service user ID and token).
// POST /people/search answers { employees } with the fields asked for,
// grouped by category; GET /company/people/fields a plain list;
// GET /timeoff/requests/changes?since=<ISO> { changes };
// GET /timeoff/whosout?from&to { outs }; GET /tasks { tasks }. No paging.
// Errors are { error }; one 429 on the way.

const ORIGIN = 'https://api.hibob.com';
const ID = 'SERVICE-RECORDED';
const TOKEN = 'hibob_recorded_token';
const DAY = 86400000;
const AUTH = `Basic ${Buffer.from(`${ID}:${TOKEN}`).toString('base64')}`;

const iso = (t) => new Date(t).toISOString();
const day = (t) => iso(t).slice(0, 10);

const createHibobApi = () => {
  let calls = 0;
  const MIDNIGHT = Math.floor(Date.now() / DAY) * DAY;
  const employees = Array.from({ length: 80 }, (_, k) => ({ id: `${3000 + k}`, firstName: `First${k}`, surname: `Last${k}`, displayName: `First${k} Last${k}`, email: `p${k}@acme.example`, creationDateTime: iso(MIDNIGHT - 400 * DAY), work: { title: k % 8 ? 'Engineer' : 'Lead', department: `Dept ${k % 4}`, site: k % 2 ? 'London' : 'Berlin', startDate: '2024-02-01', reportsTo: k ? { id: '3000', displayName: 'First0 Last0' } : null, isManager: k % 8 === 0 }, internal: { status: k % 20 ? 'Active' : 'Inactive', terminationDate: k % 20 ? null : '2026-06-30' } }));
  const fields = Array.from({ length: 14 }, (_, k) => ({ id: `field_${k}`, category: k < 6 ? 'root' : 'work', name: `Field ${k}`, description: '', jsonPath: `${k < 6 ? 'root' : 'work'}.field${k}`, type: 'text', historical: k > 10 }));
  // 120 time off changes, one a day, the newest two days ago; at is when made.
  const change = (k, at) => ({ at, changeType: k % 6 ? 'Created' : 'Deleted', employeeId: `${3000 + (k % 80)}`, employeeDisplayName: `First${k % 80}`, employeeEmail: `p${k % 80}@acme.example`, requestId: 9000 + (k % 6 ? k : k - 1), policyTypeDisplayName: 'Holiday', type: 'days', startDate: day(at + 10 * DAY), startDatePortion: 'all_day', endDate: day(at + 11 * DAY), endDatePortion: 'all_day' });
  const changes = Array.from({ length: 120 }, (_, k) => change(k, MIDNIGHT - (121 - k) * DAY + 3600000));
  const outs = Array.from({ length: 30 }, (_, k) => ({ employeeId: `${3000 + k}`, employeeDisplayName: `First${k}`, employeeEmail: `p${k}@acme.example`, requestId: 9500 + k, policyTypeDisplayName: k % 3 ? 'Holiday' : 'Sick', type: 'days', startDate: day(MIDNIGHT + (k - 10) * DAY), startPortion: 'all_day', endDate: day(MIDNIGHT + (k - 9) * DAY), endPortion: 'all_day' }));
  const tasks = Array.from({ length: 12 }, (_, k) => ({ id: `t${k}`, title: 'Sign the handbook', status: k % 3 ? 'open' : 'closed', owner: { id: `${3000 + k}` }, requestedFor: { id: `${3001 + k}` }, workflowName: 'Onboarding', dueDate: day(MIDNIGHT + k * DAY), completionDate: k % 3 ? null : day(MIDNIGHT) }));

  const handler = (req) => {
    if (req.headers.authorization !== AUTH) return { status: 401, json: { error: 'Unauthorized' } };
    calls += 1;
    if (calls === 3) return { status: 429, headers: { 'retry-after': '1' }, json: { error: 'Too many requests' } };
    const p = req.path.replace(/^\/v1/, '');
    if (p === '/people/search') {
      if (req.method !== 'POST') return { status: 405, json: { error: 'Method not allowed' } };
      const body = req.body || {};
      const rows = body.showInactive ? employees : employees.filter((e) => e.internal.status === 'Active');
      return { json: { employees: (body.fields || []).length ? rows : rows.map((e) => ({ id: e.id })) } };
    }
    if (p === '/company/people/fields') return { json: fields };
    if (p === '/timeoff/requests/changes') {
      const since = Date.parse(req.query.get('since') || '');
      if (Number.isNaN(since)) return { status: 400, json: { error: 'since must be an ISO date-time' } };
      return { json: { changes: changes.filter((c) => c.at >= since).map(({ at, ...c }) => c) } };
    }
    if (p === '/timeoff/whosout') {
      const from = req.query.get('from');
      const to = req.query.get('to');
      if (!/^\d{4}-\d\d-\d\d$/.test(from || '') || !/^\d{4}-\d\d-\d\d$/.test(to || '')) return { status: 400, json: { error: 'from and to are dates' } };
      return { json: { outs: outs.filter((o) => o.endDate >= from && o.startDate <= to) } };
    }
    if (p === '/tasks') return { json: { tasks } };
    return { status: 404, json: { error: 'Not found' } };
  };

  return {
    id: ID,
    token: TOKEN,
    handler,
    // A new time off request made now.
    advance: () => { changes.push(change(121, Date.now())); },
  };
};

module.exports = { createHibobApi, ORIGIN };
