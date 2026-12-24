'use strict';
// Recorded Wave GraphQL API (public) for the tests, written by hand in the
// shape of Wave's own API reference (developer.waveapps.com); NOT captured
// from a real account. Every name and amount in it is made up.
//
// POST https://gql.waveapps.com/graphql/public with "Authorization: Bearer
// <token>" and { query, variables }. Lists are connections with
// pageInfo { currentPage, totalPages, totalCount } and edges { node }; page
// counts from 1 and pageSize goes to 100 here. Invoices take modifiedAtAfter
// and sort: [MODIFIED_AT_ASC]. Failures are HTTP 200 with
// { errors: [{ message, extensions: { code } }] }; one 429 on the way. This
// server only looks at which connection a query asks for and its variables,
// not at the fields; it answers every field the connector asks for.

const ORIGIN = 'https://gql.waveapps.com';
const TOKEN = 'wave-recorded-full-access-token';
const MINUTE = 60000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

const iso = (t) => `${new Date(t).toISOString().slice(0, 19)}.000Z`;
const day = (t) => new Date(t).toISOString().slice(0, 10);
const gqlError = (message, code) => ({ json: { errors: [{ message, extensions: { code } }], data: null } });

const createWaveApi = () => {
  let calls = 0;
  const MIDNIGHT = Math.floor(Date.now() / DAY) * DAY;
  const at = (n, step, k) => MIDNIGHT - 2 * HOUR - (n - 1 - k) * step;
  const businesses = [
    { id: 'QnVzaW5lc3M6MQ==', name: 'Acme Design', isPersonal: false, isClassicAccounting: false, isArchived: false, timezone: 'America/Toronto', currency: { code: 'CAD' }, organizationalType: 'SOLE_PROPRIETORSHIP', createdAt: '2023-01-01T10:00:00.000Z', modifiedAt: '2025-01-01T10:00:00.000Z' },
    { id: 'QnVzaW5lc3M6Mg==', name: 'Acme Side Project', isPersonal: false, isClassicAccounting: false, isArchived: false, timezone: 'America/Toronto', currency: { code: 'USD' }, organizationalType: 'LLC', createdAt: '2024-01-01T10:00:00.000Z', modifiedAt: '2025-01-01T10:00:00.000Z' },
  ];
  const money = (v) => ({ value: v.toFixed(2) });
  const invoice = (b, k, t) => ({ id: `SW52b2ljZTo${b}-${k}`, invoiceNumber: String(k + 1), status: ['PAID', 'SENT', 'OVERDUE', 'DRAFT', 'PARTIAL'][k % 5], title: 'Invoice', poNumber: null, invoiceDate: day(t), dueDate: day(t + 30 * DAY), customer: { id: `Q3VzdG9tZXI6${b}-${k % 50}`, name: `Customer ${k % 50}` }, currency: { code: b ? 'USD' : 'CAD' }, exchangeRate: 1, total: money(100 + k), amountDue: money(k % 5 === 0 ? 0 : 100 + k), amountPaid: money(k % 5 === 0 ? 100 + k : 0), taxTotal: money(13), lastSentAt: null, lastViewedAt: null, createdAt: iso(t - DAY), modifiedAt: iso(t) });
  const per = (b, n) => Array.from({ length: n }, (_, k) => k);
  const data = businesses.map((biz, b) => ({
    customers: per(b, b ? 50 : 250).map((k) => ({ id: `Q3VzdG9tZXI6${b}-${k}`, name: `Customer ${k}`, firstName: null, lastName: null, email: `c${k}@acme.example`, displayId: null, currency: biz.currency, isArchived: k % 40 === 39, outstandingAmount: money(k % 7), overdueAmount: money(0), createdAt: '2024-03-01T10:00:00.000Z', modifiedAt: '2025-03-01T10:00:00.000Z' })),
    // Acme Design: 400 invoices changed every 4 hours; the side project: 60
    // every 2 days (the oldest 120 days ago).
    invoices: b ? per(b, 60).map((k) => invoice(b, k, at(60, 2 * DAY, k))) : per(b, 400).map((k) => invoice(b, k, at(400, 4 * HOUR, k))),
    products: per(b, b ? 5 : 40).map((k) => ({ id: `UHJvZHVjdDo${b}-${k}`, name: `Service ${k}`, description: '', unitPrice: (50 + k).toFixed(2), isSold: true, isBought: k % 4 === 0, isArchived: false, incomeAccount: { id: `QWNjb3VudDo${b}-1` }, expenseAccount: k % 4 ? null : { id: `QWNjb3VudDo${b}-3` }, createdAt: '2024-03-01T10:00:00.000Z', modifiedAt: '2025-03-01T10:00:00.000Z' })),
    accounts: per(b, 20).map((k) => ({ id: `QWNjb3VudDo${b}-${k}`, name: `Account ${k}`, description: '', displayId: String(1000 + k), type: { value: ['ASSET', 'LIABILITY', 'INCOME', 'EXPENSE', 'EQUITY'][k % 5], name: 'Type' }, subtype: { value: 'CASH_AND_BANK', name: 'Cash and Bank' }, normalBalanceType: k % 5 === 0 || k % 5 === 3 ? 'DEBIT' : 'CREDIT', isArchived: false, currency: biz.currency, sequence: k })),
    vendors: per(b, b ? 2 : 10).map((k) => ({ id: `VmVuZG9yOj${b}-${k}`, name: `Vendor ${k}`, firstName: null, lastName: null, email: null, displayId: null, currency: biz.currency, isArchived: false, createdAt: '2024-03-01T10:00:00.000Z', modifiedAt: '2025-03-01T10:00:00.000Z' })),
  }));

  const connection = (rows, v) => {
    if (typeof v.page !== 'number' || typeof v.pageSize !== 'number') return null;
    const size = Math.min(v.pageSize, 100);
    const totalPages = Math.max(1, Math.ceil(rows.length / size));
    return { pageInfo: { currentPage: v.page, totalPages, totalCount: rows.length }, edges: rows.slice((v.page - 1) * size, v.page * size).map((node) => ({ node })) };
  };

  const handler = (req) => {
    calls += 1;
    if (req.method !== 'POST' || req.path !== '/graphql/public') return { status: 404, text: 'Not Found' };
    if (req.headers.authorization !== `Bearer ${TOKEN}`) return gqlError('You must be authenticated to perform this action.', 'UNAUTHENTICATED');
    if (calls === 5) return { status: 429, headers: { 'retry-after': '1' }, json: { errors: [{ message: 'Too many requests', extensions: { code: 'RATE_LIMITED' } }] } };
    const { query = '', variables = {} } = req.body || {};
    if (/^\s*query\s*\{\s*businesses\(page: 1, pageSize: 1\)/.test(query)) return { json: { data: { businesses: connection(businesses, { page: 1, pageSize: 1 }) } } };
    if (/businesses\(page: \$page, pageSize: \$pageSize\)/.test(query)) {
      const c = connection(businesses, variables);
      return c ? { json: { data: { businesses: c } } } : gqlError('Variable "$page" of required type "Int!" was not provided.', 'GRAPHQL_VALIDATION_FAILED');
    }
    const m = /business\(id: \$businessId\) \{ (\w+)\(/.exec(query);
    if (!m) return gqlError('Cannot query this field in the recorded API', 'GRAPHQL_VALIDATION_FAILED');
    const b = businesses.findIndex((x) => x.id === variables.businessId);
    if (b < 0) return gqlError('Business not found.', 'NOT_FOUND');
    let rows = data[b][m[1]];
    if (!rows) return gqlError(`Cannot query field "${m[1]}" on type "Business".`, 'GRAPHQL_VALIDATION_FAILED');
    if (m[1] === 'invoices') {
      if (!/modifiedAtAfter: \$since, sort: \[MODIFIED_AT_ASC\]/.test(query)) return gqlError('expected modifiedAtAfter and sort: [MODIFIED_AT_ASC] in the recorded API', 'GRAPHQL_VALIDATION_FAILED');
      if (variables.since) rows = rows.filter((r) => Date.parse(r.modifiedAt) > Date.parse(variables.since)).sort((x, y) => x.modifiedAt.localeCompare(y.modifiedAt));
    }
    const c = connection(rows, variables);
    return c ? { json: { data: { business: { id: variables.businessId, [m[1]]: c } } } } : gqlError('Variable "$page" of required type "Int!" was not provided.', 'GRAPHQL_VALIDATION_FAILED');
  };

  return {
    token: TOKEN,
    businesses,
    handler,
    // Two Acme Design invoices paid, a new one in each business.
    advance: () => {
      const now = Date.now();
      Object.assign(data[0].invoices[10], { status: 'PAID', amountDue: money(0), modifiedAt: iso(now - 30 * MINUTE) });
      data[0].invoices[11].modifiedAt = iso(now - 25 * MINUTE);
      data[0].invoices.push(invoice(0, 400, now - 20 * MINUTE));
      data[1].invoices.push(invoice(1, 60, now - 10 * MINUTE));
    },
  };
};

module.exports = { createWaveApi, ORIGIN };
