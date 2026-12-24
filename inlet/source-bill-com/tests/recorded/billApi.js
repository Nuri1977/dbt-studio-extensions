'use strict';
// Recorded BILL (Bill.com) API v3 for the tests, written by hand in the shape
// of BILL's own developer documentation (developer.bill.com); NOT captured
// from a real organization. Every name and amount in it is made up.
//
// https://gateway.prod.bill.com/connect/v3. POST /login with { username,
// password, organizationId, devKey } answers { sessionId, organizationId,
// userId }; every other call sends the sessionId and devKey headers. Lists
// take max (at most 100), page (the nextPage of the last answer), filters
// (updatedTime:gte:"<time>") and sort (updatedTime:asc), and answer
// { results: [...], nextPage, prevPage }. Errors are a list
// [{ code, message }]; one 429 on the way.

const ORIGIN = 'https://gateway.prod.bill.com';
const USER = 'ap@acme.example';
const PASSWORD = 'recorded-password';
const ORG = '00801ABCDEFGHIJ1234';
const DEV_KEY = '01RECORDEDDEVKEY0000';
const MINUTE = 60000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

const ts = (t) => `${new Date(t).toISOString().slice(0, 23)}+00:00`;
const day = (t) => new Date(t).toISOString().slice(0, 10);
const fail = (status, code, message) => ({ status, json: [{ timestamp: new Date().toISOString(), code, severity: 'ERROR', category: 'DOWNSTREAM', message }] });

const createBillApi = () => {
  let calls = 0;
  const sessions = new Set();
  const MIDNIGHT = Math.floor(Date.now() / DAY) * DAY;
  const at = (n, step, k) => MIDNIGHT - 2 * HOUR - (n - 1 - k) * step;
  const stamp = (t) => ({ archived: false, createdTime: ts(t - 10 * DAY), updatedTime: ts(t) });
  const make = {
    vendors: (k, t) => ({ id: `00901${String(k).padStart(10, '0')}`, name: `Vendor ${k}`, shortName: `V${k}`, email: `v${k}@acme.example`, phone: '', accountType: 'BUSINESS', balance: k % 6 * 25, address: { country: 'US' }, paymentInformation: { payByType: k % 2 ? 'ACH' : 'CHECK' }, ...stamp(t) }),
    customers: (k, t) => ({ id: `0cu01${String(k).padStart(10, '0')}`, name: `Customer ${k}`, email: `c${k}@acme.example`, phone: '', accountType: k % 5 ? 'BUSINESS' : 'PERSON', balance: k % 4 * 50, billingAddress: { country: 'US' }, ...stamp(t) }),
    bills: (k, t) => ({ id: `00n01${String(k).padStart(10, '0')}`, vendorId: `00901${String(k % 120).padStart(10, '0')}`, invoice: { invoiceNumber: `VB-${k}`, invoiceDate: day(t) }, dueDate: day(t + 30 * DAY), amount: 200 + k, dueAmount: k % 3 ? 0 : 200 + k, paymentStatus: k % 3 ? 'PAID' : 'UNPAID', approvalStatus: 'APPROVED', description: '', ...stamp(t) }),
    invoices: (k, t) => ({ id: `00e01${String(k).padStart(10, '0')}`, customer: { id: `0cu01${String(k % 80).padStart(10, '0')}` }, invoiceNumber: `INV-${k + 1}`, invoiceDate: day(t), dueDate: day(t + 15 * DAY), totalAmount: 300 + k, dueAmount: k % 4 ? 0 : 300 + k, status: k % 4 ? 'PAID_IN_FULL' : 'OPEN', ...stamp(t) }),
    payments: (k, t) => ({ id: `stp01${String(k).padStart(10, '0')}`, vendorId: `00901${String(k % 120).padStart(10, '0')}`, amount: 200 + k, status: k % 10 ? 'PAID' : 'SCHEDULED', disbursementType: 'ACH', processDate: day(t), billPayments: [{ billId: `00n01${String(k).padStart(10, '0')}`, amount: 200 + k }], createdTime: ts(t - DAY), updatedTime: ts(t) }),
  };
  // Vendors changed every 12 hours, customers every 8, bills every 2 hours
  // (the oldest 100 days ago), invoices every 3 hours, payments every 4.
  const plan = { vendors: [120, 12 * HOUR], customers: [80, 8 * HOUR], bills: [1200, 2 * HOUR], invoices: [500, 3 * HOUR], payments: [400, 4 * HOUR] };
  const data = Object.fromEntries(Object.entries(plan).map(([key, [n, step]]) => [key, Array.from({ length: n }, (_, k) => make[key](k, at(n, step, k)))]));
  data['classifications/chart-of-accounts'] = ['Checking', 'Accounts Payable', 'Accounts Receivable', 'Office Supplies', 'Sales'].map((name, k) => ({ id: `0ca01${String(k).padStart(10, '0')}`, name, accountNumber: String(1000 + k * 1000), accountType: ['BANK', 'ACCOUNTS_PAYABLE', 'ACCOUNTS_RECEIVABLE', 'EXPENSE', 'INCOME'][k], parentId: null, archived: false, createdTime: ts(MIDNIGHT - 400 * DAY), updatedTime: ts(MIDNIGHT - 400 * DAY) }));

  const list = (req, key) => {
    const max = Number(req.query.get('max') || 20);
    if (max > 100) return fail(400, 'BDC_1146', 'max must be at most 100');
    let rows = data[key];
    const f = req.query.get('filters');
    if (f) {
      const m = /^updatedTime:gte:"(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}\+0000)"$/.exec(f);
      if (!m) return fail(400, 'BDC_1140', 'Invalid filter in the recorded API');
      if (req.query.get('sort') !== 'updatedTime:asc') return fail(400, 'BDC_1141', 'expected sort=updatedTime:asc in the recorded API');
      const since = Date.parse(m[1].replace('+0000', 'Z'));
      rows = rows.filter((r) => Date.parse(r.updatedTime) >= since).sort((a, b) => Date.parse(a.updatedTime) - Date.parse(b.updatedTime));
    }
    const page = req.query.get('page');
    const start = page ? Number(Buffer.from(page, 'base64url').toString().split(':')[1]) : 0;
    const next = start + max < rows.length ? Buffer.from(`p:${start + max}`).toString('base64url') : null;
    return { json: { results: rows.slice(start, start + max), nextPage: next, prevPage: start ? 'prev' : null } };
  };

  const handler = (req) => {
    const p = req.path.replace(/^\/connect\/v3/, '');
    if (req.method === 'POST' && p === '/login') {
      const b = req.body || {};
      if (b.username !== USER || b.password !== PASSWORD || b.organizationId !== ORG || b.devKey !== DEV_KEY) return fail(400, 'BDC_1102', 'Incorrect user name or password');
      const id = `!recorded-session-${sessions.size + 1}`;
      sessions.add(id);
      return { json: { sessionId: id, organizationId: ORG, userId: '00601RECORDEDUSER01', trusted: false } };
    }
    calls += 1;
    if (!sessions.has(req.headers.sessionid) || req.headers.devkey !== DEV_KEY) return fail(401, 'BDC_1109', 'Session is invalid. Please log in.');
    if (calls === 5) return { status: 429, headers: { 'retry-after': '1' }, json: [{ code: 'BDC_1144', message: 'Max number of concurrent API requests reached' }] };
    if (p === '/login/session') return { json: { organizationId: ORG, userId: '00601RECORDEDUSER01' } };
    if (data[p.slice(1)]) return list(req, p.slice(1));
    return fail(404, 'BDC_1001', 'Not found');
  };

  return {
    config: { username: USER, password: PASSWORD, organization_id: ORG, dev_key: DEV_KEY },
    handler,
    // A bill paid and a vendor changed; a new invoice and payment.
    advance: () => {
      const now = Date.now();
      Object.assign(data.bills[1197], { paymentStatus: 'PAID', dueAmount: 0, updatedTime: ts(now - 30 * MINUTE) });
      data.vendors[3].updatedTime = ts(now - 25 * MINUTE);
      data.invoices.push(make.invoices(500, now - 20 * MINUTE));
      data.payments.push(make.payments(400, now - 10 * MINUTE));
    },
  };
};

module.exports = { createBillApi, ORIGIN };
