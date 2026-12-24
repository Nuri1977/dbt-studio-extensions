'use strict';
// Recorded Zoho Books API (v3) for the tests, written by hand in the shape of
// Zoho's own API reference (zoho.com/books/api/v3); NOT captured from a real
// organization. Every name and amount in it is made up.
//
// A Self Client's refresh token is exchanged at accounts.zoho.com (a refused
// client or refresh token is answered with HTTP 200 and {"error": ...}); the
// access token goes in a "Zoho-oauthtoken" header to
// https://www.zohoapis.com/books/v3. Every call takes organization_id. Lists
// take page and per_page (at most 200), sort_column and sort_order, and
// last_modified_time ("yyyy-mm-ddThh:mm:ss+zzzz"), and answer
// { code: 0, message, <name>: [...], page_context: { page, per_page,
// has_more_page } }. Errors are { code, message }; one 429 on the way.

const CLIENT_ID = '1000.RECORDEDZOHOBOOKSCLIENT';
const CLIENT_SECRET = 'recorded-zoho-books-secret';
const REFRESH_TOKEN = 'recorded-zoho-books-refresh-token';
const ORG = '60001234567';
const MINUTE = 60000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

// Times the way Zoho writes them, in the organization's zone (+0100 here).
const zoned = (t) => `${new Date(t + HOUR).toISOString().slice(0, 19)}+0100`;
const parse = (s) => Date.parse(s.replace(/([+-]\d\d)(\d\d)$/, '$1:$2'));
const day = (t) => new Date(t).toISOString().slice(0, 10);
const fail = (status, code, message) => ({ status, json: { code, message } });

const createZohoBooksApi = () => {
  let calls = 0;
  const issued = new Set();
  const MIDNIGHT = Math.floor(Date.now() / DAY) * DAY;
  const at = (n, step, k) => MIDNIGHT - 2 * HOUR - (n - 1 - k) * step;
  const stamp = (t) => ({ created_time: zoned(t - 30 * DAY), last_modified_time: zoned(t) });
  const make = {
    contacts: (k, t) => ({ contact_id: `46000000${1000 + k}`, contact_name: `Contact ${k}`, company_name: `Company ${k}`, contact_type: k % 4 ? 'customer' : 'vendor', customer_sub_type: 'business', status: 'active', email: `c${k}@acme.example`, phone: '', currency_code: 'USD', payment_terms: 30, outstanding_receivable_amount: k % 5, outstanding_payable_amount: 0, unused_credits_receivable_amount: 0, ...stamp(t) }),
    invoices: (k, t) => ({ invoice_id: `46000001${1000 + k}`, invoice_number: `INV-${String(k + 1).padStart(6, '0')}`, customer_id: `46000000${1000 + (k % 300)}`, customer_name: `Contact ${k % 300}`, status: ['paid', 'sent', 'overdue', 'draft'][k % 4], date: day(t), due_date: day(t + 30 * DAY), reference_number: '', currency_code: 'USD', exchange_rate: 1, total: 100 + k, balance: k % 4 === 0 ? 0 : 100 + k, salesperson_name: '', is_emailed: k % 4 !== 3, ...stamp(t) }),
    bills: (k, t) => ({ bill_id: `46000002${1000 + k}`, bill_number: `BILL-${k}`, vendor_id: `46000000${1000 + (k % 75) * 4}`, vendor_name: `Contact ${(k % 75) * 4}`, status: k % 3 ? 'paid' : 'open', date: day(t), due_date: day(t + 15 * DAY), reference_number: '', currency_code: 'USD', total: 50 + k, balance: k % 3 ? 0 : 50 + k, ...stamp(t) }),
    customerpayments: (k, t) => ({ payment_id: `46000003${1000 + k}`, payment_number: String(k + 1), customer_id: `46000000${1000 + (k % 300)}`, customer_name: `Contact ${k % 300}`, payment_mode: k % 2 ? 'banktransfer' : 'creditcard', date: day(t), amount: 100 + k, unused_amount: 0, bank_charges: 0, currency_code: 'USD', reference_number: '', account_name: 'Checking', ...stamp(t) }),
    expenses: (k, t) => ({ expense_id: `46000004${1000 + k}`, date: day(t), account_name: 'Travel', paid_through_account_name: 'Petty Cash', vendor_name: '', customer_name: '', description: `Expense ${k}`, currency_code: 'USD', total: 20 + k, status: k % 2 ? 'unbilled' : 'nonbillable', is_billable: k % 2 === 1, reference_number: '', ...stamp(t) }),
  };
  // Contacts changed every 4 hours, invoices every hour (the oldest 50 days
  // ago), bills every 6 hours, payments every 2 hours, expenses every 8 hours.
  const plan = { contacts: [300, 4 * HOUR], invoices: [1200, HOUR], bills: [150, 6 * HOUR], customerpayments: [500, 2 * HOUR], expenses: [100, 8 * HOUR] };
  const data = Object.fromEntries(Object.entries(plan).map(([key, [n, step]]) => [key, Array.from({ length: n }, (_, k) => make[key](k, at(n, step, k)))]));
  data.items = Array.from({ length: 30 }, (_, k) => ({ item_id: `46000005${1000 + k}`, name: `Item ${k}`, sku: `SKU-${k}`, status: k === 29 ? 'inactive' : 'active', description: '', rate: 10 + k, purchase_rate: 5 + k, unit: 'pcs', item_type: 'sales_and_purchases', product_type: k % 3 ? 'goods' : 'service', tax_id: '', account_id: '460000000000388', last_modified_time: zoned(MIDNIGHT - 40 * DAY) }));
  data.chartofaccounts = ['Checking', 'Sales', 'Travel', 'Accounts Receivable', 'Accounts Payable'].map((name, k) => ({ account_id: `46000000000${300 + k}`, account_name: name, account_code: String(1000 + k), account_type: ['bank', 'income', 'expense', 'accounts_receivable', 'accounts_payable'][k], description: '', is_active: true, is_user_created: k === 0, is_system_account: k > 2, parent_account_id: '', last_modified_time: zoned(MIDNIGHT - 400 * DAY) }));

  const token = (req) => {
    if (req.method !== 'POST' || req.path !== '/oauth/v2/token') return { status: 404, text: 'Not Found' };
    const b = req.body || {};
    if (b.grant_type !== 'refresh_token') return { json: { error: 'unsupported_grant_type' } };
    if (b.client_id !== CLIENT_ID || b.client_secret !== CLIENT_SECRET) return { json: { error: 'invalid_client' } };
    if (b.refresh_token !== REFRESH_TOKEN) return { json: { error: 'invalid_code' } };
    const access = `recorded-zoho-books-access-token-${issued.size + 1}`;
    issued.add(access);
    return { json: { access_token: access, scope: 'ZohoBooks.fullaccess.READ', api_domain: 'https://www.zohoapis.com', token_type: 'Bearer', expires_in: 3600 } };
  };

  const list = (req, key) => {
    const per = Number(req.query.get('per_page') || 200);
    if (per > 200) return fail(400, 2, 'per_page must be at most 200');
    const page = Number(req.query.get('page') || 1);
    let rows = data[key];
    const since = req.query.get('last_modified_time');
    if (since) {
      if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d[+-]\d{4}$/.test(since)) return fail(400, 2, 'Invalid value passed for last_modified_time');
      rows = rows.filter((r) => parse(r.last_modified_time) >= parse(since));
    }
    if (req.query.get('sort_column') === 'last_modified_time') rows = [...rows].sort((a, b) => parse(a.last_modified_time) - parse(b.last_modified_time));
    const slice = rows.slice((page - 1) * per, page * per);
    return { json: { code: 0, message: 'success', [key]: slice, page_context: { page, per_page: per, has_more_page: page * per < rows.length, sort_column: req.query.get('sort_column') || 'created_time', sort_order: req.query.get('sort_order') || 'D' } } };
  };

  const api = (req) => {
    calls += 1;
    const m = /^Zoho-oauthtoken (.+)$/.exec(req.headers.authorization || '');
    if (!m || !issued.has(m[1])) return fail(401, 57, 'You are not authorized to perform this operation');
    if (calls === 5) return { status: 429, headers: { 'retry-after': '1' }, json: { code: 44, message: 'You have made too many requests continuously. Please try again after some time.' } };
    if (req.query.get('organization_id') !== ORG && !req.path.startsWith(`/books/v3/organizations/${ORG}`)) return fail(400, 6041, 'This user is not associated with the organization');
    const p = req.path.replace(/^\/books\/v3\//, '');
    if (p === `organizations/${ORG}`) return { json: { code: 0, message: 'success', organization: { organization_id: ORG, name: 'Acme Books', currency_code: 'USD', time_zone: 'Europe/Paris' } } };
    if (data[p]) return list(req, p);
    return fail(404, 5, 'Invalid URL Passed');
  };

  return {
    clientId: CLIENT_ID,
    clientSecret: CLIENT_SECRET,
    refreshToken: REFRESH_TOKEN,
    org: ORG,
    token,
    api,
    // An invoice paid and a contact changed; a new bill, payment and expense.
    advance: () => {
      const now = Date.now() - 10 * MINUTE;
      Object.assign(data.invoices[1197], { status: 'paid', balance: 0, last_modified_time: zoned(now) });
      data.contacts[5].last_modified_time = zoned(now + 1000);
      data.bills.push(make.bills(150, now + 2000));
      data.customerpayments.push(make.customerpayments(500, now + 3000));
      data.expenses.push(make.expenses(100, now + 4000));
    },
  };
};

module.exports = { createZohoBooksApi };
