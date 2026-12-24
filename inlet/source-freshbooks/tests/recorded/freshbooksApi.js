'use strict';
// Recorded FreshBooks API for the tests, written by hand in the shape of
// FreshBooks' own API reference (www.freshbooks.com/api); the data is made
// up, NOT captured from a real account.
//
// Everything is at https://api.freshbooks.com:
// - POST /auth/oauth/token (a JSON body with grant_type=refresh_token,
//   refresh_token, client_id, client_secret and redirect_uri) answers
//   access_token, token_type, expires_in (12 hours), refresh_token, scope and
//   created_at. Refresh tokens are one-time-use, as FreshBooks documents:
//   each answer carries a new one and the one just used stops working.
// - GET /auth/api/v1/users/me: the signed-in user, under "response", with
//   business_memberships (each with its business: id, name, account_id).
// - Accounting lists at /accounting/account/<account ID>/...: clients
//   (users/clients), invoices, payments, expenses, items, taxes, estimates,
//   credit notes, other income and bills, as
//   { response: { result: { <list>: [...], page, pages, per_page, total } } },
//   paged with page and per_page (capped at 100 without a word; page 0 is
//   page 1), search[updated_min] (YYYY-MM-DD, on the day of `updated`) where
//   the reference lists it, and times without a zone in US/Eastern
//   ('2025-01-01 08:00:00'), as FreshBooks' SDK documents.
// - Projects (/projects/business/<business ID>/projects, updated_since in
//   UTC), time entries (/timetracking/business/<business ID>/time_entries,
//   team, started_from), team members
//   (/auth/api/v1/businesses/<business ID>/team_members, under "response"
//   with meta page, per_page and total) and services
//   (/comments/business/<business ID>/services), each with page and per_page
//   and a "meta" with the paging.
// Every request needs "Authorization: Bearer <token>"; a bad token answers
// 401. One 429 with Retry-After on the way.

const API = 'https://api.freshbooks.com';
const ACCOUNT = 'zDmNq';
const BUSINESS = 77128;
const CLIENT_ID = 'recorded-freshbooks-client';
const CLIENT_SECRET = 'recorded-freshbooks-secret';
const REDIRECT = 'https://localhost/oauth';
const REFRESH = 'recorded-freshbooks-refresh';
const PAT = 'recorded-freshbooks-token';
const HOUR = 3600 * 1000;
const DAY = 24 * HOUR;
const T0 = Date.parse('2025-01-01T00:00:00Z');

// A moment as FreshBooks' accounting resources write it: New York's clock,
// no zone ('2025-01-01 08:00:00').
const nyFormat = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
const eastern = (t) => {
  const p = Object.fromEntries(nyFormat.formatToParts(new Date(t)).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}:${p.second}`;
};
// Projects and the other newer services: UTC, no zone ('2025-01-01T13:00:00').
const naiveUtc = (t) => new Date(t).toISOString().slice(0, 19);
const second = (t) => Math.floor(t / 1000) * 1000;
const money = (n) => ({ amount: n.toFixed(2), code: 'USD' });

// The accounting lists: path, list name in the answer, how many, how many
// changed before 2025 (left out by the start date) and whether the
// reference lists search[updated_min] for it.
const LISTS = {
  'users/clients': { key: 'clients', count: 260, old: 30, updated: 'updated' },
  'invoices/invoices': { key: 'invoices', count: 940, old: 140, updated: 'updated' },
  'payments/payments': { key: 'payments', count: 610, old: 110, updated: 'updated' },
  'expenses/expenses': { key: 'expenses', count: 450, old: 50, updated: 'updated' },
  'items/items': { key: 'items', count: 130, old: 10, updated: 'updated' },
  'taxes/taxes': { key: 'taxes', count: 6, old: 0, updated: 'updated' },
  'estimates/estimates': { key: 'estimates', count: 210, old: 40 },
  'credit_notes/credit_notes': { key: 'credit_notes', count: 45, old: 5 },
  'other_incomes/other_incomes': { key: 'other_income', count: 75, old: 15 },
  'bills/bills': { key: 'bills', count: 160, old: 20 },
};
const OFFSET = { clients: 1, invoices: 2, payments: 3, expenses: 4, items: 5, taxes: 6, estimates: 7, credit_notes: 8, other_income: 9, bills: 10 };

const fail = (status, json, headers) => ({ status, headers, json });
const accountingError = (status, errno, message, field) => fail(status, { response: { errors: [{ errno, field, message, object: 'request', value: null }] } });

const createFreshbooksApi = () => {
  let data;
  let calls = 0;
  let accessN = 0;
  let refreshN = 0;
  let current = REFRESH; // the one refresh token that works now
  const access = new Set();

  // When a record of a kind was last changed, as a moment.
  const when = (key, k, old) => (k < old ? T0 - (old - k) * DAY : T0 + HOUR + (k - old) * 5 * HOUR + OFFSET[key] * 60 * 1000);

  const client = (k, t) => ({
    id: 300000 + k, userid: 300000 + k, accounting_systemid: ACCOUNT, fname: `First${k}`, lname: `Last${k}`, organization: `Client Co ${k}`,
    email: `client${k}@example.com`, username: `client${k}`, bus_phone: '', mob_phone: k % 3 ? '' : `555-01${String(k % 100).padStart(2, '0')}`, home_phone: null, fax: '',
    currency_code: k % 10 === 0 ? 'CAD' : 'USD', language: 'en', p_street: `${k} Main St`, p_street2: '', p_city: k % 2 ? 'Toronto' : 'Chicago', p_province: k % 2 ? 'Ontario' : 'Illinois',
    p_code: k % 2 ? 'M5V 2T6' : '60601', p_country: k % 2 ? 'Canada' : 'United States', s_street: '', s_street2: '', s_city: '', s_province: '', s_code: '', s_country: '',
    vat_name: null, vat_number: null, company_industry: null, company_size: null, note: k % 7 ? null : 'Pays late', level: 0, allow_late_fees: k % 4 === 0, allow_late_notifications: true,
    num_logins: k % 5, notified: false, pref_email: true, pref_gmail: false, statement_token: null, direct_link_token: null, subdomain: null,
    vis_state: k % 25 === 24 ? 2 : 0, signup_date: eastern(t - 30 * DAY), last_login: k % 5 ? eastern(t - DAY) : null, last_activity: eastern(t - DAY), updated: eastern(t),
  });
  const invoice = (k, t) => {
    const total = 100 + (k % 50) * 12.5;
    const paid = k % 4 === 0 ? total : k % 4 === 1 ? total / 2 : 0;
    return {
      id: 500000 + k, invoiceid: 500000 + k, accountid: ACCOUNT, accounting_systemid: ACCOUNT, invoice_number: String(k + 1).padStart(7, '0'), customerid: 300000 + (k % 260), ownerid: 1,
      estimateid: k % 9 === 0 ? 700000 + (k % 210) : 0, create_date: eastern(t).slice(0, 10), due_date: eastern(t + 30 * DAY).slice(0, 10), date_paid: k % 4 === 0 ? eastern(t).slice(0, 10) : null, due_offset_days: 30,
      status: k % 4 === 0 ? 4 : k % 4 === 1 ? 8 : 2, v3_status: k % 4 === 0 ? 'paid' : k % 4 === 1 ? 'partial' : 'sent', display_status: k % 4 === 0 ? 'paid' : 'sent', payment_status: k % 4 === 0 ? 'paid' : k % 4 === 1 ? 'partial' : 'unpaid',
      dispute_status: null, deposit_status: null, autobill_status: null, auto_bill: false, amount: money(total), paid: money(paid), outstanding: money(total - paid), discount_total: money(0),
      currency_code: 'USD', discount_value: '0', po_number: null, description: '', notes: '', terms: 'Net 30', language: 'en', template: 'clean-grouped',
      organization: `Client Co ${k % 260}`, fname: `First${k % 260}`, lname: `Last${k % 260}`, current_organization: `Client Co ${k % 260}`, country: 'United States', parent: 0, vis_state: 0,
      lines: [{ lineid: 1, name: 'Design', description: '', qty: '2', unit_cost: money(total / 2), amount: money(total), taxName1: null, taxAmount1: null, type: 0 }],
      created_at: eastern(t - HOUR), updated: eastern(t),
    };
  };
  const payment = (k, t) => ({
    id: 600000 + k, logid: 600000 + k, accounting_systemid: ACCOUNT, invoiceid: 500000 + (k % 940), clientid: 300000 + (k % 260), creditid: null, orderid: null, overpaymentid: null, bulk_paymentid: null,
    date: eastern(t).slice(0, 10), type: k % 3 ? 'Check' : 'Credit Card', amount: money(50 + (k % 20) * 5), from_credit: false, gateway: k % 3 ? null : 'stripe', note: '', send_client_notification: false, transactionid: null,
    vis_state: 0, updated: eastern(t),
  });
  const expense = (k, t) => ({
    id: 800000 + k, expenseid: 800000 + k, accounting_systemid: ACCOUNT, categoryid: 4000 + (k % 12), clientid: k % 3 ? 300000 + (k % 260) : 0, projectid: k % 4 ? 0 : 900000 + (k % 120), staffid: 1,
    invoiceid: null, accountid: null, account_name: null, date: eastern(t).slice(0, 10), vendor: `Vendor ${k % 30}`, notes: '', amount: money(10 + (k % 40) * 2.25), status: 0, has_receipt: k % 2 === 0,
    markup_percent: '0', taxName1: k % 2 ? 'HST' : null, taxPercent1: k % 2 ? '13' : null, taxAmount1: k % 2 ? money(1.3) : null, taxName2: null, taxPercent2: null, taxAmount2: null,
    bank_name: null, transactionid: null, isduplicate: false, profileid: null, vis_state: 0, updated: eastern(t),
  });
  const item = (k, t) => ({
    id: 100000 + k, itemid: 100000 + k, accounting_systemid: ACCOUNT, name: `Item ${k}`, description: `Item ${k} description`, sku: `SKU-${k}`, qty: String(k % 5 + 1), inventory: k % 3 ? null : String(k * 2),
    unit_cost: money(5 + k), tax1: k % 2 ? 1 : 0, tax2: 0, vis_state: 0, updated: eastern(t),
  });
  const tax = (k, t) => ({ id: 1 + k, taxid: 1 + k, accounting_systemid: ACCOUNT, name: ['HST', 'GST', 'PST', 'VAT', 'Sales tax', 'City tax'][k], number: k % 2 ? `RT${k}` : null, amount: ['13', '5', '7', '20', '8.25', '1.5'][k], compound: k === 2, updated: eastern(t) });
  const estimate = (k, t) => ({
    id: 700000 + k, estimateid: 700000 + k, accountid: ACCOUNT, accounting_systemid: ACCOUNT, estimate_number: String(k + 1).padStart(7, '0'), customerid: 300000 + (k % 260), ownerid: 1, sentid: 1,
    create_date: eastern(t).slice(0, 10), status: (k % 6) + 1, ui_status: ['draft', 'sent', 'viewed', 'replied', 'accepted', 'invoiced'][k % 6], display_status: ['draft', 'sent', 'viewed', 'replied', 'accepted', 'invoiced'][k % 6],
    invoiced: k % 6 === 5, reply_status: null, amount: money(200 + k), discount_total: money(0), discount_value: '0', currency_code: 'USD', po_number: null, description: '', notes: '', terms: '',
    organization: `Client Co ${k % 260}`, fname: `First${k % 260}`, lname: `Last${k % 260}`, vis_state: 0, ext_archive: 0, lines: [], created_at: eastern(t - HOUR), updated: eastern(t),
  });
  const credit = (k, t) => ({
    id: 400000 + k, creditid: 400000 + k, accounting_systemid: ACCOUNT, credit_number: `CR-${String(k + 1).padStart(4, '0')}`, clientid: String(300000 + (k % 260)), create_date: eastern(t).slice(0, 10),
    credit_type: k % 2 ? 'goodwill' : 'prepayment', status: 'created', display_status: 'sent', payment_status: k % 3 ? 'unapplied' : 'applied', dispute_status: null, amount: money(25 + k), paid: money(k % 3 ? 0 : 25 + k),
    description: '', notes: '', terms: null, organization: `Client Co ${k % 260}`, fname: `First${k % 260}`, lname: `Last${k % 260}`, vis_state: 0, ext_archive: 0, sentid: 1, language: 'en', template: 'clean-grouped',
  });
  const income = (k, t) => ({
    incomeid: 1234 + k, sourceid: k % 3 ? null : `shop-${k}`, userid: 1, category_name: ['advertising', 'in_person_sales', 'online_sales', 'rentals', 'other'][k % 5], date: eastern(t).slice(0, 10), amount: money(40 + k),
    payment_type: k % 2 ? 'Cash' : 'Check', source: k % 3 ? 'Market stall' : 'Shopify', note: `Income ${k}`, taxes: k % 2 ? [{ name: 'HST', amount: '13' }] : [], vis_state: 0, created_at: eastern(t - HOUR), updated_at: eastern(t),
  });
  const bill = (k, t) => ({
    id: 200000 + k, bill_number: `B-${k + 1}`, vendorid: 2000 + (k % 25), issue_date: eastern(t).slice(0, 10), due_date: eastern(t + 15 * DAY).slice(0, 10), due_offset_days: 15,
    status: ['unpaid', 'overdue', 'partial', 'paid'][k % 4], currency_code: 'USD', language: 'en', amount: money(100 + k), tax_amount: money(13), total_amount: money(113 + k),
    paid: money(k % 4 === 3 ? 113 + k : 0), outstanding: money(k % 4 === 3 ? 0 : 113 + k), overall_category: 'Office Supplies', overall_description: `Bill ${k}`, attachment: null,
    lines: [{ id: 1, description: `Bill ${k}`, quantity: '1', unit_cost: money(100 + k), amount: money(100 + k) }], bill_payments: [], vis_state: 0, created_at: eastern(t - HOUR), updated_at: eastern(t),
  });
  const MAKERS = { clients: client, invoices: invoice, payments: payment, expenses: expense, items: item, taxes: tax, estimates: estimate, credit_notes: credit, other_income: income, bills: bill };

  const project = (k, t) => ({
    id: 900000 + k, title: `Project ${k}`, description: k % 2 ? `About project ${k}` : '', due_date: k % 3 ? null : naiveUtc(t + 60 * DAY).slice(0, 10), client_id: k % 5 ? 300000 + (k % 260) : null,
    internal: k % 5 === 0, budget: k % 4 ? 0 : 100, fixed_price: k % 4 ? null : '5000.00', rate: k % 4 ? '120.00' : null, billing_method: k % 4 ? 'project_rate' : 'fixed_price', project_type: k % 4 ? 'hourly_rate' : 'fixed_price',
    project_manager_id: 1, active: k % 10 !== 9, complete: k % 10 === 9, sample: false, logged_duration: k * 3600, services: [{ business_id: BUSINESS, name: 'Design', id: 50 }],
    group: { id: 6000 + k, members: [], pending_invitations: [] }, created_at: naiveUtc(t - 10 * DAY), updated_at: naiveUtc(t),
  });
  const timeEntry = (k, t) => ({
    id: 1100000 + k, identity_id: 1 + (k % 4), client_id: 300000 + (k % 260), project_id: 900000 + (k % 120), service_id: 50 + (k % 3), task_id: null, retainer_id: null, pending_client: null, pending_project: null, pending_task: null,
    is_logged: true, started_at: `${naiveUtc(t)}Z`, created_at: `${naiveUtc(t + HOUR)}Z`, duration: 1800 + (k % 8) * 900, note: `Work ${k}`, active: true, billable: k % 3 !== 0, billed: k % 5 === 0, internal: false,
    timer: k % 200 === 1 ? { id: 77000 + k, is_running: false } : null,
  });
  const member = (k) => ({
    uuid: `9a1c0000-0000-4000-8000-${String(k).padStart(12, '0')}`, first_name: `Member${k}`, middle_name: null, last_name: `Team${k}`, email: `member${k}@example.com`, job_title: k ? 'Designer' : 'Owner',
    street_1: null, street_2: null, city: 'Toronto', province: 'Ontario', country: 'Canada', postal_code: null, phone_number: null, business_id: BUSINESS,
    business_role_name: k === 0 ? 'owner' : k < 3 ? 'manager' : 'employee', active: k % 6 !== 5, identity_id: 1 + k,
    invitation_date_accepted: naiveUtc(T0 - (60 - k) * DAY), created_at: naiveUtc(T0 - (61 - k) * DAY), updated_at: naiveUtc(T0 - (30 - k) * DAY),
  });
  const service = (k) => ({ business_id: BUSINESS, id: 50 + k, name: `Service ${k}`, billable: k % 4 !== 3, project_default: k < 2, vis_state: k === 17 ? 1 : 0 });

  const build = () => {
    const lists = {};
    for (const { key, count, old } of Object.values(LISTS)) lists[key] = Array.from({ length: count }, (_, k) => MAKERS[key](k, when(key, k, old)));
    data = {
      lists,
      projects: Array.from({ length: 120 }, (_, k) => project(k, k < 20 ? T0 - (20 - k) * DAY : T0 + 2 * HOUR + (k - 20) * 30 * HOUR)),
      timeEntries: Array.from({ length: 1400 }, (_, k) => timeEntry(k, k < 200 ? T0 - (200 - k) * DAY : T0 + 2 * HOUR + (k - 200) * 3 * HOUR)),
      members: Array.from({ length: 12 }, (_, k) => member(k)),
      services: Array.from({ length: 18 }, (_, k) => service(k)),
    };
  };
  build();

  // A page as FreshBooks pages: page (0 or none is 1) and per_page (capped
  // at 100); a page after the last is an empty list.
  const pageOf = (req, rows, defaultSize) => {
    const raw = req.query.get('page');
    if (raw !== null && !/^\d+$/.test(raw)) return { error: true };
    const page = Math.max(1, Number(raw || 1));
    const perPage = Math.min(100, Math.max(1, Number(req.query.get('per_page') || defaultSize)));
    return { page, per_page: perPage, pages: Math.ceil(rows.length / perPage), total: rows.length, rows: rows.slice((page - 1) * perPage, page * perPage) };
  };

  const token = (req) => {
    const b = req.body || {};
    if (b.client_id !== CLIENT_ID || b.client_secret !== CLIENT_SECRET) return fail(401, { error: 'invalid_client', error_description: 'Client authentication failed due to unknown client, no client authentication included, or unsupported authentication method.' });
    if (b.redirect_uri !== REDIRECT) return fail(400, { error: 'invalid_grant', error_description: 'The redirect uri included is not valid.' });
    if (b.grant_type !== 'refresh_token' || b.refresh_token !== current) return fail(400, { error: 'invalid_grant', error_description: 'The provided authorization grant is invalid, expired, revoked, does not match the redirection URI used in the authorization request, or was issued to another client.' });
    accessN += 1;
    refreshN += 1;
    current = `${REFRESH}-${refreshN}`;
    const accessToken = `recorded-freshbooks-access-${accessN}`;
    access.add(accessToken);
    return { json: { access_token: accessToken, token_type: 'Bearer', expires_in: 43200, refresh_token: current, scope: 'user:profile:read user:clients:read user:invoices:read', created_at: Math.floor(Date.now() / 1000), direct_buy_tokens: {} } };
  };

  const me = () => ({
    json: {
      response: {
        id: 1, first_name: 'Bruce', last_name: 'Wayne', email: 'bruce@example.com', confirmed_at: '2024-01-02T03:04:05Z', created_at: '2024-01-02T03:04:05Z', setup_complete: true,
        business_memberships: [
          { id: 168372, role: 'owner', business: { id: BUSINESS, name: 'BillSpring', account_id: ACCOUNT, address: null, phone_number: null, business_clients: [] } },
          { id: 311395, role: 'manager', business: { id: 311394, name: 'another_bruce', account_id: 'e6Wmk', address: null, phone_number: null, business_clients: [] } },
        ],
        roles: [{ id: 1, role: 'admin', systemid: 1, userid: 1, accountid: ACCOUNT }],
      },
    },
  });

  const handler = (req) => {
    if (req.method === 'POST' && req.path === '/auth/oauth/token') return token(req);
    const bearer = (req.headers.authorization || '').replace(/^Bearer /, '');
    if (!access.has(bearer) && bearer !== PAT) return fail(401, { error: 'invalid_token', error_description: 'The access token is invalid', state: 'unauthorized' });
    if (req.method !== 'GET') return fail(405, { message: 'Method not allowed' });
    if (req.path === '/auth/api/v1/users/me') return me();
    calls += 1;
    if (calls === 5) return fail(429, { message: 'Too many requests' }, { 'retry-after': '1' });

    let m = /^\/accounting\/account\/([^/]+)\/([a-z_]+\/[a-z_]+)\/?$/.exec(req.path);
    if (m) {
      if (m[1] !== ACCOUNT) return accountingError(404, 1012, 'The requested account was not found.', 'accountid');
      const list = LISTS[m[2]];
      if (!list) return accountingError(404, 1012, 'The requested resource was not found.');
      let rows = data.lists[list.key];
      const min = req.query.get('search[updated_min]');
      if (min !== null) {
        if (!list.updated) return accountingError(400, 1006, 'Unknown search parameter updated_min.', 'updated_min');
        if (!/^\d{4}-\d{2}-\d{2}$/.test(min)) return accountingError(400, 1003, 'updated_min must be a date in YYYY-MM-DD format.', 'updated_min');
        rows = rows.filter((r) => r[list.updated].slice(0, 10) >= min);
      }
      const p = pageOf(req, rows, 15);
      if (p.error) return accountingError(400, 1003, 'page must be a number.', 'page');
      return { json: { response: { result: { [list.key]: p.rows, page: p.page, pages: p.pages, per_page: p.per_page, total: p.total } } } };
    }
    m = /^\/(projects|timetracking|comments)\/business\/(\d+)\/([a-z_]+)$/.exec(req.path) || /^\/auth\/api\/v1\/(businesses)\/(\d+)\/(team_members)$/.exec(req.path);
    if (m) {
      if (Number(m[2]) !== BUSINESS) return fail(404, { message: 'Business not found', errno: 404 });
      const kind = `${m[1]}/${m[3]}`;
      if (kind === 'projects/projects') {
        const since = req.query.get('updated_since');
        const rows = since ? data.projects.filter((r) => Date.parse(`${r.updated_at}Z`) >= Date.parse(`${since}Z`)) : data.projects;
        const p = pageOf(req, rows, 15);
        return { json: { projects: p.rows, meta: { page: p.page, pages: p.pages, per_page: p.per_page, total: p.total } } };
      }
      if (kind === 'timetracking/time_entries') {
        const from = req.query.get('started_from');
        const team = req.query.get('team') === 'true';
        const rows = data.timeEntries.filter((r) => (team || r.identity_id === 1) && (!from || Date.parse(r.started_at) >= Date.parse(from)));
        const p = pageOf(req, rows, 15);
        return { json: { time_entries: p.rows, meta: { page: p.page, pages: p.pages, per_page: p.per_page, total: p.total, total_logged: rows.reduce((s, r) => s + r.duration, 0), total_unbilled: 0 } } };
      }
      if (kind === 'businesses/team_members') {
        const p = pageOf(req, data.members, 5);
        return { json: { response: p.rows, meta: { page: p.page, per_page: p.per_page, total: p.total } } };
      }
      if (kind === 'comments/services') {
        const p = pageOf(req, data.services, 50);
        return { json: { services: p.rows, meta: { total: p.total, per_page: p.per_page, page: p.page, pages: p.pages } } };
      }
    }
    return fail(404, { message: 'Not found' });
  };

  return {
    account: ACCOUNT,
    business: BUSINESS,
    clientId: CLIENT_ID,
    clientSecret: CLIENT_SECRET,
    redirectUri: REDIRECT,
    refreshToken: REFRESH,
    pat: PAT,
    handler,
    data: () => data,
    currentRefreshToken: () => current,
    // New and changed data: 2 new clients and 1 changed, 3 new invoices and 2
    // changed (one paid), 2 new payments, 1 changed expense, 1 new estimate,
    // credit note and bill, 1 new and 1 changed project, 3 new time entries
    // and 1 new team member.
    advance: () => {
      const now = second(Date.now());
      const L = data.lists;
      const add = (key, at) => L[key].push(MAKERS[key](L[key].length, at));
      add('clients', now - 3 * HOUR);
      add('clients', now - 2 * HOUR);
      Object.assign(L.clients[100], { organization: 'Client Co 100 (renamed)', updated: eastern(now - HOUR) });
      add('invoices', now - 3 * HOUR);
      add('invoices', now - 2 * HOUR);
      add('invoices', now - HOUR);
      Object.assign(L.invoices[302], { status: 4, v3_status: 'paid', payment_status: 'paid', paid: L.invoices[302].amount, outstanding: money(0), updated: eastern(now - 40 * 60 * 1000) });
      Object.assign(L.invoices[303], { notes: 'Thanks!', updated: eastern(now - 30 * 60 * 1000) });
      add('payments', now - 50 * 60 * 1000);
      add('payments', now - 45 * 60 * 1000);
      Object.assign(L.expenses[200], { vendor: 'Vendor 200 (fixed)', updated: eastern(now - 20 * 60 * 1000) });
      add('estimates', now - HOUR);
      add('credit_notes', now - HOUR);
      add('bills', now - HOUR);
      data.projects.push(project(120, now - 2 * HOUR));
      Object.assign(data.projects[50], { complete: true, active: false, updated_at: naiveUtc(now - 10 * 60 * 1000) });
      for (let i = 0; i < 3; i += 1) data.timeEntries.push(timeEntry(1400 + i, now - (3 - i) * HOUR));
      data.members.push(member(12));
    },
  };
};

module.exports = { createFreshbooksApi, API, ACCOUNT, BUSINESS, T0, eastern, LISTS };
