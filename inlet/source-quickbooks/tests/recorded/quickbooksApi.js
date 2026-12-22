'use strict';
// Recorded QuickBooks Online Accounting API for the tests: Intuit's token
// endpoint (Basic auth with the client ID and secret, a new refresh token on
// every refresh, the old one refused afterwards, as a strict reading of
// Intuit's rotation), companyinfo, and the query endpoint with Intuit's
// query language (where MetaData.LastUpdatedTime >= '...', order by,
// startposition, maxresults of at most 1,000, only active name-list records
// unless Active in (true, false) is asked for, minorversion 75 or later),
// entities in the shape of Intuit's API reference, and one 429. Not captured
// from a real company.

const CLIENT_ID = 'ABrecordedClientId000000000000000000000000000000';
const CLIENT_SECRET = 'recordedClientSecret00000000000000000000';
const FIRST_REFRESH = 'RT1-recorded-0000-0000';
const REALM = '9341453050120000';
const T0 = Date.parse('2025-01-01T00:00:00Z');
const HOUR = 3600000;
// Intuit answers times with the company's offset (here -08:00); the same instant.
const at = (ms) => { const d = new Date(ms - 8 * HOUR); return `${d.toISOString().slice(0, 19)}-08:00`; };
const meta = (created, updated) => ({ CreateTime: at(created), LastUpdatedTime: at(updated) });

const ref = (value, name) => ({ value: String(value), ...(name ? { name } : {}) });
const MAKERS = {
  Customer: (i, u) => ({ Id: String(i), SyncToken: '0', DisplayName: `Customer ${i}`, CompanyName: i % 3 ? `Company ${i}` : undefined, GivenName: 'Pat', FamilyName: String(i), PrimaryEmailAddr: { Address: `customer${i}@example.com` }, PrimaryPhone: i % 4 ? undefined : { FreeFormNumber: '(555) 555-0100' }, Active: i % 22 !== 0, Balance: (i * 37) % 900, BalanceWithJobs: (i * 37) % 900, CurrencyRef: ref('USD', 'United States Dollar'), Taxable: i % 2 === 0, Job: false, BillAddr: { Id: String(1000 + i), Line1: `${i} Main St`, City: 'Mountain View', CountrySubDivisionCode: 'CA', PostalCode: '94043' }, PreferredDeliveryMethod: 'Email', domain: 'QBO', sparse: false, MetaData: meta(T0 + i * 20 * HOUR, u || T0 + i * 20 * HOUR + HOUR) }),
  Vendor: (i, u) => ({ Id: String(500 + i), SyncToken: '0', DisplayName: `Vendor ${i}`, CompanyName: `Vendor ${i} LLC`, PrimaryEmailAddr: { Address: `vendor${i}@example.com` }, Active: true, Balance: (i * 11) % 400, CurrencyRef: ref('USD', 'United States Dollar'), Vendor1099: i % 5 === 0, AcctNum: `V-${i}`, BillAddr: { Line1: `${i} Supplier Rd`, City: 'Austin', CountrySubDivisionCode: 'TX' }, domain: 'QBO', sparse: false, MetaData: meta(T0 + i * 100 * HOUR, u || T0 + i * 100 * HOUR + HOUR) }),
  Item: (i, u) => ({ Id: String(800 + i), SyncToken: '0', Name: `Item ${i}`, FullyQualifiedName: `Item ${i}`, Sku: `SKU-${i}`, Type: ['Inventory', 'Service', 'NonInventory'][i % 3], Active: i !== 75, Description: `Item number ${i}`, UnitPrice: 10 + i, PurchaseCost: 4 + i, TrackQtyOnHand: i % 3 === 0, QtyOnHand: i % 3 === 0 ? 100 - i : undefined, Taxable: true, IncomeAccountRef: ref(79, 'Sales of Product Income'), ExpenseAccountRef: ref(80, 'Cost of Goods Sold'), AssetAccountRef: i % 3 === 0 ? ref(81, 'Inventory Asset') : undefined, domain: 'QBO', sparse: false, MetaData: meta(T0 + i * 50 * HOUR, u || T0 + i * 50 * HOUR + HOUR) }),
  Account: (i, u) => ({ Id: String(i), SyncToken: '0', Name: `Account ${i}`, FullyQualifiedName: `Account ${i}`, AccountType: ['Bank', 'Income', 'Expense', 'Accounts Receivable', 'Other Current Asset'][i % 5], AccountSubType: 'Checking', Classification: ['Asset', 'Revenue', 'Expense', 'Asset', 'Asset'][i % 5], AcctNum: String(1000 + i), CurrentBalance: (i * 101) % 5000, CurrentBalanceWithSubAccounts: (i * 101) % 5000, Active: i % 30 !== 0, SubAccount: false, CurrencyRef: ref('USD', 'United States Dollar'), domain: 'QBO', sparse: false, MetaData: meta(T0 + i * 60 * HOUR, u || T0 + i * 60 * HOUR + HOUR) }),
  Invoice: (i, u) => ({ Id: String(2000 + i), SyncToken: '1', DocNumber: String(1000 + i), TxnDate: new Date(T0 + i * 8 * HOUR).toISOString().slice(0, 10), DueDate: new Date(T0 + i * 8 * HOUR + 30 * 24 * HOUR).toISOString().slice(0, 10), TotalAmt: 100 + (i % 50) * 10, Balance: i % 3 ? 0 : 100 + (i % 50) * 10, CurrencyRef: ref('USD', 'United States Dollar'), ExchangeRate: 1, CustomerRef: ref(1 + (i % 220), `Customer ${1 + (i % 220)}`), EmailStatus: i % 2 ? 'EmailSent' : 'NotSet', PrintStatus: 'NotSet', BillEmail: { Address: `customer${1 + (i % 220)}@example.com` }, CustomerMemo: i % 10 ? undefined : { value: 'Thank you for your business.' }, Line: [{ Id: '1', LineNum: 1, Amount: 100 + (i % 50) * 10, DetailType: 'SalesItemLineDetail', SalesItemLineDetail: { ItemRef: ref(801 + (i % 75), `Item ${1 + (i % 75)}`), Qty: 1 + (i % 4), UnitPrice: 25 } }, { Amount: 100 + (i % 50) * 10, DetailType: 'SubTotalLineDetail', SubTotalLineDetail: {} }], LinkedTxn: [], CustomField: [{ DefinitionId: '1', Name: 'Crew #', Type: 'StringType', StringValue: String(i % 7) }], TxnTaxDetail: { TotalTax: 0 }, domain: 'QBO', sparse: false, MetaData: meta(T0 + i * 8 * HOUR, u || T0 + i * 8 * HOUR + 2 * HOUR) }),
  Payment: (i, u) => ({ Id: String(5000 + i), SyncToken: '0', TxnDate: new Date(T0 + i * 12 * HOUR).toISOString().slice(0, 10), TotalAmt: 100 + (i % 30) * 5, UnappliedAmt: 0, CurrencyRef: ref('USD', 'United States Dollar'), CustomerRef: ref(1 + (i % 220), `Customer ${1 + (i % 220)}`), DepositToAccountRef: ref(4), PaymentMethodRef: i % 2 ? ref(1) : undefined, PaymentRefNum: String(7000 + i), Line: [{ Amount: 100 + (i % 30) * 5, LinkedTxn: [{ TxnId: String(2000 + i), TxnType: 'Invoice' }] }], domain: 'QBO', sparse: false, MetaData: meta(T0 + i * 12 * HOUR, u || T0 + i * 12 * HOUR + HOUR) }),
  Bill: (i, u) => ({ Id: String(8000 + i), SyncToken: '0', DocNumber: `B-${i}`, TxnDate: new Date(T0 + i * 28 * HOUR).toISOString().slice(0, 10), DueDate: new Date(T0 + i * 28 * HOUR + 15 * 24 * HOUR).toISOString().slice(0, 10), TotalAmt: 50 + (i % 20) * 12, Balance: i % 4 ? 0 : 50 + (i % 20) * 12, CurrencyRef: ref('USD', 'United States Dollar'), VendorRef: ref(501 + (i % 40), `Vendor ${1 + (i % 40)}`), APAccountRef: ref(33, 'Accounts Payable (A/P)'), Line: [{ Id: '1', Amount: 50 + (i % 20) * 12, DetailType: 'AccountBasedExpenseLineDetail', AccountBasedExpenseLineDetail: { AccountRef: ref(7, 'Advertising') } }], LinkedTxn: [], domain: 'QBO', sparse: false, MetaData: meta(T0 + i * 28 * HOUR, u || T0 + i * 28 * HOUR + HOUR) }),
  Purchase: (i, u) => ({ Id: String(11000 + i), SyncToken: '0', DocNumber: i % 3 ? undefined : `P-${i}`, TxnDate: new Date(T0 + i * 18 * HOUR).toISOString().slice(0, 10), TotalAmt: 20 + (i % 25) * 3, CurrencyRef: ref('USD', 'United States Dollar'), PaymentType: ['Cash', 'Check', 'CreditCard'][i % 3], AccountRef: ref(35, 'Checking'), EntityRef: { value: String(501 + (i % 40)), name: `Vendor ${1 + (i % 40)}`, type: 'Vendor' }, Credit: i % 40 === 0, Line: [{ Id: '1', Amount: 20 + (i % 25) * 3, DetailType: 'AccountBasedExpenseLineDetail', AccountBasedExpenseLineDetail: { AccountRef: ref(13, 'Meals and Entertainment') } }], domain: 'QBO', sparse: false, MetaData: meta(T0 + i * 18 * HOUR, u || T0 + i * 18 * HOUR + HOUR) }),
};
const COUNTS = { Customer: 220, Vendor: 40, Item: 75, Account: 60, Invoice: 1100, Payment: 700, Bill: 300, Purchase: 450 };
const NAME_LISTS = ['Customer', 'Vendor', 'Item', 'Account'];

const createQuickbooksApi = () => {
  let data;
  let calls = 0;
  let refresh;
  let accessTokens;
  let n;
  const build = () => {
    data = Object.fromEntries(Object.entries(COUNTS).map(([e, c]) => [e, Array.from({ length: c }, (_, k) => MAKERS[e](k + 1))]));
    refresh = new Set([FIRST_REFRESH]);
    accessTokens = new Set();
    n = 1;
  };
  build();
  const token = (req) => {
    if (req.headers.authorization !== `Basic ${Buffer.from(`${CLIENT_ID}:${CLIENT_SECRET}`).toString('base64')}`) return { status: 401, json: { error: 'invalid_client' } };
    const b = req.body || {};
    if (b.grant_type !== 'refresh_token' || !refresh.has(b.refresh_token)) return { status: 400, json: { error: 'invalid_grant', error_description: 'Incorrect or invalid refresh token' } };
    refresh.delete(b.refresh_token);
    n += 1;
    const next = `RT1-recorded-${n}`;
    refresh.add(next);
    const access = `eyJrecordedAccess${n}`;
    accessTokens.add(access);
    return { json: { token_type: 'bearer', access_token: access, expires_in: 3600, refresh_token: next, x_refresh_token_expires_in: 8726400 } };
  };
  const fault = (status, type, message, detail, code) => ({ status, json: { Fault: { Error: [{ Message: message, Detail: detail, code }], type }, time: new Date().toISOString() } });

  const query = (req) => {
    const text = req.query.get('query') || '';
    const m = /^select \* from (\w+)(?: where (.*?))?(?: order by ([\w.]+))?(?: startposition (\d+))?(?: maxresults (\d+))?$/i.exec(text.trim());
    if (!m || !data[m[1]]) return fault(400, 'ValidationFault', 'Error parsing query', `QueryParserError: Encountered "${text.slice(0, 20)}"`, '4000');
    const [, entity, where = '', , start = '1', max = '100'] = m;
    if (Number(max) > 1000) return fault(400, 'ValidationFault', 'Error parsing query', 'QueryValidationError: value 1001 is too large. Max allowed value is 1000', '4001');
    let rows = data[entity];
    if (NAME_LISTS.includes(entity) && !/Active in \(true, false\)/i.test(where)) rows = rows.filter((r) => r.Active);
    const since = /MetaData\.LastUpdatedTime >= '([^']+)'/.exec(where);
    if (since) rows = rows.filter((r) => Date.parse(r.MetaData.LastUpdatedTime) >= Date.parse(since[1]));
    rows = rows.slice().sort((a, b) => Date.parse(a.MetaData.LastUpdatedTime) - Date.parse(b.MetaData.LastUpdatedTime) || Number(a.Id) - Number(b.Id));
    const page = rows.slice(Number(start) - 1, Number(start) - 1 + Number(max));
    return { json: { QueryResponse: page.length ? { [entity]: page, startPosition: Number(start), maxResults: page.length } : {}, time: new Date().toISOString() } };
  };

  const api = (req) => {
    const bearer = String(req.headers.authorization || '').replace(/^Bearer /, '');
    if (!accessTokens.has(bearer)) return { status: 401, json: { fault: { error: [{ message: 'message=AuthenticationFailed; errorCode=003200; statusCode=401', detail: 'Token expired: ' + bearer.slice(0, 12), code: '3200' }], type: 'AUTHENTICATION' }, time: new Date().toISOString() } };
    if (Number(req.query.get('minorversion') || 0) < 75) return fault(400, 'ValidationFault', 'Invalid Minor Version', 'Minor versions below 75 are no longer supported.', '2160');
    calls += 1;
    if (calls === 5) return { status: 429, headers: { 'retry-after': '1' }, json: { Fault: { Error: [{ Message: 'message=ThrottleExceeded; errorCode=003001; statusCode=429', Detail: 'The request limit was reached.', code: '3001' }], type: 'SERVICE' } } };
    if (req.path === `/v3/company/${REALM}/companyinfo/${REALM}`) return { json: { CompanyInfo: { Id: '1', SyncToken: '4', CompanyName: 'Rosetta Bikes', LegalName: 'Rosetta Bikes LLC', Country: 'US', domain: 'QBO', MetaData: meta(T0, T0) }, time: new Date().toISOString() } };
    if (req.path === `/v3/company/${REALM}/query`) return query(req);
    return fault(400, 'ValidationFault', 'Unsupported Operation', 'Operation not supported', '500');
  };

  return {
    clientId: CLIENT_ID,
    clientSecret: CLIENT_SECRET,
    refreshToken: FIRST_REFRESH,
    realm: REALM,
    token,
    api,
    reset: build,
    // 3 new customers and one made inactive, 5 new and 2 changed invoices, 3 new payments.
    advance: () => {
      const now = Date.now() - 5 * 60000;
      for (let k = 1; k <= 3; k += 1) data.Customer.push(MAKERS.Customer(220 + k, now + k * 1000));
      Object.assign(data.Customer[4], { Active: false, MetaData: meta(T0, now + 5000) });
      for (let k = 1; k <= 5; k += 1) data.Invoice.push(MAKERS.Invoice(1100 + k, now + 10000 + k * 1000));
      for (const i of [3, 33]) Object.assign(data.Invoice[i - 1], { Balance: 0, SyncToken: '2', MetaData: meta(T0, now + 20000 + i) });
      for (let k = 1; k <= 3; k += 1) data.Payment.push(MAKERS.Payment(700 + k, now + 30000 + k * 1000));
    },
    validRefreshTokens: () => [...refresh],
  };
};

module.exports = { createQuickbooksApi };
