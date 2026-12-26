'use strict';
// Recorded FreeAgent API v2 for the tests, written by hand in the shape of
// FreeAgent's API documentation (dev.freeagent.com/docs); NOT captured from
// a real company. Every name in it is made up.
//
// POST /v2/token_endpoint with grant_type=refresh_token answers an access
// token (1 hour). Lists answer { <resource>: [...] }, take page and per_page
// (100 at most), and link the next page in a Link header; contacts, invoices
// and bills take updated_since. Records are keyed by their url. Errors are
// { errors: { error: { message } } }; one 429.

const ORIGIN = 'https://api.freeagent.com';
const CLIENT_ID = 'fa_recorded_client';
const CLIENT_SECRET = 'fa_recorded_secret';
const REFRESH = 'fa_recorded_refresh';
const HOUR = 3600000;
const iso = (t) => new Date(t).toISOString().replace(/\.\d{3}Z$/, 'Z');
const U = `${ORIGIN}/v2`;

const createFreeAgentApi = () => {
  let calls = 0;
  let issued = 0;
  let now = Date.now();
  const T0 = now - 30 * 24 * HOUR;
  const contacts = [{ url: `${U}/contacts/1`, first_name: 'Dana', last_name: 'Moss', organisation_name: 'Moss Design', email: 'dana@moss.example', phone_number: '+44 20 0000 0000', town: 'Leeds', country: 'United Kingdom', status: 'Active', default_payment_terms_in_days: 30, created_at: iso(T0), updated_at: iso(T0) }];
  const invoices = [];
  const add = (k, at) => invoices.push({ url: `${U}/invoices/${100 + k}`, contact: `${U}/contacts/1`, project: k % 2 ? `${U}/projects/5` : undefined, reference: `INV-${String(k + 1).padStart(3, '0')}`, dated_on: '2026-12-01', due_on: '2026-12-31', paid_on: k % 3 ? undefined : '2026-12-10', status: k % 3 ? 'Open' : 'Paid', long_status: k % 3 ? 'Open - due in 5 days' : 'Paid', currency: 'GBP', exchange_rate: '1.0', net_value: '100.0', sales_tax_value: '20.0', total_value: '120.0', paid_value: k % 3 ? '0.0' : '120.0', due_value: k % 3 ? '120.0' : '0.0', created_at: iso(T0 + k * HOUR), updated_at: iso(at ?? T0 + k * HOUR) });
  for (let k = 0; k < 230; k += 1) add(k);
  const bills = [{ url: `${U}/bills/9`, contact: `${U}/contacts/1`, reference: 'B-1', dated_on: '2026-12-02', due_on: '2027-01-01', status: 'Open', currency: 'GBP', total_value: '48.0', paid_value: '0.0', due_value: '48.0', created_at: iso(T0), updated_at: iso(T0) }];
  const projects = [{ url: `${U}/projects/5`, contact: `${U}/contacts/1`, name: 'Brand refresh', status: 'Active', budget: '40.0', budget_units: 'Hours', currency: 'GBP', normal_billing_rate: '80.0', starts_on: '2026-11-01', ends_on: null, created_at: iso(T0), updated_at: iso(T0) }];
  const banks = [{ url: `${U}/bank_accounts/3`, name: 'Business current', type: 'StandardBankAccount', bank_name: 'Example Bank', currency: 'GBP', current_balance: '1520.55', opening_balance: '0.0', is_personal: false, is_primary: true, created_at: iso(T0), updated_at: iso(T0) }];
  const list = (key, rows, req) => {
    const since = req.query.get('updated_since');
    const out = since ? rows.filter((r) => Date.parse(r.updated_at) >= Date.parse(since)) : rows;
    const size = Math.min(Number(req.query.get('per_page') || 25), 100);
    const p = Number(req.query.get('page') || 1);
    const last = Math.max(1, Math.ceil(out.length / size));
    const keep = since ? `&updated_since=${encodeURIComponent(since)}` : '';
    const headers = p < last ? { link: `<${ORIGIN}${req.path}?page=${p + 1}&per_page=${size}${keep}>; rel="next", <${ORIGIN}${req.path}?page=${last}&per_page=${size}${keep}>; rel="last"` } : {};
    return { headers, json: { [key]: out.slice((p - 1) * size, p * size) } };
  };
  const handler = (req) => {
    if (req.path === '/v2/token_endpoint') {
      const b = req.body || {};
      if (req.method !== 'POST') return { status: 405, json: { error: 'method_not_allowed' } };
      const basic = req.headers.authorization === `Basic ${Buffer.from(`${CLIENT_ID}:${CLIENT_SECRET}`).toString('base64')}`;
      if (!basic && (b.client_id !== CLIENT_ID || b.client_secret !== CLIENT_SECRET)) return { status: 401, json: { error: 'invalid_client', error_description: 'Client authentication failed' } };
      if (b.grant_type !== 'refresh_token' || b.refresh_token !== REFRESH) return { status: 400, json: { error: 'invalid_grant', error_description: 'The refresh token is invalid or has been revoked' } };
      issued += 1;
      return { json: { access_token: `fa_access_${issued}`, token_type: 'bearer', expires_in: 3600, refresh_token: REFRESH, refresh_token_expires_in: 1728000 } };
    }
    if (!/^Bearer fa_access_\d+$/.test(req.headers.authorization || '')) return { status: 401, json: { errors: { error: { message: 'Access token not recognised' } } } };
    calls += 1;
    if (calls === 3) return { status: 429, headers: { 'retry-after': '1' }, json: { errors: { error: { message: 'Rate limit exceeded' } } } };
    if (req.path === '/v2/company') return { json: { company: { url: `${U}/company`, name: 'Moss Design Ltd', currency: 'GBP', type: 'UkLimitedCompany' } } };
    if (req.path === '/v2/contacts') return list('contacts', contacts, req);
    if (req.path === '/v2/invoices') return list('invoices', invoices, req);
    if (req.path === '/v2/bills') return list('bills', bills, req);
    if (req.path === '/v2/projects') return list('projects', projects, req);
    if (req.path === '/v2/bank_accounts') return list('bank_accounts', banks, req);
    return { status: 404, json: { errors: { error: { message: 'Resource not found' } } } };
  };
  const advance = () => { now += HOUR; invoices[0].status = 'Overdue'; invoices[0].updated_at = iso(now); add(230, now); };
  return { clientId: CLIENT_ID, clientSecret: CLIENT_SECRET, refresh: REFRESH, handler, advance };
};

module.exports = { createFreeAgentApi, ORIGIN };
