'use strict';
// Recorded Kayako REST API (<subdomain>.kayako.com/api/v1) for the tests,
// written by hand from Kayako's developer reference (developer.kayako.com),
// in the shape it documents. NOT captured from a real help desk: every record
// here is sample data made up for the tests.
//
// Basic sign-in with an agent's email and password; a wrong one is a 401
// { status, errors: [{ code, message }] }. Lists answer { status, data,
// resource, offset, limit, total_count, next_url, last_url } and take limit
// and offset; next_url is left out on the last page. Related records are
// { id, resource_type } stubs. One 429.

const ORIGIN = 'https://acme.kayako.com';
const EMAIL = 'admin@acme.example.com';
const PASSWORD = 'recorded-password-1';
const T0 = Date.parse('2025-01-01T00:00:00Z');
const iso = (t) => new Date(t).toISOString().replace('.000Z', '+00:00');
const stub = (id, type) => (id === null ? null : { id, resource_type: type });

const createKayakoApi = () => {
  let calls = 0;
  const kase = (k, at) => ({ id: 10000 + k, legacy_id: `ABC-${k}-123`, subject: `Case ${k}`, status: stub(1 + (k % 5), 'case_status'), priority: stub(k % 4 ? 1 + (k % 4) : null, 'case_priority'), type: stub(1 + (k % 3), 'case_type'), channel: ['MAIL', 'MESSENGER', 'HELPCENTER'][k % 3], requester: stub(200 + (k % 80), 'user'), assigned_agent: stub(k % 6 ? 1 + (k % 6) : null, 'user'), assigned_team: stub(1 + (k % 3), 'team'), brand: stub(1, 'brand'), organization: stub(k % 2 ? 300 + (k % 12) : null, 'organization'), state: k % 5 === 4 ? 'TRASH' : 'ACTIVE', tags: k % 7 ? [] : [{ id: 1, name: 'vip', resource_type: 'tag' }], rating: k % 9 ? null : 'GOOD', created_at: iso(at), updated_at: iso(at + 3600000), last_replied_at: iso(at + 1800000), last_completed_at: null, resource_type: 'case' });
  const data = {
    cases: Array.from({ length: 275 }, (_, k) => kase(k, T0 + k * 3600000)),
    users: [
      ...Array.from({ length: 6 }, (_, k) => ({ id: 1 + k, full_name: `Agent ${k}`, role: { id: 2, type: k ? 'AGENT' : 'ADMIN', resource_type: 'role' }, organization: null, emails: [{ id: 50 + k, email: `agent${k}@acme.example.com`, is_primary: true }], is_enabled: true, locale: 'en-us', time_zone: 'Europe/London', teams: [stub(1 + (k % 3), 'team')], created_at: iso(T0 - 9e9), updated_at: iso(T0), last_active_at: iso(T0), resource_type: 'user' })),
      ...Array.from({ length: 80 }, (_, k) => ({ id: 200 + k, full_name: `Customer ${k}`, role: { id: 4, type: 'CUSTOMER', resource_type: 'role' }, organization: stub(k % 2 ? 300 + (k % 12) : null, 'organization'), emails: [{ id: 500 + k, email: `customer${k}@example.com`, is_primary: true }], is_enabled: k !== 79, locale: 'en-us', time_zone: null, teams: [], created_at: iso(T0 - 86400000 * (80 - k)), updated_at: iso(T0), last_active_at: null, resource_type: 'user' })),
    ],
    organizations: Array.from({ length: 12 }, (_, k) => ({ id: 300 + k, name: `Client ${k}`, is_shared: k === 0, domains: [{ id: k, domain: `client${k}.example.com`, resource_type: 'identity_domain' }], created_at: iso(T0 - 9e9), updated_at: iso(T0), resource_type: 'organization' })),
    teams: ['Support', 'Billing', 'Escalations'].map((title, k) => ({ id: 1 + k, title, businesshour: stub(1, 'business_hour'), created_at: iso(T0 - 9e9), updated_at: iso(T0), resource_type: 'team' })),
    brands: [{ id: 1, name: 'Acme', url: 'https://support.acme.example.com', sub_domain: 'acme', is_enabled: true, is_default: true, created_at: iso(T0 - 9e9), updated_at: iso(T0), resource_type: 'brand' }],
  };
  const auth = `Basic ${Buffer.from(`${EMAIL}:${PASSWORD}`).toString('base64')}`;
  const handler = (req) => {
    if (req.headers.authorization !== auth) return { status: 401, json: { status: 401, errors: [{ code: 'AUTHENTICATION_FAILED', message: 'Used authentication credentials are invalid', more_info: 'https://developer.kayako.com/api/v1/reference/errors/AUTHENTICATION_FAILED' }] } };
    calls += 1;
    if (calls === 4) return { status: 429, headers: { 'retry-after': '1' }, json: { status: 429, errors: [{ code: 'TOO_MANY_REQUESTS', message: 'Too many requests' }] } };
    const p = req.path.replace(/^\/api\/v1\//, '').replace(/\.json$/, '');
    if (!data[p]) return { status: 404, json: { status: 404, errors: [{ code: 'ENDPOINT_NOT_FOUND', message: 'Endpoint not found' }] } };
    const limit = Number(req.query.get('limit') ?? 10);
    if (!(limit >= 1 && limit <= 200)) return { status: 400, json: { status: 400, errors: [{ code: 'PARAMETER_INVALID', message: 'limit is invalid' }] } };
    const offset = Number(req.query.get('offset') ?? 0);
    const rows = data[p];
    const out = { status: 200, data: rows.slice(offset, offset + limit), resource: p.replace(/s$/, ''), offset, limit, total_count: rows.length };
    if (offset + limit < rows.length) out.next_url = `${ORIGIN}${req.path}?offset=${offset + limit}&limit=${limit}`;
    out.last_url = `${ORIGIN}${req.path}?offset=${Math.max(0, rows.length - limit)}&limit=${limit}`;
    return { json: out };
  };
  return {
    email: EMAIL,
    password: PASSWORD,
    handler,
    // Two new cases and an old one assigned.
    advance: () => {
      const now = Date.now();
      data.cases.push(kase(275, now - 7200000), kase(276, now - 3600000));
      data.cases[6] = { ...data.cases[6], assigned_agent: stub(3, 'user'), updated_at: iso(now) };
    },
  };
};

module.exports = { createKayakoApi, ORIGIN };
