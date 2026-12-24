'use strict';
// Recorded Avalara AvaTax REST API (v2) for the tests, written by hand in the
// shape of Avalara's own API reference (developer.avalara.com); NOT captured
// from a real account. Every name, code and amount in it is made up.
//
// https://rest.avatax.com/api/v2, HTTP Basic with the account ID as the user
// and the license key as the password. /utilities/ping answers 200 with
// authenticated: false for refused credentials. Lists take $top (at most
// 1000), $skip, $filter and $orderby and answer { "@recordsetCount", value,
// "@nextLink" } with a next link relative to the host. Errors are
// { error: { code, message } }; one 429 on the way.

const ORIGIN = 'https://rest.avatax.com';
const ACCOUNT = '2000123456';
const KEY = 'ABCDEF0123456789';
const MINUTE = 60000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

const iso = (t) => `${new Date(t).toISOString().slice(0, 19)}Z`;
const day = (t) => new Date(t).toISOString().slice(0, 10);
const fail = (status, code, message) => ({ status, json: { error: { code, message, target: 'HttpRequest' } } });

const createAvataxApi = () => {
  let calls = 0;
  const MIDNIGHT = Math.floor(Date.now() / DAY) * DAY;
  const at = (n, step, k) => MIDNIGHT - 2 * HOUR - (n - 1 - k) * step;
  const companies = [
    { id: 11, accountId: Number(ACCOUNT), parentCompanyId: null, companyCode: 'ACME', name: 'Acme Inc', isActive: true, isDefault: true, isTest: false, hasProfile: true, isReportingEntity: true, defaultCountry: 'US', baseCurrencyCode: 'USD', taxDependencyLevelId: 'Document', createdDate: '2024-01-01T10:00:00Z', modifiedDate: '2025-01-01T10:00:00Z' },
    { id: 12, accountId: Number(ACCOUNT), parentCompanyId: 11, companyCode: 'ACME EU', name: 'Acme Europe', isActive: true, isDefault: false, isTest: false, hasProfile: true, isReportingEntity: false, defaultCountry: 'DE', baseCurrencyCode: 'EUR', taxDependencyLevelId: 'Document', createdDate: '2024-02-01T10:00:00Z', modifiedDate: '2025-02-01T10:00:00Z' },
  ];
  const transaction = (c, k, t) => ({ id: c.id * 100000 + k, code: `${c.companyCode}-INV-${k}`, companyId: c.id, date: day(t), taxDate: day(t), status: k % 20 ? 'Committed' : 'Saved', type: k % 25 ? 'SalesInvoice' : 'ReturnInvoice', customerCode: `CUST-${k % 50}`, customerVendorCode: `CUST-${k % 50}`, purchaseOrderNo: null, referenceCode: null, currencyCode: c.baseCurrencyCode, totalAmount: 100 + (k % 10), totalExempt: 0, totalDiscount: 0, totalTax: 8.25, totalTaxable: 100 + (k % 10), totalTaxCalculated: 8.25, reconciled: k % 3 === 0, locked: false, region: 'CA', country: 'US', batchCode: '', createdDate: iso(t), modifiedDate: iso(t), lines: [] });
  // Acme: 1,500 transactions changed every hour (the oldest 62 days ago);
  // Acme Europe: 200 every 12 hours (the oldest 100 days ago).
  const transactions = {
    11: Array.from({ length: 1500 }, (_, k) => transaction(companies[0], k, at(1500, HOUR, k))),
    12: Array.from({ length: 200 }, (_, k) => transaction(companies[1], k, at(200, 12 * HOUR, k))),
  };
  const customers = (c) => Array.from({ length: 50 }, (_, k) => ({ id: c.id * 1000 + k, companyId: c.id, customerCode: `CUST-${k}`, alternateId: null, name: `Customer ${k}`, line1: `${k} Main St`, city: 'Irvine', region: 'CA', postalCode: '92614', country: 'US', emailAddress: `c${k}@acme.example`, isBill: true, isShip: k % 2 === 0, createdDate: '2024-06-01T10:00:00Z', modifiedDate: '2025-06-01T10:00:00Z' }));
  const items = (c) => Array.from({ length: 20 }, (_, k) => ({ id: c.id * 1000 + 500 + k, companyId: c.id, itemCode: `SKU-${k}`, taxCode: k % 2 ? 'P0000000' : 'PC040100', description: `Item ${k}`, itemGroup: null, category: null, createdDate: '2024-06-01T10:00:00Z', modifiedDate: '2025-06-01T10:00:00Z' }));
  const nexus = (c) => ['CA', 'NY', 'TX', 'WA', 'IL'].map((r, k) => ({ id: c.id * 1000 + 900 + k, companyId: c.id, country: 'US', region: r, jurisTypeId: 'STA', jurisCode: String(6 + k), jurisName: r, nexusTypeId: 'SalesOrSellersUseTax', hasLocalNexus: k === 0, effectiveDate: '2024-01-01', endDate: '9999-12-31', createdDate: '2024-01-01T10:00:00Z', modifiedDate: '2024-01-01T10:00:00Z' }));

  const list = (req, rows) => {
    const top = Number(req.query.get('$top') || 1000);
    if (top > 1000) return fail(400, 'ValueRangeError', '$top must be at most 1000');
    const skip = Number(req.query.get('$skip') || 0);
    const page = rows.slice(skip, skip + top);
    const next = new URLSearchParams(req.query);
    next.set('$skip', String(skip + top));
    return { json: { '@recordsetCount': rows.length, value: page, ...(skip + top < rows.length ? { '@nextLink': `${req.path}?${next}` } : {}) } };
  };

  const handler = (req) => {
    calls += 1;
    const auth = Buffer.from(String(req.headers.authorization || '').replace(/^Basic /, ''), 'base64').toString();
    const ok = auth === `${ACCOUNT}:${KEY}`;
    if (req.path === '/api/v2/utilities/ping') return { json: ok ? { version: '26.12.0', authenticated: true, authenticationType: 'AccountIdLicenseKey', authenticatedUserName: null, authenticatedUserId: null, authenticatedAccountId: Number(ACCOUNT), crmid: '0' } : { version: '26.12.0', authenticated: false, authenticationType: 'None' } };
    if (!ok) return fail(401, 'AuthenticationException', 'Authentication failed.');
    if (calls === 5) return { status: 429, headers: { 'retry-after': '1' }, json: { error: { code: 'TooManyRequests', message: 'Too many requests' } } };
    if (req.path === '/api/v2/companies') return list(req, companies);
    let m = /^\/api\/v2\/companies\/([^/]+)\/transactions$/.exec(req.path);
    if (m) {
      const c = companies.find((x) => x.companyCode === decodeURIComponent(m[1]));
      if (!c) return fail(404, 'EntityNotFoundError', 'Company not found');
      const f = /^modifiedDate ge '(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ)'$/.exec(req.query.get('$filter') || '');
      if (!f) return fail(400, 'FilterSyntax', 'expected $filter=modifiedDate ge \'...\' in the recorded API');
      if (req.query.get('$orderby') !== 'modifiedDate asc') return fail(400, 'InvalidOrderBy', 'expected $orderby=modifiedDate asc in the recorded API');
      return list(req, transactions[c.id].filter((t) => t.modifiedDate >= f[1]).sort((a, b) => a.modifiedDate.localeCompare(b.modifiedDate)));
    }
    m = /^\/api\/v2\/companies\/(\d+)\/(customers|items|nexus)$/.exec(req.path);
    if (m) {
      const c = companies.find((x) => x.id === Number(m[1]));
      if (!c) return fail(404, 'EntityNotFoundError', 'Company not found');
      return list(req, { customers, items, nexus }[m[2]](c));
    }
    return fail(404, 'NotFound', req.path);
  };

  return {
    account: ACCOUNT,
    key: KEY,
    handler,
    // Two Acme transactions changed (one voided), a new one at Acme Europe.
    advance: () => {
      const now = Date.now();
      Object.assign(transactions[11][100], { status: 'Cancelled', modifiedDate: iso(now - 30 * MINUTE) });
      transactions[11][101].modifiedDate = iso(now - 20 * MINUTE);
      transactions[12].push(transaction(companies[1], 200, now - 10 * MINUTE));
    },
  };
};

module.exports = { createAvataxApi, ORIGIN };
