'use strict';
// Recorded BambooHR API v1 for the tests, written from BambooHR's own API
// documentation (documentation.bamboohr.com). NOT captured from a real
// account: every record here is sample data made up in the documented shape.
//
// - https://{companyDomain}.bamboohr.com/api/v1, HTTP Basic with the API
//   key as the user name and any password. JSON only when the request says
//   Accept: application/json (XML otherwise).
// - GET /employees: { data: [{ employeeId, firstName, lastName,
//   preferredName, photoUrl, jobTitleName, status, _restrictedFields, ...the
//   fields asked for }], meta: { total, page: { limit, nextCursor,
//   prevCursor } }, _links }; page[limit] up to 2500 (default 250),
//   page[after] a cursor.
// - GET /employees/changed?since=<ISO> (required): { latest, employees:
//   { "<id>": { id, action, lastChanged } } }, changes strictly after since.
// - GET /employees/changed/tables/{table}?since=<ISO>: { table, employees:
//   { "<id>": { lastChanged, rows: [...] } } }: every row of each employee
//   changed since. GET /employees/all/tables/{table}: a list of rows, each
//   with id and employeeId.
// - GET /time_off/requests?updatedSince=<ISO>: a list, updated >= since,
//   oldest first (start and end are required without updatedSince).
// - GET /meta/users: an object keyed by user ID. GET /meta/fields: a list.
// - GET /applicant_tracking/jobs: a list. GET /applicant_tracking/
//   applications: { paginationComplete, nextPageUrl, applications }.
// - Errors: an empty body with an X-BambooHR-Error-Message header; one 429
//   with Retry-After on the way.

const DOMAIN = 'rosetta';
const ORIGIN = `https://${DOMAIN}.bamboohr.com`;
const API_KEY = 'recorded-bamboohr-key';
const HOUR = 3600 * 1000;
const MIN = 60 * 1000;
const T0 = Date.parse('2025-01-01T00:00:00Z');

const iso = (ms) => new Date(ms).toISOString().replace('.000Z', 'Z');
const day = (ms) => iso(ms).slice(0, 10);
const fail = (status, message) => ({ status, text: '', headers: { 'x-bamboohr-error-message': message } });

const DEPARTMENTS = ['Engineering', 'Sales', 'Marketing', 'Support', 'Finance', 'People'];
const LOCATIONS = ['Skopje', 'Berlin', 'Remote'];

const createBambooHrApi = () => {
  let data;
  let calls = 0;

  const person = (k, at, extra = {}) => ({
    id: String(100 + k),
    firstName: 'Employee',
    lastName: String(k),
    preferredName: k % 9 === 0 ? `Emp ${k}` : null,
    photoUrl: `https://images.example.com/photos/${100 + k}.jpg`,
    jobTitleName: k % 4 ? 'Engineer' : 'Manager',
    status: k % 20 === 19 ? 'Inactive' : 'Active',
    workEmail: `employee${k}@rosetta.example`,
    mobilePhone: k % 3 ? null : `+389 70 555 ${String(k).padStart(3, '0')}`,
    workPhone: null,
    hireDate: k % 50 === 7 ? '0000-00-00' : day(at - 400 * 24 * HOUR),
    terminationDate: k % 20 === 19 ? day(at) : null,
    departmentId: 10 + (k % 6),
    departmentName: DEPARTMENTS[k % 6],
    divisionId: k % 2 ? 2 : 1,
    divisionName: k % 2 ? 'Europe' : 'Americas',
    locationId: 20 + (k % 3),
    locationName: LOCATIONS[k % 3],
    reportsToId: k ? 100 + Math.floor(k / 10) : null,
    reportsToName: k ? `Employee ${Math.floor(k / 10)}` : null,
    socialSecurityNumber: '000-00-0000',
    lastChanged: iso(at),
    action: 'Inserted',
    ...extra,
  });

  let rowId = 0;
  const jobRow = (emp, at, title) => ({ id: String(++rowId), employeeId: emp.id, date: day(at), location: emp.locationName, department: emp.departmentName, division: emp.divisionName, jobTitle: title || emp.jobTitleName, reportsTo: emp.reportsToName });
  const statusRow = (emp, at, status, extra = {}) => ({ id: String(++rowId), employeeId: emp.id, date: day(at), employmentStatus: status, comment: null, terminationReasonId: null, terminationTypeId: null, terminationRehireId: null, terminationRegrettableId: null, ...extra });
  const payRow = (emp, at, amount, extra = {}) => ({ id: String(++rowId), employeeId: emp.id, startDate: day(at), endDate: null, rate: { currency: 'USD', value: amount.toFixed(2) }, type: 'Salary', exempt: 'Exempt', reason: null, comment: null, paidPer: 'Year', paySchedule: 'Twice a month', overtimeRate: null, ...extra });

  const build = () => {
    rowId = 0;
    const employees = Array.from({ length: 600 }, (_, k) => person(k, T0 + k * 4 * HOUR + 3 * MIN));
    // Four employees already deleted: only the change list still names them.
    const deleted = Array.from({ length: 4 }, (_, k) => person(900 + k, T0 + (2400 + k * 4) * HOUR + 3 * MIN, { action: 'Deleted' }));
    const tables = { jobInfo: [], employmentStatus: [], compensation: [] };
    employees.forEach((emp, k) => {
      const hired = Date.parse(`${emp.hireDate === '0000-00-00' ? '2024-01-01' : emp.hireDate}T00:00:00Z`);
      if (k % 3 === 0) tables.jobInfo.push(jobRow(emp, hired, 'Associate'));
      tables.jobInfo.push(jobRow(emp, hired + 200 * 24 * HOUR));
      tables.employmentStatus.push(statusRow(emp, hired, 'Full-Time'));
      if (k % 20 === 19) tables.employmentStatus.push(statusRow(emp, Date.parse(emp.lastChanged), 'Terminated', { terminationReasonId: '3', terminationTypeId: '1', terminationRehireId: '1', terminationRegrettableId: '2', comment: 'Moved abroad' }));
      tables.compensation.push(payRow(emp, hired, 50000 + (k % 10) * 2500, k % 4 === 0 ? { endDate: day(hired + 300 * 24 * HOUR) } : {}));
      if (k % 4 === 0) tables.compensation.push(payRow(emp, hired + 300 * 24 * HOUR, 55000 + (k % 10) * 2500, { reason: 'Promotion' }));
    });
    const types = [{ id: '1', name: 'Vacation', icon: 'palm-tree' }, { id: '2', name: 'Sick', icon: 'medical' }, { id: '3', name: 'Bereavement', icon: 'heart' }];
    const timeOff = Array.from({ length: 400 }, (_, k) => {
      const at = T0 + k * 5 * HOUR + 17 * MIN;
      const first = at + 10 * 24 * HOUR;
      const days = 1 + (k % 3);
      const dates = {};
      for (let d = 0; d < days; d += 1) dates[day(first + d * 24 * HOUR)] = k % 5 === 4 ? 8 : 1;
      return {
        id: String(5000 + k),
        employeeId: String(100 + (k % 600)),
        name: `Employee ${k % 600}`,
        start: day(first),
        end: day(first + (days - 1) * 24 * HOUR),
        created: day(at - HOUR),
        updated: iso(at),
        status: { lastChanged: day(at), lastChangedByUserId: '2', status: ['approved', 'approved', 'requested', 'denied', 'canceled'][k % 5] },
        type: types[k % 3],
        amount: { unit: k % 5 === 4 ? 'hours' : 'days', amount: k % 5 === 4 ? 8 * days : days },
        actions: { view: true, edit: false, cancel: false, approve: false, deny: false, bypass: false },
        dates,
        notes: { employee: k % 2 ? 'Family trip' : '', manager: '' },
      };
    });
    const users = {};
    for (let k = 0; k < 30; k += 1) users[String(2 + k)] = { id: 2 + k, employeeId: k < 25 ? 100 + k : 0, firstName: 'User', lastName: String(k), email: `user${k}@rosetta.example`, status: k === 29 ? 'disabled' : 'enabled', ...(k % 6 === 5 ? {} : { lastLogin: iso(T0 + k * 24 * HOUR) }) };
    const fields = Array.from({ length: 40 }, (_, k) => ({ id: k < 36 ? k + 1 : `4340.${k - 35}`, name: `Field ${k + 1}`, type: ['text', 'date', 'list', 'checkbox'][k % 4], ...(k % 3 ? { alias: `field${k + 1}` } : {}), ...(k === 39 ? { deprecated: true } : {}) }));
    const jobs = Array.from({ length: 12 }, (_, k) => ({ id: 300 + k, title: { id: k % 4 ? 40 + k : null, label: `Opening ${k}` }, postedDate: iso(T0 + k * 7 * 24 * HOUR), location: k === 3 ? null : { id: 20 + (k % 3), label: LOCATIONS[k % 3], address: {} }, department: { id: 10 + (k % 6), label: DEPARTMENTS[k % 6] }, status: { id: k % 4 === 3 ? 2 : 1, label: k % 4 === 3 ? 'Filled' : 'Open' }, hiringLead: k === 5 ? null : { employeeId: 100 + k, firstName: 'Employee', lastName: String(k), avatar: null, jobTitle: null }, newApplicantsCount: k % 4, activeApplicantsCount: 3 + k, totalApplicantsCount: 10 + k, postingUrl: k === 3 ? null : `${ORIGIN}/careers/${300 + k}` }));
    const applications = Array.from({ length: 230 }, (_, k) => application(k, T0 + k * 9 * HOUR));
    data = { employees, deleted, tables, timeOff, users, fields, jobs, applications };
  };

  const application = (k, at) => ({ id: 7000 + k, appliedDate: iso(at), status: { id: 1 + (k % 4), label: ['New', 'Reviewed', 'Interviewed', 'Hired'][k % 4] }, rating: k % 6 === 0 ? null : 1 + (k % 5), applicant: { id: 8000 + k, firstName: 'Applicant', lastName: String(k), avatar: null, email: `applicant${k}@example.com`, source: k % 2 ? 'Careers Page' : 'LinkedIn' }, job: { id: 300 + (k % 12), title: { id: null, label: `Opening ${k % 12}` } } });

  build();

  const cursor = (n) => Buffer.from(`o:${n}`).toString('base64url');
  const fromCursor = (c) => {
    const m = /^o:(\d+)$/.exec(Buffer.from(c, 'base64url').toString('utf8'));
    return m ? Number(m[1]) : null;
  };
  const since = (req, name) => {
    const raw = req.query.get(name);
    if (raw === null) return { missing: true };
    const at = Date.parse(raw);
    if (Number.isNaN(at) || !/^\d{4}-\d{2}-\d{2}T/.test(raw)) return { bad: true };
    return { at };
  };
  const BASE = ['employeeId', 'firstName', 'lastName', 'preferredName', 'photoUrl', 'jobTitleName', 'status'];

  const listEmployees = (req) => {
    const limit = req.query.has('page[limit]') ? Number(req.query.get('page[limit]')) : 250;
    if (!(Number.isInteger(limit) && limit >= 1 && limit <= 2500)) return { status: 400, json: { errors: [{ code: 'BadPage', message: 'page[limit] must be between 1 and 2500' }] } };
    let from = 0;
    if (req.query.has('page[after]')) {
      from = fromCursor(req.query.get('page[after]'));
      if (from === null) return { status: 400, json: { errors: [{ code: 'BadPage', message: 'Invalid cursor' }] } };
    }
    const extra = (req.query.get('fields') || '').split(',').filter(Boolean);
    const all = data.employees;
    const page = all.slice(from, from + limit).map((e) => {
      const out = { _restrictedFields: [] };
      for (const f of BASE) out[f] = f === 'employeeId' ? e.id : e[f] ?? null;
      for (const f of extra) if (f in e) out[f] = e[f];
      return out;
    });
    const next = from + limit < all.length ? cursor(from + limit) : null;
    return { json: { data: page, meta: { total: all.length, page: { limit, nextCursor: next, prevCursor: from ? cursor(Math.max(0, from - limit)) : null } }, _links: { self: { href: `/api/v1/employees?page[limit]=${limit}` }, ...(next ? { next: { href: `/api/v1/employees?page[limit]=${limit}&page[after]=${next}` } } : {}) } } };
  };

  const changed = (req) => {
    const s = since(req, 'since');
    if (s.missing || s.bad) return fail(400, 'since must be an ISO 8601 date and time');
    const employees = {};
    let latest = null;
    for (const e of [...data.employees, ...data.deleted]) {
      if (Date.parse(e.lastChanged) <= s.at) continue; // eslint-disable-line no-continue
      employees[e.id] = { id: e.id, action: e.action, lastChanged: e.lastChanged };
      if (!latest || e.lastChanged > latest) latest = e.lastChanged;
    }
    return { json: { latest, employees } };
  };

  const changedTable = (req, table) => {
    const s = since(req, 'since');
    if (s.missing || s.bad) return fail(400, 'since must be an ISO 8601 date and time');
    const employees = {};
    for (const e of data.employees) {
      if (Date.parse(e.lastChanged) <= s.at) continue; // eslint-disable-line no-continue
      // Rows as BambooHR sends them here, without employeeId: the key says whose.
      employees[e.id] = { lastChanged: e.lastChanged, rows: data.tables[table].filter((r) => r.employeeId === e.id).map(({ employeeId, ...row }) => row) };
    }
    return { json: { table, employees } };
  };

  const timeOff = (req) => {
    const s = since(req, 'updatedSince');
    if (s.bad) return fail(400, 'updatedSince must be an ISO 8601 date and time');
    if (s.missing && !(req.query.get('start') && req.query.get('end'))) return fail(400, 'start and end are required');
    const rows = data.timeOff.filter((r) => s.missing || Date.parse(r.updated) >= s.at);
    return { json: [...rows].sort((a, b) => (a.updated < b.updated ? -1 : a.updated > b.updated ? 1 : Number(a.id) - Number(b.id))) };
  };

  const applications = (req) => {
    const page = Number(req.query.get('page') || 1);
    if (req.query.get('applicationStatus') !== 'ALL') return { json: { paginationComplete: true, nextPageUrl: null, applications: [] } };
    const size = 100;
    const rows = data.applications.slice((page - 1) * size, page * size);
    const done = page * size >= data.applications.length;
    const q = new URLSearchParams(req.query);
    q.set('page', String(page + 1));
    return { json: { paginationComplete: done, nextPageUrl: done ? null : `${ORIGIN}/api/v1/applicant_tracking/applications?${q}`, applications: rows } };
  };

  const handler = (req) => {
    const user = (req.headers.authorization || '').startsWith('Basic ') ? Buffer.from(req.headers.authorization.slice(6), 'base64').toString('utf8').split(':')[0] : null;
    if (!req.headers.authorization) return fail(401, 'Your API key is missing.');
    if (user !== API_KEY) return fail(401, 'Invalid API key');
    if (!/application\/json/.test(req.headers.accept || '')) return { text: '<?xml version="1.0"?><directory></directory>', headers: { 'content-type': 'text/xml' } };
    calls += 1;
    if (calls === 6) return { status: 429, text: '', headers: { 'retry-after': '1', 'x-bamboohr-error-message': 'Rate limit hit' } };
    if (req.method !== 'GET') return fail(405, 'Method not allowed');
    const p = req.path.replace(/^\/api\/v1/, '');
    if (p === '/employees') return listEmployees(req);
    if (p === '/employees/changed') return changed(req);
    let m = /^\/employees\/changed\/tables\/([A-Za-z0-9]+)$/.exec(p);
    if (m) return data.tables[m[1]] ? changedTable(req, m[1]) : fail(404, 'Unknown table');
    m = /^\/employees\/all\/tables\/([A-Za-z0-9]+)$/.exec(p);
    if (m) return data.tables[m[1]] ? { json: data.tables[m[1]] } : fail(404, 'Unknown table');
    if (p === '/time_off/requests') return timeOff(req);
    if (p === '/meta/users') return { json: data.users };
    if (p === '/meta/fields') return { json: data.fields };
    if (p === '/applicant_tracking/jobs') return { json: data.jobs };
    if (p === '/applicant_tracking/applications') return applications(req);
    return fail(404, 'Not found');
  };

  return {
    domain: DOMAIN,
    origin: ORIGIN,
    apiKey: API_KEY,
    handler,
    reset: build,
    // Two new hires; employee 105 promoted (a new job row and a raise);
    // employee 107 terminated; employee 108 deleted; three new time off
    // requests and one approved; one new user; three new applications.
    advance: () => {
      const now = Date.now();
      const at = (minutesAgo) => iso(now - minutesAgo * MIN);
      for (let k = 0; k < 2; k += 1) {
        const emp = person(700 + k, now, { lastChanged: at(8 - k), hireDate: day(now), action: 'Inserted' });
        data.employees.push(emp);
        data.tables.jobInfo.push(jobRow(emp, now));
        data.tables.employmentStatus.push(statusRow(emp, now, 'Full-Time'));
        data.tables.compensation.push(payRow(emp, now, 60000));
      }
      const e5 = data.employees.find((e) => e.id === '105');
      Object.assign(e5, { jobTitleName: 'Senior Engineer', lastChanged: at(6), action: 'Updated' });
      data.tables.jobInfo.push(jobRow(e5, now, 'Senior Engineer'));
      data.tables.compensation.push(payRow(e5, now, 70000, { reason: 'Promotion' }));
      const e7 = data.employees.find((e) => e.id === '107');
      Object.assign(e7, { status: 'Inactive', terminationDate: day(now), lastChanged: at(5), action: 'Updated' });
      data.tables.employmentStatus.push(statusRow(e7, now, 'Terminated', { terminationReasonId: '1' }));
      const i8 = data.employees.findIndex((e) => e.id === '108');
      const [e8] = data.employees.splice(i8, 1);
      for (const t of Object.values(data.tables)) for (let i = t.length - 1; i >= 0; i -= 1) if (t[i].employeeId === '108') t.splice(i, 1);
      data.deleted.push({ ...e8, lastChanged: at(4), action: 'Deleted' });
      for (let k = 0; k < 3; k += 1) {
        const r = JSON.parse(JSON.stringify(data.timeOff[k]));
        Object.assign(r, { id: String(6000 + k), updated: at(9 - k), status: { lastChanged: day(now), lastChangedByUserId: '2', status: 'requested' } });
        data.timeOff.push(r);
      }
      Object.assign(data.timeOff.find((r) => r.id === '5002'), { updated: at(3), status: { lastChanged: day(now), lastChangedByUserId: '3', status: 'approved' } });
      data.users['40'] = { id: 40, employeeId: 700, firstName: 'User', lastName: 'New', email: 'new@rosetta.example', status: 'enabled' };
      for (let k = 0; k < 3; k += 1) data.applications.push(application(230 + k, now - k * MIN));
    },
  };
};

module.exports = { createBambooHrApi };
