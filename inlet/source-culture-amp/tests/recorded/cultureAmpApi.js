'use strict';
// Recorded Culture Amp Public API (v1) for the tests, written by hand in the
// shape of Culture Amp's API reference (developer.cultureamp.com); NOT
// captured from a real account. Every name in it is made up.
//
// POST https://api.cultureamp.com/v1/oauth2/token (Basic auth with the
// client ID and secret, a web form with grant_type client_credentials and a
// scope of target-entity:<account>:...) gives an access token sent as
// "Authorization: Bearer". Lists take limit (at most 100) and answer
// { data, pagination: { nextPath } }, nextPath null on the last page.
// Errors are { message }; one 429 on the way.

const ORIGIN = 'https://api.cultureamp.com';
const ACCOUNT = 'acct-recorded';
const CLIENT_ID = 'ca-recorded-id';
const CLIENT_SECRET = 'ca-recorded-secret';
const TOKEN = 'cultureamp_recorded_token';
const HOUR = 3600000;
const DAY = 24 * HOUR;
const BASIC = `Basic ${Buffer.from(`${CLIENT_ID}:${CLIENT_SECRET}`).toString('base64')}`;

const iso = (t) => new Date(t).toISOString();

const createCultureAmpApi = () => {
  let calls = 0;
  const MIDNIGHT = Math.floor(Date.now() / DAY) * DAY;
  const employee = (k, t) => ({ id: `e-${k}`, email: `p${k}@acme.example`, name: `Person ${k}`, preferredName: null, employeeIdentifier: `E${k}`, managerId: k ? 'e-0' : null, startDate: '2024-04-01', endDate: k % 25 ? null : '2026-07-31', createdAt: iso(MIDNIGHT - 365 * DAY), updatedAt: iso(t) });
  // 130 employees, one changed a day, the newest two days ago.
  const employees = Array.from({ length: 130 }, (_, k) => employee(k, MIDNIGHT - (131 - k) * DAY + HOUR));
  const demographics = employees.flatMap((e, k) => [{ employeeId: e.id, name: 'Department', value: `Dept ${k % 4}` }, { employeeId: e.id, name: 'Location', value: k % 2 ? 'Melbourne' : 'London' }]);
  const cycles = [{ id: 'pc-1', name: 'H1 2026', status: 'closed', startDate: '2026-01-01', endDate: '2026-06-30', createdAt: '2025-12-15T00:00:00Z' }, { id: 'pc-2', name: 'H2 2026', status: 'active', startDate: '2026-07-01', endDate: '2026-12-31', createdAt: '2026-06-15T00:00:00Z' }];
  const evaluations = (cycle) => Array.from({ length: cycle === 'pc-1' ? 120 : 60 }, (_, k) => ({ id: `${cycle}-ev-${k}`, employeeId: `e-${k}`, managerId: 'e-0', status: cycle === 'pc-1' ? 'completed' : 'in_progress', performanceRating: cycle === 'pc-1' ? ['exceeds', 'meets', 'below'][k % 3] : null, managerReview: { questions: 3 }, completedAt: cycle === 'pc-1' ? '2026-07-10T09:00:00Z' : null }));

  const list = (req, rows) => {
    const limit = Number(req.query.get('limit') || 50);
    if (limit > 100) return { status: 400, json: { message: 'limit must be at most 100' } };
    const at = Number(req.query.get('cursor') || 0);
    const end = at + limit;
    return { json: { data: rows.slice(at, end), pagination: { nextPath: end < rows.length ? `${req.path}?limit=${limit}&cursor=${end}` : null } } };
  };

  const handler = (req) => {
    if (req.path === '/v1/oauth2/token') {
      const b = req.body || {};
      if (req.headers.authorization !== BASIC) return { status: 401, json: { error: 'invalid_client', error_description: 'Client authentication failed' } };
      if (b.grant_type !== 'client_credentials' || !String(b.scope || '').startsWith(`target-entity:${ACCOUNT}:`)) return { status: 400, json: { error: 'invalid_scope', error_description: 'The scope does not name this account' } };
      return { json: { access_token: TOKEN, token_type: 'Bearer', expires_in: 3600 } };
    }
    if (req.headers.authorization !== `Bearer ${TOKEN}`) return { status: 401, json: { message: 'Unauthorized' } };
    calls += 1;
    if (calls === 3) return { status: 429, headers: { 'retry-after': '1' }, json: { message: 'Too Many Requests' } };
    if (req.path === '/v1/employees') return list(req, employees);
    if (req.path === '/v1/employee-demographics') return list(req, demographics);
    if (req.path === '/v1/performance-cycles') return list(req, cycles);
    const ev = /^\/v1\/performance-cycles\/(pc-\d)\/performance-evaluations$/.exec(req.path);
    if (ev) return list(req, evaluations(ev[1]));
    return { status: 404, json: { message: 'Not found' } };
  };

  return {
    account: ACCOUNT,
    clientId: CLIENT_ID,
    clientSecret: CLIENT_SECRET,
    handler,
    // A person changes today, and a new one starts.
    advance: () => { employees[7] = employee(7, MIDNIGHT + HOUR); employees.push(employee(130, MIDNIGHT + HOUR)); },
  };
};

module.exports = { createCultureAmpApi, ORIGIN };
