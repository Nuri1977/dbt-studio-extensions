'use strict';
// Recorded Adyen APIs for the tests, written by hand from Adyen's own API
// reference (docs.adyen.com/api-explorer, and the OpenAPI definitions Adyen
// publishes for its APIs: Management API v3 and Transfers API v4), in the
// shape it documents. NOT captured from a real account: every record here is
// sample data made up for the tests.
//
// Management API, https://management-test.adyen.com/v3, signed in with the
// X-API-Key header. Lists take pageNumber (from 1) and pageSize (at most 100,
// default 10 or 20) and answer { data, itemsTotal, pagesTotal, _links: {
// first, last, self, next (only while more follow), prev } }; terminal
// actions answer { data } alone. A merchant account's webhooks and users
// answer 204 with no body when it has none. GET /me describes the API
// credential: a company-level credential has _links.company, a
// merchant-level one _links.merchant (and may not list companies: 403).
// Errors: { type, title, status, detail, errorCode }: 401 for a wrong key,
// 422 for a bad parameter, and one 429 on the way.
//
// Transfers API, https://balanceplatform-api-test.adyen.com/btl/v4, signed in
// with the balance platform credential's X-API-Key. GET /transactions and GET
// /transfers need balancePlatform, createdSince and createdUntil (both
// inclusive; transfers at most 6 months apart), take sortOrder (asc by
// default) and limit (at most 100), and answer { data, _links: { next } },
// next being the whole address of the next page with a cursor.

const MANAGEMENT = 'https://management-test.adyen.com';
const TRANSFERS = 'https://balanceplatform-api-test.adyen.com';
const API_KEY = 'AQErecorded-management-api-key-0000000000000000';
const MERCHANT_KEY = 'AQErecorded-merchant-level-api-key-00000000000000';
const BP_KEY = 'AQErecorded-balance-platform-api-key-000000000000';
const BALANCE_PLATFORM = 'SampleBalancePlatform';
const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const COUNTS = { merchants: 120, stores: 340, terminals: 260, transactions: 1200, transfers: 800 };
const COMPANIES = [
  { id: 'SampleCompanyEU', name: 'Sample Retail Europe B.V.', actions: 130, webhooks: 3, users: 150, credentials: 6 },
  { id: 'SampleCompanyUS', name: 'Sample Retail US Inc.', actions: 20, webhooks: 1, users: 4, credentials: 2 },
];

const iso = (t) => new Date(t).toISOString();
const pad = (k, n) => String(k).padStart(n, '0');
const problem = (status, title, detail, errorCode) => ({ status, json: { type: `https://docs.adyen.com/errors/${title.toLowerCase().replace(/ /g, '-')}`, title, status, detail, errorCode } });
const cursorOf = (offset) => Buffer.from(JSON.stringify({ o: offset })).toString('base64url');
const offsetOf = (cursor) => JSON.parse(Buffer.from(cursor, 'base64url').toString()).o;
const link = (path) => ({ href: `${MANAGEMENT}${path}` });

const createAdyenApi = () => {
  let data;
  let calls = 0;
  // Transactions and transfers are laid out back from UTC midnight of the
  // day this module was loaded, so the counts do not change with the time
  // of day: one transaction every 2 hours and one transfer every 3 hours
  // for 100 days.
  const NOW = Date.now();
  const DAY0 = Math.floor(NOW / DAY) * DAY;
  const companyOf = (k) => COMPANIES[k % 5 === 4 ? 1 : 0].id;

  const merchant = (k) => ({
    id: `SampleMerchant${pad(k, 3)}`,
    companyId: companyOf(k),
    name: `Sample Shop ${k}`,
    description: k % 3 ? `Web shop ${k}` : undefined,
    reference: `shop-${k}`,
    status: k % 17 === 0 ? 'Inactive' : k % 29 === 0 ? 'PreActive' : 'Active',
    captureDelay: k % 6 === 0 ? 'manual' : k % 6 === 1 ? '3' : 'immediate',
    defaultShopperInteraction: k % 4 === 3 ? 'POS' : 'Ecommerce',
    merchantCity: k % 5 === 4 ? 'New York' : 'Amsterdam',
    primarySettlementCurrency: k % 5 === 4 ? 'USD' : 'EUR',
    shopWebAddress: `https://shop${k}.example.com`,
    dataCenters: [{ name: k % 5 === 4 ? 'US' : 'default', livePrefix: '' }],
    _links: {
      self: link(`/v3/merchants/SampleMerchant${pad(k, 3)}`),
      apiCredentials: link(`/v3/merchants/SampleMerchant${pad(k, 3)}/apiCredentials`),
      users: link(`/v3/merchants/SampleMerchant${pad(k, 3)}/users`),
      webhooks: link(`/v3/merchants/SampleMerchant${pad(k, 3)}/webhooks`),
    },
  });

  const store = (k, status = k % 23 === 0 ? 'inactive' : 'active') => ({
    id: `ST3224Z22322${pad(k, 5)}`,
    merchantId: `SampleMerchant${pad(k % COUNTS.merchants, 3)}`,
    reference: `store-${pad(k, 4)}`,
    description: `Sample store ${k}`,
    shopperStatement: `SAMPLE STORE ${k}`,
    phoneNumber: `+3120${pad(k, 7)}`,
    status,
    address: { line1: `Simon Carmiggeltstraat ${k}`, line2: k % 4 ? undefined : `Unit ${k}`, city: k % 5 === 4 ? 'New York' : 'Amsterdam', postalCode: k % 5 === 4 ? '10001' : '1011 DJ', stateOrProvince: k % 5 === 4 ? 'NY' : undefined, country: k % 5 === 4 ? 'US' : 'NL' },
    businessLineIds: k % 7 === 0 ? [`SE3227C223222B5${pad(k, 5)}`] : [],
    _links: { self: link(`/v3/stores/ST3224Z22322${pad(k, 5)}`) },
  });

  const terminal = (k) => {
    const model = ['V400m', 'S1F2', 'AMS1', 'P400Plus'][k % 4];
    return {
      id: `${model}-${324688000 + k}`,
      model,
      serialNumber: `${324688000 + k}`,
      firmwareVersion: `Castles_Android 1.${80 + (k % 5)}.${k % 3}`,
      countryCode: k % 5 === 4 ? 'US' : 'NL',
      assignment: k % 10 === 9 ? { companyId: COMPANIES[0].id, status: 'inventory' } : { companyId: companyOf(k), merchantId: `SampleMerchant${pad(k % COUNTS.merchants, 3)}`, storeId: `ST3224Z22322${pad(k % COUNTS.stores, 5)}`, status: k % 10 === 8 ? 'boarded' : 'deployed' },
      lastActivityAt: k % 6 === 5 ? undefined : iso(NOW - (k % 48) * HOUR),
      lastTransactionAt: k % 6 >= 4 ? undefined : iso(NOW - (k % 72) * HOUR),
      restartLocalTime: '03:00',
      cloudDeviceApiEndpoint: 'https://device-api-test.adyen.com',
      connectivity: { wifi: { ipAddress: `192.0.2.${k % 250}`, macAddress: `00:1B:44:11:3A:${pad((k % 99).toString(16), 2)}`, ssid: 'store-wifi' }, cellular: k % 3 === 0 ? { iccid: `8931440000000${pad(k, 6)}`, status: 'activated' } : undefined },
      installedAPKs: k % 4 === 0 ? [{ packageName: 'com.example.pos', versionName: '2.4.1' }] : [],
    };
  };

  const terminalAction = (c, k) => ({
    id: `TRAC4224Z223223${c}${pad(k, 6)}`,
    terminalId: `V400m-${324688000 + k}`,
    actionType: ['InstallAndroidApp', 'UninstallAndroidApp', 'InstallAndroidCertificate'][k % 3],
    status: ['successful', 'pending', 'failed', 'successful', 'cancelled'][k % 5],
    config: '{"apps":"com.example.pos"}',
    result: k % 5 === 2 ? 'Download failed' : undefined,
    scheduledAt: iso(DAY0 - (200 - k) * HOUR),
    confirmedAt: k % 5 === 1 ? undefined : iso(DAY0 - (200 - k) * HOUR + 10 * MINUTE),
  });

  const webhook = (owner, k, level) => ({
    id: `S2-${level === 'company' ? 'C' : 'M'}${owner.slice(-3)}${pad(k, 4)}`,
    type: ['standard', 'report-notification', 'terminal-api-notification'][k % 3],
    url: `https://hooks.example.com/adyen/${owner}/${k}`,
    description: `${level} webhook ${k}`,
    active: k % 4 !== 3,
    communicationFormat: k % 3 === 2 ? 'soap' : 'json',
    encryptionProtocol: 'TLSv1.3',
    networkType: k % 3 === 2 ? 'public' : undefined,
    hasError: k === 1,
    hasPassword: k % 2 === 0,
    username: k % 2 === 0 ? 'webhook-user' : undefined,
    accountReference: owner,
    ...(level === 'company' ? { filterMerchantAccountType: k === 0 ? 'allAccounts' : 'includeAccounts', filterMerchantAccounts: k === 0 ? [] : ['SampleMerchant001', 'SampleMerchant002'] } : {}),
    acceptsExpiredCertificate: false,
    acceptsSelfSignedCertificate: false,
    acceptsUntrustedRootCertificate: false,
    populateSoapActionHeader: false,
    certificateAlias: 'signed-test.adyen.com_2025',
    hmacKeyCheckValue: `${pad(k, 2)}AB${pad(owner.length, 2)}`,
    additionalSettings: { includeEventCodes: ['AUTHORISATION'], properties: { addAcquirerResult: k % 2 === 0 } },
    _links: { self: link(`/v3/${level === 'company' ? 'companies' : 'merchants'}/${owner}/webhooks/${k}`), generateHmac: link('/v3/generateHmac'), testWebhook: link('/v3/test') },
  });

  const methodCount = (m) => (m === 0 ? 130 : 3 + (m % 4));
  const paymentMethod = (m, k) => {
    const type = ['visa', 'mc', 'amex', 'ideal', 'klarna', 'applepay', 'maestro'][k % 7];
    return {
      id: `PM3227C2232${pad(m, 3)}${pad(k, 4)}`,
      type,
      enabled: k % 9 !== 8,
      allowed: k % 11 !== 10,
      verificationStatus: k % 11 === 10 ? 'pending' : 'valid',
      reference: `pm${m}x${k}`,
      shopperInteraction: k % 2 ? 'pos' : 'ecommerce',
      businessLineId: m % 7 === 0 ? `SE3227C223222B5${pad(m, 5)}` : undefined,
      storeIds: k % 2 ? [`ST3224Z22322${pad(m, 5)}`] : [],
      countries: type === 'ideal' ? ['NL'] : [['NL', 'BE', 'DE', 'US', 'FR'][k % 5]],
      currencies: type === 'ideal' ? ['EUR'] : [['EUR', 'USD', 'GBP'][k % 3]],
      merchantCategoryCode: '5411',
      mid: k % 3 === 0 ? `MID${pad(m, 3)}${pad(k, 4)}` : undefined,
      customRoutingFlags: [],
      [type === 'applepay' ? 'applePay' : type]: type === 'applepay' ? { domains: [`shop${m}.example.com`] } : undefined,
    };
  };

  const user = (owner, k, level) => ({
    id: `S2-${level === 'company' ? '6C' : '6M'}${pad(owner.length, 2)}${owner.slice(-3)}${pad(k, 4)}`,
    username: `user${k}_${owner.toLowerCase()}`,
    email: `user${k}@${owner.toLowerCase()}.example.com`,
    name: { firstName: `First${k}`, lastName: `Last${k}` },
    active: k % 13 !== 12,
    roles: k % 4 === 0 ? ['Merchant admin', 'Manage users'] : ['Merchant report role'],
    accountGroups: [],
    apps: k % 3 === 0 ? ['Mobile Point of Sale'] : [],
    timeZoneCode: k % 5 === 4 ? 'America/New_York' : 'Europe/Amsterdam',
    ...(level === 'company' ? { associatedMerchantAccounts: [`SampleMerchant${pad(k % COUNTS.merchants, 3)}`], accountAccess: { companyAccess: k % 4 === 0, merchantAccess: [`SampleMerchant${pad(k % COUNTS.merchants, 3)}`] } } : {}),
    _links: { self: link(`/v3/${level === 'company' ? 'companies' : 'merchants'}/${owner}/users/${k}`) },
  });

  const credential = (owner, k, level) => ({
    id: `S2-${level === 'company' ? '7C' : '7M'}${owner.slice(-3)}${pad(k, 4)}`,
    username: level === 'company' ? `ws${k ? `_${k}` : ''}@Company.${owner}` : `ws_${k}@Company.${COMPANIES[0].id}`,
    description: `Server integration ${k}`,
    active: k !== 3,
    roles: ['Management API—Account read', 'Management API—Stores read', 'Checkout webservice role'],
    allowedIpAddresses: k % 2 ? ['203.0.113.10'] : [],
    allowedOrigins: k % 2 ? [] : [{ id: `S2-AO${pad(k, 4)}`, domain: `https://checkout${k}.example.com`, _links: { self: link('/v3/origins') } }],
    clientKey: `test_SAMPLECLIENTKEY${pad(k, 4)}${owner.slice(-3).toUpperCase()}`,
    ...(level === 'company' ? { associatedMerchantAccounts: k ? ['SampleMerchant001'] : [] } : {}),
    _links: { self: link(`/v3/${level === 'company' ? 'companies' : 'merchants'}/${owner}/apiCredentials/${k}`) },
  });

  const transaction = (k, at, status = k >= COUNTS.transactions - 8 ? 'pending' : 'booked') => ({
    id: `EVJN42272224222B5JB8${pad(k, 6)}EUR`,
    balancePlatform: BALANCE_PLATFORM,
    creationDate: iso(at),
    accountHolder: { id: `AH3227C223222B5${pad(k % 40, 5)}`, description: `Account holder ${k % 40}` },
    balanceAccount: { id: `BA3227C223222B5${pad(k % 40, 5)}`, description: `Balance account ${k % 40}` },
    paymentInstrument: k % 3 === 0 ? { id: `PI3227C223222B5${pad(k % 40, 5)}` } : undefined,
    amount: { currency: 'EUR', value: k % 4 === 0 ? -1000 - k : 2500 + k },
    bookingDate: iso(at + 13 * 1000),
    valueDate: iso(at),
    status,
    description: k % 5 ? undefined : `Payout ${k}`,
    referenceForBeneficiary: k % 4 === 0 ? `ref-${k}` : undefined,
    transfer: { id: `3JNC3O5ZVF${pad(k, 6)}`, reference: `transfer-${k}` },
  });

  const transfer = (k, at, status = k % 10 === 9 ? 'refused' : 'booked') => ({
    id: `48POO45ZVG${pad(k, 6)}`,
    balancePlatform: BALANCE_PLATFORM,
    accountHolder: { id: `AH3227C223222B5${pad(k % 40, 5)}` },
    balanceAccount: { id: `BA3227C223222B5${pad(k % 40, 5)}` },
    category: ['bank', 'internal', 'platformPayment', 'card'][k % 4],
    type: ['bankTransfer', 'internalTransfer', 'payment', 'capture'][k % 4],
    status,
    reason: status === 'refused' ? 'notEnoughBalance' : 'approved',
    direction: k % 3 === 0 ? 'outgoing' : 'incoming',
    amount: { currency: k % 5 === 4 ? 'USD' : 'EUR', value: 10000 + k },
    reference: `transfer-${k}`,
    referenceForBeneficiary: k % 4 === 0 ? `payout-${k}` : undefined,
    description: `Transfer ${k}`,
    counterparty: k % 4 === 0 ? { bankAccount: { accountHolder: { fullName: `Seller ${k % 40}` }, accountIdentification: { type: 'iban', iban: 'NL00SAMP0000000000' } } } : { balanceAccountId: `BA3227C223222B5${pad((k + 1) % 40, 5)}` },
    categoryData: k % 4 === 0 ? { type: 'bank', priority: 'regular' } : { type: k % 4 === 1 ? 'internal' : 'platformPayment' },
    balances: [{ currency: 'EUR', balance: 10000 + k, received: 0, reserved: 0 }],
    events: [{ id: `EV${pad(k, 6)}`, status: 'received', type: 'accounting', bookingDate: iso(at) }],
    createdAt: iso(at),
    creationDate: iso(at),
    updatedAt: iso(at + 5 * MINUTE),
  });

  const build = () => {
    data = {
      companies: COMPANIES.map((c) => ({ id: c.id, name: c.name, description: `${c.name} company account`, reference: c.id.toLowerCase(), status: 'Active', dataCenters: [{ name: c.id.endsWith('US') ? 'US' : 'default', livePrefix: '' }], _links: { self: link(`/v3/companies/${c.id}`), apiCredentials: link(`/v3/companies/${c.id}/apiCredentials`), users: link(`/v3/companies/${c.id}/users`), webhooks: link(`/v3/companies/${c.id}/webhooks`) } })),
      merchants: Array.from({ length: COUNTS.merchants }, (_, k) => merchant(k)),
      stores: Array.from({ length: COUNTS.stores }, (_, k) => store(k)),
      terminals: Array.from({ length: COUNTS.terminals }, (_, k) => terminal(k)),
      actions: Object.fromEntries(COMPANIES.map((c, i) => [c.id, Array.from({ length: c.actions }, (_, k) => terminalAction(i, k))])),
      companyWebhooks: Object.fromEntries(COMPANIES.map((c) => [c.id, Array.from({ length: c.webhooks }, (_, k) => webhook(c.id, k, 'company'))])),
      companyUsers: Object.fromEntries(COMPANIES.map((c) => [c.id, Array.from({ length: c.users }, (_, k) => user(c.id, k, 'company'))])),
      companyCredentials: Object.fromEntries(COMPANIES.map((c) => [c.id, Array.from({ length: c.credentials }, (_, k) => credential(c.id, k, 'company'))])),
      merchantWebhooks: {},
      methods: {},
      merchantUsers: {},
      merchantCredentials: {},
      transactions: Array.from({ length: COUNTS.transactions }, (_, k) => transaction(k, DAY0 - 100 * DAY + k * 2 * HOUR)),
      transfers: Array.from({ length: COUNTS.transfers }, (_, k) => transfer(k, DAY0 - 100 * DAY + k * 3 * HOUR)),
    };
    for (let m = 0; m < COUNTS.merchants; m += 1) addMerchantParts(m); // eslint-disable-line no-use-before-define
  };
  // A merchant account's own lists: 2, 1 or no webhooks; payment methods
  // (130 for the first, on two pages); users for every tenth; an API
  // credential for every twentieth.
  const addMerchantParts = (m) => {
    const id = `SampleMerchant${pad(m, 3)}`;
    data.merchantWebhooks[id] = Array.from({ length: [2, 1, 0, 0][m % 4] }, (_, k) => webhook(id, k, 'merchant'));
    data.methods[id] = Array.from({ length: methodCount(m) }, (_, k) => paymentMethod(m, k));
    data.merchantUsers[id] = Array.from({ length: m % 10 === 0 ? 2 : 0 }, (_, k) => user(id, k, 'merchant'));
    data.merchantCredentials[id] = Array.from({ length: m % 20 === 0 ? 1 : 0 }, (_, k) => credential(id, k, 'merchant'));
  };
  build();

  const intParam = (req, name, def) => {
    if (!req.query.has(name)) return def;
    const v = Number(req.query.get(name));
    return Number.isInteger(v) && v > 0 ? v : null;
  };
  const strip = (o) => JSON.parse(JSON.stringify(o));

  // A page of a Management API list, with _links.
  const listPage = (req, rows, defSize, { noContent = false, bare = false } = {}) => {
    const size = intParam(req, 'pageSize', defSize);
    const number = intParam(req, 'pageNumber', 1);
    if (!size || size > 100) return problem(422, 'Invalid parameters', 'pageSize must be between 1 and 100', '702');
    if (!number) return problem(422, 'Invalid parameters', 'pageNumber must be 1 or more', '702');
    if (noContent && rows.length === 0) return { status: 204, text: '' };
    const page = strip(rows.slice((number - 1) * size, number * size));
    if (bare) return { json: { data: page } };
    const pagesTotal = Math.max(1, Math.ceil(rows.length / size));
    const at = (n) => link(`${req.path}?pageNumber=${n}&pageSize=${size}`);
    return { json: { _links: { first: at(1), last: at(pagesTotal), self: at(number), ...(number < pagesTotal ? { next: at(number + 1) } : {}), ...(number > 1 ? { prev: at(number - 1) } : {}) }, itemsTotal: rows.length, pagesTotal, data: page } };
  };

  const management = (req) => {
    const merchantLevel = req.headers['x-api-key'] === MERCHANT_KEY;
    if (req.headers['x-api-key'] !== API_KEY && !merchantLevel) return problem(401, 'Unauthorized', 'Not allowed', '00_401');
    calls += 1;
    if (calls === 7) return { status: 429, headers: { 'retry-after': '1' }, json: { type: 'https://docs.adyen.com/errors/too-many-requests', title: 'Too Many Requests', status: 429, detail: 'Rate limit exceeded', errorCode: '00_429' } };
    if (req.method !== 'GET') return problem(405, 'Method Not Allowed', 'Only GET here', '00_405');
    const p = req.path.replace(/^\/v3/, '');
    if (p === '/me') {
      return {
        json: merchantLevel
          ? { id: 'S2-MERCHANTCRED', username: `ws_100@Company.${COMPANIES[0].id}`, companyName: COMPANIES[0].name, active: true, roles: ['Management API—Account read'], allowedIpAddresses: [], clientKey: 'test_SAMPLEMERCHANTCLIENTKEY', allowedOrigins: [], _links: { self: link('/v3/me'), merchant: link('/v3/merchants/SampleMerchant001'), allowedOrigins: link('/v3/me/allowedOrigins') } }
          : { id: 'S2-6262224667', username: `ws@Company.${COMPANIES[0].id}`, companyName: COMPANIES[0].name, active: true, roles: ['Management API—Account read', 'Management API—Stores read', 'Management API—Terminal actions read', 'Management API—Webhooks read', 'Management API—Payment methods read', 'Management API—Users read and write', 'Management API—API credentials read and write'], allowedIpAddresses: [], clientKey: 'test_SAMPLECLIENTKEY0000EU', allowedOrigins: [], _links: { self: link('/v3/me'), company: link(`/v3/companies/${COMPANIES[0].id}`), allowedOrigins: link('/v3/me/allowedOrigins') } },
      };
    }
    if (p === '/companies') return merchantLevel ? problem(403, 'Forbidden', 'Not allowed to access companies', '00_403') : listPage(req, data.companies, 10);
    if (p === '/merchants') return listPage(req, merchantLevel ? data.merchants.slice(1, 3) : data.merchants, 10, { noContent: true });
    if (p === '/stores') return listPage(req, data.stores, 10);
    if (p === '/terminals') return listPage(req, data.terminals, 20);
    let m = p.match(/^\/companies\/([^/]+)\/(terminalActions|webhooks|users|apiCredentials)$/);
    if (m) {
      const id = decodeURIComponent(m[1]);
      if (!COMPANIES.some((c) => c.id === id)) return problem(404, 'Not Found', `Company ${id} not found`, '00_404');
      if (m[2] === 'terminalActions') return listPage(req, data.actions[id], 20, { bare: true });
      return listPage(req, { webhooks: data.companyWebhooks, users: data.companyUsers, apiCredentials: data.companyCredentials }[m[2]][id], 10);
    }
    m = p.match(/^\/merchants\/([^/]+)\/(webhooks|paymentMethodSettings|users|apiCredentials)$/);
    if (m) {
      const id = decodeURIComponent(m[1]);
      if (!data.methods[id]) return problem(404, 'Not Found', `Merchant ${id} not found`, '00_404');
      const rows = { webhooks: data.merchantWebhooks, paymentMethodSettings: data.methods, users: data.merchantUsers, apiCredentials: data.merchantCredentials }[m[2]][id];
      return listPage(req, rows, 10, { noContent: m[2] === 'webhooks' || m[2] === 'users' });
    }
    return problem(404, 'Not Found', 'No such resource', '00_404');
  };

  // GET /transactions and /transfers of the Transfers API.
  const transfersApi = (req) => {
    if (req.headers['x-api-key'] !== BP_KEY) return problem(401, 'Unauthorized', 'Not allowed', '00_401');
    const p = req.path.replace(/^\/btl\/v4/, '');
    const rows = { '/transactions': data.transactions, '/transfers': data.transfers }[p];
    if (!rows) return problem(404, 'Not Found', 'No such resource', '00_404');
    const timeOf = (r) => Date.parse(r.creationDate);
    if (req.query.get('balancePlatform') !== BALANCE_PLATFORM) return problem(422, 'Invalid parameters', 'Provide a balancePlatform, accountHolderId or balanceAccountId', '30_001');
    const since = Date.parse(req.query.get('createdSince'));
    const until = Date.parse(req.query.get('createdUntil'));
    if (Number.isNaN(since) || Number.isNaN(until)) return problem(422, 'Invalid parameters', 'createdSince and createdUntil are required', '30_002');
    if (p === '/transfers' && until - since > 183 * DAY) return problem(422, 'Invalid parameters', 'createdSince must be at most 6 months before createdUntil', '30_003');
    const limit = intParam(req, 'limit', 10);
    if (!limit || limit > 100) return problem(422, 'Invalid parameters', 'limit must be between 1 and 100', '30_004');
    let found = rows.filter((r) => timeOf(r) >= since && timeOf(r) <= until);
    if (req.query.get('sortOrder') === 'desc') found = found.slice().reverse();
    const offset = req.query.get('cursor') ? offsetOf(req.query.get('cursor')) : 0;
    const page = strip(found.slice(offset, offset + limit));
    const more = offset + limit < found.length;
    const next = new URL(`${TRANSFERS}${req.path}`);
    for (const k of ['balancePlatform', 'createdSince', 'createdUntil', 'sortOrder', 'limit']) if (req.query.has(k)) next.searchParams.set(k, req.query.get(k));
    next.searchParams.set('cursor', cursorOf(offset + limit));
    return { json: { _links: more ? { next: { href: next.toString() } } : {}, data: page } };
  };

  return {
    apiKey: API_KEY,
    merchantKey: MERCHANT_KEY,
    bpKey: BP_KEY,
    balancePlatform: BALANCE_PLATFORM,
    management,
    transfers: transfersApi,
    data: () => data,
    // A new merchant account (with its webhooks, payment methods, users and
    // credential), store and terminal, a store closed, a new company user;
    // six new transactions, one pending transaction booked, four new
    // transfers and one transfer refused.
    advance: () => {
      const now = Date.now();
      data.merchants.push(merchant(COUNTS.merchants));
      addMerchantParts(COUNTS.merchants);
      data.stores.push(store(COUNTS.stores));
      data.stores[5].status = 'closed';
      data.terminals.push(terminal(COUNTS.terminals));
      data.companyUsers[COMPANIES[0].id].push(user(COMPANIES[0].id, COMPANIES[0].users, 'company'));
      for (let k = 0; k < 6; k += 1) data.transactions.push(transaction(COUNTS.transactions + k, now - (6 - k) * 5 * MINUTE, 'pending'));
      data.transactions[COUNTS.transactions - 2].status = 'booked';
      for (let k = 0; k < 4; k += 1) data.transfers.push(transfer(COUNTS.transfers + k, now - (4 - k) * 5 * MINUTE, 'received'));
      const t = data.transfers[COUNTS.transfers - 3];
      t.status = 'refused';
      t.updatedAt = iso(now - MINUTE);
    },
  };
};

module.exports = { createAdyenApi, MANAGEMENT, TRANSFERS };
