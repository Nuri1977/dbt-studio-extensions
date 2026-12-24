'use strict';
// Recorded Sage Intacct REST API (v1) for the tests, written by hand in the
// shape of Sage's own developer documentation (developer.sage.com/intacct);
// NOT captured from a real company. Every name and amount in it is made up.
//
// The client credentials token comes from POST /ia/api/v1/oauth2/token with a
// JSON body (grant_type, client_id, client_secret, username
// "user@company|entity"). The query service, POST
// /ia/api/v1/services/core/query, takes { object, fields, filters, orderBy,
// start (from 1), size } and answers { "ia::result": [...], "ia::meta":
// { totalCount, start, pageSize, next, previous } } with the asked fields,
// dotted ones as nested objects. Errors are { "ia::result": { "ia::error":
// { code, message } } }; one 429 on the way.

const ORIGIN = 'https://api.intacct.com';
const CLIENT_ID = 'recorded-intacct-client.app.sage.com';
const CLIENT_SECRET = 'recorded-intacct-secret';
const USERNAME = 'ws_inlet@acme-co';
const MINUTE = 60000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

const iso = (t) => `${new Date(t).toISOString().slice(0, 19)}Z`;
const day = (t) => new Date(t).toISOString().slice(0, 10);
const fail = (status, code, message) => ({ status, json: { 'ia::result': { 'ia::error': { code, message } }, 'ia::meta': { totalCount: 1, totalSuccess: 0, totalError: 1 } } });
const get = (o, p) => p.split('.').reduce((x, k) => (x == null ? undefined : x[k]), o);
const set = (o, p, v) => { const ks = p.split('.'); let x = o; ks.slice(0, -1).forEach((k) => { x[k] = x[k] || {}; x = x[k]; }); x[ks[ks.length - 1]] = v; };

const createIntacctApi = () => {
  let calls = 0;
  const issued = new Set();
  const MIDNIGHT = Math.floor(Date.now() / DAY) * DAY;
  const at = (n, step, k) => MIDNIGHT - 2 * HOUR - (n - 1 - k) * step;
  const audit = (t) => ({ audit: { createdDateTime: iso(t - 20 * DAY), modifiedDateTime: iso(t), createdBy: '1', modifiedBy: '1' } });
  const make = {
    'accounts-receivable/customer': (k, t) => ({ key: String(10 + k), id: `C-${String(k).padStart(4, '0')}`, name: `Customer ${k}`, status: k % 25 === 24 ? 'inactive' : 'active', customerType: { id: k % 2 ? 'Retail' : 'Wholesale' }, currency: 'USD', creditLimit: '5000', totalDue: String(k % 9 * 10), contacts: { default: { email1: `c${k}@acme.example` } }, ...audit(t) }),
    'accounts-payable/vendor': (k, t) => ({ key: String(20 + k), id: `V-${k}`, name: `Vendor ${k}`, status: 'active', vendorType: { id: 'Supplier' }, currency: 'USD', totalDue: '0', contacts: { default: { email1: `v${k}@acme.example` } }, ...audit(t) }),
    'general-ledger/account': (k, t) => ({ key: String(30 + k), id: String(1000 + k * 10), name: `Account ${k}`, accountType: k % 2 ? 'incomeStatement' : 'balanceSheet', normalBalance: k % 3 ? 'debit' : 'credit', closingType: 'nonClosingAccount', status: 'active', ...audit(t) }),
    'accounts-receivable/invoice': (k, t) => ({ key: String(1000 + k), id: String(1000 + k), invoiceNumber: `INV-${k + 1}`, state: ['posted', 'paid', 'partiallyPaid'][k % 3], customer: { id: `C-${String(k % 200).padStart(4, '0')}` }, invoiceDate: day(t), dueDate: day(t + 30 * DAY), currency: { txnCurrency: 'USD', baseCurrency: 'USD' }, totalTxnAmount: String(100 + k), totalTxnAmountDue: k % 3 === 1 ? '0' : String(100 + k), ...audit(t) }),
    'accounts-payable/bill': (k, t) => ({ key: String(5000 + k), id: String(5000 + k), billNumber: `B-${k}`, state: k % 2 ? 'paid' : 'posted', vendor: { id: `V-${k % 40}` }, createdDate: day(t), dueDate: day(t + 15 * DAY), currency: { txnCurrency: 'USD' }, totalTxnAmount: String(40 + k), totalTxnAmountDue: k % 2 ? '0' : String(40 + k), ...audit(t) }),
    'general-ledger/journal-entry': (k, t) => ({ key: String(9000 + k), id: String(9000 + k), txnNumber: String(k + 1), glJournal: { id: k % 4 ? 'GJ' : 'ADJ' }, postingDate: day(t), description: `Entry ${k}`, state: 'posted', ...audit(t) }),
  };
  // Customers changed every 6 hours, vendors every day, accounts long ago,
  // invoices every hour (the oldest 104 days ago), bills every 4 hours,
  // journal entries every 2 hours; the newest two hours before UTC midnight.
  const plan = { 'accounts-receivable/customer': [200, 6 * HOUR], 'accounts-payable/vendor': [40, DAY], 'general-ledger/account': [60, HOUR, MIDNIGHT - 500 * DAY], 'accounts-receivable/invoice': [2500, HOUR], 'accounts-payable/bill': [300, 4 * HOUR], 'general-ledger/journal-entry': [700, 2 * HOUR] };
  const data = Object.fromEntries(Object.entries(plan).map(([obj, [n, step, end]]) => [obj, Array.from({ length: n }, (_, k) => make[obj](k, end ? end - (n - 1 - k) * step : at(n, step, k)))]));

  const token = (req) => {
    const b = req.body || {};
    if (typeof b !== 'object' || !String(req.headers['content-type'] || '').includes('json')) return { status: 400, json: { error: 'invalid_request', error_description: 'expected a JSON body' } };
    if (b.grant_type !== 'client_credentials') return { status: 400, json: { error: 'unsupported_grant_type' } };
    if (b.client_id !== CLIENT_ID || b.client_secret !== CLIENT_SECRET) return { status: 401, json: { error: 'invalid_client', error_description: 'The client ID, client secret and/or 3rd party application are incorrect.' } };
    if (b.username !== USERNAME) return { status: 400, json: { error: 'invalid_grant', error_description: 'Invalid username' } };
    const access = `recorded-intacct-access-${issued.size + 1}`;
    issued.add(access);
    return { json: { token_type: 'Bearer', access_token: access, expires_in: 43200 } };
  };

  const query = (req) => {
    const b = req.body || {};
    const rows = data[b.object];
    if (!rows) return fail(400, 'invalidRequest', `Unknown object ${b.object}`);
    if (!Array.isArray(b.fields) || !b.fields.length) return fail(400, 'invalidRequest', 'fields is required');
    const size = Number(b.size || 100);
    if (size > 4000) return fail(400, 'invalidRequest', 'size must be at most 4000');
    if (typeof b.start !== 'number' && b.start !== undefined) return fail(400, 'invalidRequest', 'start must be a number');
    const start = Number(b.start || 1);
    let out = rows;
    for (const f of b.filters || []) {
      const since = f.$gte && f.$gte['audit.modifiedDateTime'];
      if (!since || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(since)) return fail(400, 'invalidRequest', 'unsupported filter in the recorded API');
      out = out.filter((r) => r.audit.modifiedDateTime >= since);
    }
    if (b.orderBy) {
      if (JSON.stringify(b.orderBy) !== JSON.stringify([{ 'audit.modifiedDateTime': 'asc' }])) return fail(400, 'invalidRequest', 'unsupported orderBy in the recorded API');
      out = [...out].sort((x, y) => x.audit.modifiedDateTime.localeCompare(y.audit.modifiedDateTime));
    }
    const page = out.slice(start - 1, start - 1 + size).map((r) => {
      const picked = {};
      for (const f of b.fields) { const v = get(r, f); if (v !== undefined) set(picked, f, v); }
      return picked;
    });
    const next = start - 1 + size < out.length ? start + size : null;
    return { json: { 'ia::result': page, 'ia::meta': { totalCount: out.length, start, pageSize: size, next, previous: start > 1 ? Math.max(1, start - size) : null } } };
  };

  const handler = (req) => {
    if (req.method === 'POST' && req.path === '/ia/api/v1/oauth2/token') return token(req);
    calls += 1;
    const m = /^Bearer (.+)$/.exec(req.headers.authorization || '');
    if (!m || !issued.has(m[1])) return fail(401, 'invalidToken', 'Invalid or expired access token');
    if (calls === 5) return { status: 429, headers: { 'retry-after': '1' }, json: { 'ia::result': { 'ia::error': { code: 'tooManyRequests', message: 'Too many requests' } } } };
    if (req.method === 'POST' && req.path === '/ia/api/v1/services/core/query') return query(req);
    return fail(404, 'notFound', req.path);
  };

  return {
    clientId: CLIENT_ID,
    clientSecret: CLIENT_SECRET,
    handler,
    // Two invoices paid and a customer changed; a new bill and journal entry.
    advance: () => {
      const now = Date.now();
      const touch = (r, k, more = {}) => Object.assign(r, more, { audit: { ...r.audit, modifiedDateTime: iso(now - k * MINUTE) } });
      touch(data['accounts-receivable/invoice'][2400], 30, { state: 'paid', totalTxnAmountDue: '0' });
      touch(data['accounts-receivable/invoice'][2401], 25, { state: 'paid', totalTxnAmountDue: '0' });
      touch(data['accounts-receivable/customer'][7], 20);
      data['accounts-payable/bill'].push(make['accounts-payable/bill'](300, now - 15 * MINUTE));
      data['general-ledger/journal-entry'].push(make['general-ledger/journal-entry'](700, now - 10 * MINUTE));
    },
  };
};

module.exports = { createIntacctApi, ORIGIN };
