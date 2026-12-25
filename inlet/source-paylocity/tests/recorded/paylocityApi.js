'use strict';
// Recorded Paylocity Web Link API for the tests, written by hand in the shape
// of Paylocity's API reference (developer.paylocity.com); NOT captured from a
// real company. Every name and amount in it is made up.
//
// A client credentials token from /IdentityServer/connect/token (scope
// WebLinkAPI), then Bearer. /api/v2/companies/{id}/employees takes pagesize
// and pagenumber (from 0) and answers a list of { employeeId, statusCode,
// statusTypeCode }; one employee, and an employee's earnings (a list), by id;
// /api/v1/companies/{id}/codes/{type} answers [{ code, description }].
// Errors are [{ field, message }] or { errors: [...] }; one 429 on the way.

const ORIGIN = 'https://api.paylocity.com';
const CLIENT_ID = 'recorded-paylocity-client';
const CLIENT_SECRET = 'recorded-paylocity-secret';
const COMPANY = 'R1234';

const createPaylocityApi = () => {
  let calls = 0;
  let issued = 0;
  const person = (k) => ({
    employeeId: String(1000 + k), companyName: 'Acme Payroll', firstName: `First${k}`, lastName: `Last${k}`, preferredName: '',
    status: { employeeStatus: k % 10 === 9 ? 'T' : 'A', statusType: k % 10 === 9 ? 'T' : 'A', effectiveDate: '2025-01-01T00:00:00', hireDate: `20${String(15 + (k % 10)).padStart(2, '0')}-03-01T00:00:00`, terminationDate: k % 10 === 9 ? '2026-06-30T00:00:00' : null },
    departmentPosition: { costCenter1: ['ENG', 'OPS', 'SALES'][k % 3], costCenter2: '', costCenter3: '', jobTitle: ['Engineer', 'Operator', 'Seller'][k % 3], positionCode: `P${k % 3}`, supervisorEmployeeId: k ? '1000' : null, employeeType: k % 4 ? 'RFT' : 'RPT' },
    primaryPayRate: { payType: k % 4 ? 'Salary' : 'Hourly', payFrequency: 'B', baseRate: k % 4 ? 0 : 25 + k / 10, salary: k % 4 ? 60000 + k * 100 : 0, effectiveDate: '2026-01-01T00:00:00' },
    workAddress: { emailAddress: `e${k}@acme.example`, city: 'Springfield', state: 'IL', country: 'USA' },
  });
  const people = Array.from({ length: 23 }, (_, k) => person(k));
  const earnings = (k) => [{ earningCode: 'REG', earningType: 'Regular', amount: 0, rate: 0, calculationCode: 'Rate', frequency: 'E', startDate: '2026-01-01T00:00:00', endDate: null, isSelfInsured: false, annualMaximum: 0, goal: 0, paidTowardsGoal: 0, costCenter1: people[k].departmentPosition.costCenter1 }]
    .concat(k % 5 === 0 ? [{ earningCode: 'BON', earningType: 'Bonus', amount: 500, rate: 0, calculationCode: 'Flat', frequency: 'O', startDate: '2026-04-01T00:00:00', endDate: '2026-04-30T00:00:00', isSelfInsured: false, annualMaximum: 0, goal: 0, paidTowardsGoal: 0, costCenter1: '' }] : []);
  const codes = { costcenter1: [['ENG', 'Engineering'], ['OPS', 'Operations'], ['SALES', 'Sales']], deductions: [['401K', '401(k)'], ['MED', 'Medical']], earnings: [['REG', 'Regular'], ['BON', 'Bonus'], ['OT', 'Overtime']] };

  const token = (req) => {
    if (req.method !== 'POST' || req.path !== '/IdentityServer/connect/token') return { status: 404, json: { error: 'not_found' } };
    const b = req.body || {};
    let id = b.client_id;
    let secret = b.client_secret;
    const basic = /^Basic (.+)$/.exec(req.headers.authorization || '');
    if (basic) [id, secret] = Buffer.from(basic[1], 'base64').toString().split(':');
    if (b.grant_type !== 'client_credentials' || b.scope !== 'WebLinkAPI') return { status: 400, json: { error: 'invalid_scope' } };
    if (id !== CLIENT_ID || secret !== CLIENT_SECRET) return { status: 400, json: { error: 'invalid_client' } };
    issued += 1;
    return { json: { access_token: `recorded-paylocity-access-${issued}`, expires_in: 3600, token_type: 'Bearer', scope: 'WebLinkAPI' } };
  };

  const api = (req) => {
    if (req.path.startsWith('/IdentityServer/')) return token(req);
    if (!/^Bearer recorded-paylocity-access-\d+$/.test(req.headers.authorization || '')) return { status: 401, json: [{ field: null, message: 'Authorization has been denied for this request.' }] };
    calls += 1;
    if (calls === 6) return { status: 429, headers: { 'retry-after': '1' }, json: [{ field: null, message: 'Too many requests' }] };
    let m = /^\/api\/v2\/companies\/([^/]+)\/employees(?:\/(\d+)(\/earnings)?)?$/.exec(req.path);
    if (m) {
      if (m[1] !== COMPANY) return { status: 403, json: [{ field: 'companyId', message: 'Access to company denied.' }] };
      if (!m[2]) {
        const size = Number(req.query.get('pagesize') || 25);
        const page = Number(req.query.get('pagenumber') || 0);
        return { json: people.slice(page * size, (page + 1) * size).map((p) => ({ employeeId: p.employeeId, statusCode: p.status.employeeStatus, statusTypeCode: p.status.statusType })) };
      }
      const k = people.findIndex((p) => p.employeeId === m[2]);
      if (k < 0) return { status: 404, json: [{ field: 'employeeId', message: 'Employee not found' }] };
      return { json: m[3] ? earnings(k) : people[k] };
    }
    m = /^\/api\/v1\/companies\/([^/]+)\/codes\/([^/]+)$/.exec(req.path);
    if (m && m[1] === COMPANY) return { json: (codes[m[2]] || []).map(([code, description]) => ({ code, description })) };
    return { status: 404, json: [{ field: null, message: 'Not found' }] };
  };

  return { clientId: CLIENT_ID, clientSecret: CLIENT_SECRET, company: COMPANY, api, advance: () => { people.push(person(23)); people[4].departmentPosition.jobTitle = 'Lead Engineer'; } };
};

module.exports = { createPaylocityApi, ORIGIN };
