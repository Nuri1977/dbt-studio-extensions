'use strict';
// Recorded Xero Accounting API for the tests: Xero's token endpoint (Basic
// auth with the client ID and secret; a new refresh token on every refresh,
// the old one refused afterwards; client_credentials too) and an
// organisation's contacts, invoices, credit notes, payments, bank
// transactions, accounts and items, in the shape of Xero's API reference,
// served the way the endpoints answer: the xero-tenant-id header, page and
// pageSize (at most 1000) with order, If-Modified-Since, dates as
// "/Date(ms+0000)/", errors as { Title, Detail } or validation Elements, and
// one 429 with Retry-After. Not captured from a real organisation.

const CLIENT_ID = 'recorded-xero-client';
const CLIENT_SECRET = 'recorded-xero-secret';
const FIRST_REFRESH = 'recorded-xero-refresh-0';
const TENANT = '70784a63-d24b-46a9-a4db-0e70a274b056';
const T0 = Date.parse('2025-01-01T00:00:00Z');
const HOUR = 3600000;
const xdate = (ms) => `/Date(${ms}+0000)/`;
const day = (ms) => `/Date(${Math.floor(ms / 86400000) * 86400000}+0000)/`;

const createXeroApi = () => {
  let data;
  let refresh;
  let access;
  let n = 0;
  let calls = 0;
  const guid = (kind, k) => `${String(kind).padStart(8, '0')}-0000-4000-8000-${String(k).padStart(12, '0')}`;
  const contact = (k, upd) => ({ ContactID: guid(1, k), ContactStatus: k % 40 === 39 ? 'ARCHIVED' : 'ACTIVE', Name: `Contact ${k} Ltd`, FirstName: `First${k}`, LastName: `Last${k}`, EmailAddress: `ap${k}@example.com`, AccountNumber: k % 5 ? '' : `C-${k}`, TaxNumber: '', DefaultCurrency: 'NZD', IsSupplier: k % 3 === 0, IsCustomer: k % 3 !== 0, Addresses: [{ AddressType: 'POBOX', City: 'Wellington', Country: 'NZ' }], Phones: [{ PhoneType: 'DEFAULT', PhoneNumber: '' }], Balances: k % 3 ? { AccountsReceivable: { Outstanding: 100 + k, Overdue: 0 } } : {}, UpdatedDateUTC: xdate(upd || T0 + k * HOUR), HasAttachments: false });
  const invoice = (k, upd) => {
    const total = 100 + (k % 50) * 10;
    const paid = k % 4 === 0;
    return { Type: k % 5 ? 'ACCREC' : 'ACCPAY', InvoiceID: guid(2, k), InvoiceNumber: `INV-${String(k).padStart(5, '0')}`, Reference: k % 7 ? '' : `PO ${k}`, Contact: { ContactID: guid(1, k % 1500), Name: `Contact ${k % 1500} Ltd` }, Date: day(T0 + k * 2 * HOUR), DateString: new Date(Math.floor((T0 + k * 2 * HOUR) / 86400000) * 86400000).toISOString().slice(0, 19), DueDate: day(T0 + k * 2 * HOUR + 20 * 24 * HOUR), Status: paid ? 'PAID' : 'AUTHORISED', LineAmountTypes: 'Exclusive', LineItems: [{ LineItemID: guid(9, k), Description: `Service ${k % 9}`, Quantity: 1, UnitAmount: total, AccountCode: '200', TaxType: 'OUTPUT2', LineAmount: total }], SubTotal: total, TotalTax: total * 0.15, Total: total * 1.15, AmountDue: paid ? 0 : total * 1.15, AmountPaid: paid ? total * 1.15 : 0, AmountCredited: 0, CurrencyCode: 'NZD', CurrencyRate: 1, FullyPaidOnDate: paid ? day(T0 + k * 2 * HOUR + 5 * 24 * HOUR) : undefined, UpdatedDateUTC: xdate(upd || T0 + k * 2 * HOUR + (k % 6) * HOUR) };
  };
  const payment = (k, upd) => ({ PaymentID: guid(3, k), Date: day(T0 + k * 3 * HOUR), Amount: 50 + k, CurrencyRate: 1, PaymentType: 'ACCRECPAYMENT', Status: 'AUTHORISED', Reference: '', IsReconciled: k % 2 === 0, Account: { AccountID: guid(5, 1), Code: '090' }, Invoice: { InvoiceID: guid(2, k * 2), InvoiceNumber: `INV-${String(k * 2).padStart(5, '0')}` }, UpdatedDateUTC: xdate(upd || T0 + k * 3 * HOUR) });
  const build = () => {
    data = {
      Contacts: Array.from({ length: 1500 }, (_, k) => contact(k)),
      Invoices: Array.from({ length: 2200 }, (_, k) => invoice(k)),
      CreditNotes: Array.from({ length: 40 }, (_, k) => ({ CreditNoteID: guid(4, k), CreditNoteNumber: `CN-${k}`, Type: 'ACCRECCREDIT', Status: 'AUTHORISED', Reference: '', Contact: { ContactID: guid(1, k) }, Date: day(T0 + k * 24 * HOUR), CurrencyCode: 'NZD', SubTotal: 20, TotalTax: 3, Total: 23, RemainingCredit: k % 2 ? 23 : 0, LineItems: [], Allocations: k % 2 ? [] : [{ Amount: 23, Invoice: { InvoiceID: guid(2, k) } }], UpdatedDateUTC: xdate(T0 + k * 24 * HOUR) })),
      Payments: Array.from({ length: 900 }, (_, k) => payment(k)),
      BankTransactions: Array.from({ length: 350 }, (_, k) => ({ BankTransactionID: guid(6, k), Type: k % 2 ? 'SPEND' : 'RECEIVE', Status: 'AUTHORISED', Contact: { ContactID: guid(1, k) }, BankAccount: { AccountID: guid(5, 1), Code: '090' }, Reference: '', Date: day(T0 + k * 5 * HOUR), IsReconciled: k % 3 === 0, CurrencyCode: 'NZD', SubTotal: 10 + k, TotalTax: 0, Total: 10 + k, LineItems: [{ Description: 'Fee', LineAmount: 10 + k }], UpdatedDateUTC: xdate(T0 + k * 5 * HOUR) })),
      Accounts: Array.from({ length: 60 }, (_, k) => ({ AccountID: guid(5, k), Code: String(100 + k * 10), Name: `Account ${k}`, Type: ['REVENUE', 'EXPENSE', 'BANK', 'CURRENT'][k % 4], Class: ['REVENUE', 'EXPENSE', 'ASSET', 'ASSET'][k % 4], Status: 'ACTIVE', TaxType: 'NONE', Description: '', BankAccountNumber: k % 4 === 2 ? '12-3456-7890123-00' : undefined, CurrencyCode: k % 4 === 2 ? 'NZD' : undefined, EnablePaymentsToAccount: false, UpdatedDateUTC: xdate(T0) })),
      Items: Array.from({ length: 45 }, (_, k) => ({ ItemID: guid(7, k), Code: `ITEM-${k}`, Name: `Item ${k}`, Description: '', IsSold: true, IsPurchased: k % 2 === 0, IsTrackedAsInventory: k % 3 === 0, QuantityOnHand: k % 3 === 0 ? 10 + k : undefined, SalesDetails: { UnitPrice: 20 + k, AccountCode: '200' }, PurchaseDetails: { UnitPrice: 10 + k }, UpdatedDateUTC: xdate(T0 + k * HOUR) })),
    };
    refresh = new Set([FIRST_REFRESH]);
    access = new Set();
    n = 0;
  };
  build();

  const basic = `Basic ${Buffer.from(`${CLIENT_ID}:${CLIENT_SECRET}`).toString('base64')}`;
  const identity = (req) => {
    if (req.method !== 'POST' || req.path !== '/connect/token') return { status: 404, json: { error: 'not_found' } };
    if (req.headers.authorization !== basic) return { status: 400, json: { error: 'invalid_client' } };
    const b = req.body || {};
    if (b.grant_type === 'client_credentials') {
      const token = `xero-access-cc-${n += 1}`;
      access.add(token);
      return { json: { access_token: token, expires_in: 1800, token_type: 'Bearer', scope: 'accounting.contacts.read' } };
    }
    if (b.grant_type !== 'refresh_token' || !refresh.has(b.refresh_token)) return { status: 400, json: { error: 'invalid_grant' } };
    refresh.delete(b.refresh_token);
    const next = `recorded-xero-refresh-${n += 1}`;
    refresh.add(next);
    const token = `xero-access-${n}`;
    access.add(token);
    return { json: { id_token: 'x', access_token: token, expires_in: 1800, token_type: 'Bearer', refresh_token: next, scope: 'offline_access accounting.contacts.read' } };
  };

  const PAGED = ['Contacts', 'Invoices', 'CreditNotes', 'Payments', 'BankTransactions'];
  const api = (req) => {
    const token = (req.headers.authorization || '').replace(/^Bearer /, '');
    if (!access.has(token)) return { status: 401, json: { Type: null, Title: 'Unauthorized', Status: 401, Detail: 'AuthenticationUnsuccessful', Instance: 'x' } };
    if (!token.startsWith('xero-access-cc-') && req.headers['xero-tenant-id'] !== TENANT) return { status: 403, json: { Type: null, Title: 'Forbidden', Status: 403, Detail: 'AuthorizationUnsuccessful' } };
    calls += 1;
    if (calls === 6) return { status: 429, headers: { 'retry-after': '1', 'x-rate-limit-problem': 'minute' }, json: { Title: 'Too Many Requests', Status: 429 } };
    const key = req.path.replace(/^\/api\.xro\/2\.0\//, '');
    if (key === 'Organisation') return { json: { Id: 'x', Status: 'OK', ProviderName: 'Rosetta Inlet', DateTimeUTC: xdate(Date.now()), Organisations: [{ OrganisationID: TENANT, Name: 'Demo Company (NZ)', BaseCurrency: 'NZD', CountryCode: 'NZ' }] } };
    if (!data[key]) return { status: 404, json: { Title: 'Not Found', Status: 404, Detail: 'The resource you\'re looking for cannot be found' } };
    const since = req.headers['if-modified-since'] ? Date.parse(/Z$/.test(req.headers['if-modified-since']) ? req.headers['if-modified-since'] : `${req.headers['if-modified-since']}Z`) : -Infinity;
    const updated = (r) => Number(/\((\d+)/.exec(r.UpdatedDateUTC)[1]);
    let rows = data[key].filter((r) => updated(r) >= since);
    if (req.query.get('order') === 'UpdatedDateUTC ASC') rows = rows.slice().sort((a, b) => updated(a) - updated(b));
    const out = { Id: 'x', Status: 'OK', ProviderName: 'Rosetta Inlet', DateTimeUTC: xdate(Date.now()) };
    if (PAGED.includes(key) && req.query.get('page')) {
      const size = Number(req.query.get('pageSize') || 100);
      if (size > 1000) return { status: 400, json: { ErrorNumber: 10, Type: 'ValidationException', Message: 'A validation exception occurred', Elements: [{ ValidationErrors: [{ Message: 'pageSize must be at most 1000' }] }] } };
      const page = Number(req.query.get('page'));
      return { json: { ...out, pagination: { page, pageSize: size, pageCount: Math.ceil(rows.length / size), itemCount: rows.length }, [key]: rows.slice((page - 1) * size, page * size) } };
    }
    return { json: { ...out, [key]: rows } };
  };

  return {
    clientId: CLIENT_ID,
    clientSecret: CLIENT_SECRET,
    refreshToken: FIRST_REFRESH,
    tenant: TENANT,
    identity,
    api,
    reset: build,
    validRefreshTokens: () => [...refresh],
    // 3 new contacts, 2 new invoices and 2 paid, 2 new payments.
    advance: () => {
      const now = Date.now() - 300000;
      for (let k = 0; k < 3; k += 1) data.Contacts.push(contact(1500 + k, now + k * 1000));
      for (let k = 0; k < 2; k += 1) data.Invoices.push(invoice(2200 + k, now + k * 1000));
      for (const k of [1, 2]) Object.assign(data.Invoices[k], { Status: 'PAID', AmountDue: 0, AmountPaid: data.Invoices[k].Total, UpdatedDateUTC: xdate(now + 5000 + k) });
      for (let k = 0; k < 2; k += 1) data.Payments.push(payment(900 + k, now + k * 1000));
    },
  };
};

module.exports = { createXeroApi };
