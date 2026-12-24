'use strict';
// Recorded Zuora API (OAuth and the Object Query API) for the tests, written
// by hand from Zuora's own developer documentation (developer.zuora.com: the
// v1 API reference's Object Queries and OAuth sections, and the Object Query
// guides on filters, sorting and paging), in the shape it documents. NOT
// captured from a real tenant: every record here is sample data made up for
// the tests.
//
// https://<REST endpoint> (here the EU Production tenant, rest.eu.zuora.com).
// POST /oauth/token takes client_id, client_secret and
// grant_type=client_credentials as a form and answers { access_token,
// token_type: "bearer", expires_in, scope, jti }; a token is good for an
// hour. Zuora does not document the body of a refused sign-in, so a wrong
// client answers 401 { error, error_description } here, like other OAuth
// servers. GET /object-query/<object> with Authorization: Bearer answers
// { data: [...], nextPage } where nextPage, there only while more follow, is
// an opaque cursor sent back as cursor. pageSize is 1 to 99 (10 when not
// sent; anything else is a 400); filter[] is field.OP:value with EQ, NE,
// LT, GT, LE, GE, SW and IN, field names in any case, times as
// 2024-01-01T00:00:00Z; sort[] is one field with .ASC or .DESC. Invoice
// items and rate plan charges must be asked for with a filter[]. Times
// come as 2024-07-26T02:55:48Z, days as 2024-01-01, a payment's effective
// date as yyyy-mm-dd hh:mm:ss. Errors carry { reasons: [{ code, message }]
// } (the shape the reference documents). With Zuora-Entity-Ids set in the
// test config, every query must carry it. One 429 on the way.

const ORIGIN = 'https://rest.eu.zuora.com';
const CLIENT_ID = 'recorded-zuora-client-0b9c3e3a';
const CLIENT_SECRET = 'recorded-zuora-secret-5f1a7d0c9e2b4a68';
const ENTITY = '11e643f4-a3ee-8bad-b061-0025904c756d';
const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const START = Date.parse('2025-01-01T00:00:00Z');
// How many of each object, and how many of them were last updated before
// the start date (2025-01-01) of the test config.
const KINDS = {
  accounts: [260, 10],
  contacts: [400, 12],
  subscriptions: [320, 0],
  'rate-plans': [360, 0],
  'rate-plan-charges': [450, 0],
  products: [30, 5],
  'product-rate-plans': [90, 10],
  'product-rate-plan-charges': [180, 20],
  invoices: [1200, 100],
  'invoice-items': [2400, 200],
  'credit-memos': [120, 10],
  payments: [1000, 80],
  refunds: [60, 6],
  usages: [3000, 300],
};
const NEEDS_FILTER = new Set(['invoice-items', 'rate-plan-charges']);
const CODE = { accounts: '01', contacts: '02', subscriptions: '03', 'rate-plans': '04', 'rate-plan-charges': '05', products: '06', 'product-rate-plans': '07', 'product-rate-plan-charges': '08', invoices: '09', 'invoice-items': '10', 'credit-memos': '11', payments: '12', refunds: '13', usages: '14' };

const pad = (k, n) => String(k).padStart(n, '0');
// Zuora IDs are 32 hexadecimal digits.
const zid = (kind, k) => `8ad0${CODE[kind]}a1${pad(k, 24)}`;
// Times with whole seconds and a Z, as Zuora gives them.
const ts = (t) => new Date(Math.floor(t / 1000) * 1000).toISOString().replace('.000Z', 'Z');
const day = (t) => new Date(t).toISOString().slice(0, 10);
const reasons = (status, code, message) => ({ status, json: { success: false, processId: 'A1B2C3D4E5F6A7B8', reasons: [{ code, message }], requestId: '7a0b8c2e-0000-4000-8000-000000000000' } });
const cursorOf = (o, key) => Buffer.from(JSON.stringify({ o, key })).toString('base64url');
const cursorBack = (c) => {
  try {
    return JSON.parse(Buffer.from(c, 'base64url').toString());
  } catch (e) {
    return null;
  }
};

const createZuoraApi = () => {
  let data;
  let queries = 0;
  const tokens = new Set();
  let tokenCount = 0;
  // When record k of a kind was last updated: the first `old` of them on
  // days before the start date, the rest an hour apart after it.
  const updatedAt = (kind, k) => {
    const old = KINDS[kind][1];
    return k < old ? START - (old - k) * DAY : START + (k - old) * HOUR;
  };
  const audit = (kind, k, updated = updatedAt(kind, k)) => ({
    id: zid(kind, k),
    createdById: '2c93808457d787030157e031d8ae4a51',
    createdDate: ts(updated - 30 * DAY),
    updatedById: k % 3 ? '2c93808457d787030157e031d8ae4a51' : '2c93808457d787030157e031d8ae4a52',
    updatedDate: ts(updated),
  });
  const accountOf = (k) => k % 260;
  const currencies = ['EUR', 'USD', 'GBP'];

  const make = {
    accounts: (k, u) => ({
      ...audit('accounts', k, u),
      accountNumber: `A${pad(k + 1, 8)}`,
      name: `Customer ${k + 1} GmbH`,
      status: k % 25 === 0 ? 'Canceled' : k % 40 === 1 ? 'Draft' : 'Active',
      currency: currencies[k % 3],
      balance: (k % 7) * 125.5,
      creditBalance: k % 11 === 0 ? 50 : 0,
      totalInvoiceBalance: (k % 7) * 125.5,
      unappliedBalance: 0,
      totalDebitMemoBalance: 0,
      unappliedCreditMemoAmount: k % 11 === 0 ? 20 : 0,
      mrr: 99 + (k % 9) * 50,
      billCycleDay: 1 + (k % 28),
      bcdSettingOption: 'ManualSet',
      autoPay: k % 2 === 0,
      paymentTerm: k % 4 ? 'Net 30' : 'Due Upon Receipt',
      batch: `Batch${1 + (k % 5)}`,
      ...(k % 3 ? { crmId: `0015g00000${pad(k, 8)}` } : {}),
      ...(k > 0 && k % 20 === 0 ? { parentId: zid('accounts', 0) } : {}),
      billToId: zid('contacts', k),
      soldToId: zid('contacts', k + 260 < 400 ? k + 260 : k),
      defaultPaymentMethodId: `8ad0aa01a1${pad(k, 22)}`,
      invoiceTemplateId: '2c92c0f8571a3c3e01571b5d7a3e01b7',
      communicationProfileId: '2c92c0f9566d2a4f01568d4d1e2a6ac2',
      salesRepName: `Rep ${k % 6}`,
      ...(k % 5 === 0 ? { purchaseOrderNumber: `PO-${pad(k, 5)}` } : {}),
      lastInvoiceDate: day(START + (k % 30) * DAY),
      taxExemptStatus: k % 17 === 0 ? 'Yes' : 'No',
      notes: k % 9 === 0 ? 'Key account' : null,
    }),
    contacts: (k, u) => ({
      ...audit('contacts', k, u),
      accountId: zid('accounts', accountOf(k)),
      firstName: `First${k}`,
      lastName: `Last${k}`,
      workEmail: `contact${k}@example.com`,
      ...(k % 4 === 0 ? { personalEmail: `c${k}@example.net` } : {}),
      workPhone: `+49 30 5550${pad(k, 4)}`,
      address1: `${k + 1} Example Street`,
      city: ['Berlin', 'Munich', 'Hamburg', 'Paris'][k % 4],
      state: k % 4 === 3 ? 'Île-de-France' : null,
      postalCode: pad(10000 + k, 5),
      country: k % 4 === 3 ? 'France' : 'Germany',
      asBillTo: k < 260,
      asSoldTo: k >= 260 || k % 2 === 0,
      asShipTo: false,
    }),
    subscriptions: (k, u) => ({
      ...audit('subscriptions', k, u),
      name: `A-S${pad(k + 1, 8)}`,
      accountId: zid('accounts', accountOf(k)),
      invoiceOwnerId: zid('accounts', accountOf(k)),
      creatorAccountId: zid('accounts', accountOf(k)),
      status: k % 15 === 0 ? 'Cancelled' : k % 31 === 0 ? 'Suspended' : 'Active',
      version: 1,
      isLatestVersion: true,
      originalId: zid('subscriptions', k),
      termType: k % 5 === 0 ? 'EVERGREEN' : 'TERMED',
      autoRenew: k % 3 !== 0,
      initialTerm: k % 5 === 0 ? null : 12,
      initialTermPeriodType: 'Month',
      currentTerm: k % 5 === 0 ? null : 12,
      currentTermPeriodType: 'Month',
      renewalTerm: k % 5 === 0 ? null : 12,
      renewalTermPeriodType: 'Month',
      renewalSetting: 'RENEW_WITH_SPECIFIC_TERM',
      contractEffectiveDate: day(START - 200 * DAY + k * DAY),
      serviceActivationDate: day(START - 200 * DAY + k * DAY),
      contractAcceptanceDate: day(START - 200 * DAY + k * DAY),
      subscriptionStartDate: day(START - 200 * DAY + k * DAY),
      ...(k % 5 === 0 ? {} : { subscriptionEndDate: day(START + 165 * DAY + k * DAY), termStartDate: day(START - 200 * DAY + k * DAY), termEndDate: day(START + 165 * DAY + k * DAY) }),
      ...(k % 15 === 0 ? { cancelledDate: day(START + k * DAY), cancelReason: 'Customer request' } : {}),
      cMRR: 99 + (k % 9) * 50,
      currency: currencies[accountOf(k) % 3],
      orderId: `8ad0aa02a1${pad(k, 22)}`,
      isInvoiceSeparate: false,
    }),
    'rate-plans': (k, u) => ({
      ...audit('rate-plans', k, u),
      name: ['Starter', 'Growth', 'Enterprise'][k % 3],
      subscriptionId: zid('subscriptions', k % 320),
      productId: zid('products', k % 30),
      productRatePlanId: zid('product-rate-plans', k % 90),
      subscriptionRatePlanNumber: `SRP-${pad(k + 1, 8)}`,
      subscriptionOwnerId: zid('accounts', accountOf(k % 320)),
      invoiceOwnerId: zid('accounts', accountOf(k % 320)),
      ...(k >= 320 ? { amendmentId: `8ad0aa03a1${pad(k, 22)}`, amendmentType: 'NewProduct' } : {}),
      reverted: false,
    }),
    'rate-plan-charges': (k, u) => ({
      ...audit('rate-plan-charges', k, u),
      ratePlanId: zid('rate-plans', k % 360),
      subscriptionId: zid('subscriptions', (k % 360) % 320),
      productRatePlanChargeId: zid('product-rate-plan-charges', k % 180),
      chargeNumber: `C-${pad(k + 1, 8)}`,
      name: k % 3 === 2 ? 'API calls' : 'Platform fee',
      chargeType: k % 3 === 2 ? 'Usage' : k % 10 === 0 ? 'OneTime' : 'Recurring',
      chargeModel: k % 3 === 2 ? 'Tiered Pricing' : 'Flat Fee Pricing',
      billingPeriod: k % 3 === 2 ? 'Month' : k % 4 ? 'Month' : 'Annual',
      billingTiming: 'IN_ADVANCE',
      triggerEvent: 'ContractEffective',
      uOM: k % 3 === 2 ? 'Calls' : 'Each',
      quantity: k % 3 === 2 ? null : 1 + (k % 4),
      salesPrice: k % 3 === 2 ? null : 99 + (k % 9) * 50,
      mRR: 99 + (k % 9) * 50,
      tCV: (99 + (k % 9) * 50) * 12,
      dMRC: 99 + (k % 9) * 50,
      dTCV: (99 + (k % 9) * 50) * 12,
      segment: 1,
      version: 1,
      isLastSegment: true,
      billCycleDay: 1 + (k % 28),
      effectiveStartDate: day(START - 200 * DAY + (k % 320) * DAY),
      effectiveEndDate: day(START + 165 * DAY + (k % 320) * DAY),
      chargedThroughDate: day(START + 30 * DAY),
      endDateCondition: 'Subscription_End',
      isPrepaid: false,
      isProcessed: k % 3 !== 2,
      originalId: zid('rate-plan-charges', k),
    }),
    products: (k, u) => ({
      ...audit('products', k, u),
      name: `Product ${k + 1}`,
      sKU: `SKU-${pad(k + 1, 8)}`,
      productNumber: `PC-${pad(k + 1, 8)}`,
      category: k % 4 === 0 ? 'Add On Services' : 'Base Products',
      description: k % 2 ? `The ${k + 1}th product` : null,
      effectiveStartDate: '2020-01-01',
      effectiveEndDate: k === 7 ? '2025-06-30' : '2099-12-31',
      allowFeatureChanges: k % 5 === 0,
    }),
    'product-rate-plans': (k, u) => ({
      ...audit('product-rate-plans', k, u),
      productId: zid('products', k % 30),
      name: ['Starter', 'Growth', 'Enterprise'][k % 3],
      description: `${['Starter', 'Growth', 'Enterprise'][k % 3]} plan of product ${(k % 30) + 1}`,
      productRatePlanNumber: `PRP-${pad(k + 1, 8)}`,
      ...(k % 6 === 0 ? { grade: 1 + (k % 3) } : {}),
      effectiveStartDate: '2020-01-01',
      effectiveEndDate: '2099-12-31',
    }),
    'product-rate-plan-charges': (k, u) => ({
      ...audit('product-rate-plan-charges', k, u),
      productRatePlanId: zid('product-rate-plans', k % 90),
      productRatePlanChargeNumber: `PRPC-${pad(k + 1, 8)}`,
      name: k % 2 ? 'API calls' : 'Platform fee',
      description: null,
      chargeType: k % 2 ? 'Usage' : 'Recurring',
      chargeModel: k % 2 ? 'Tiered Pricing' : 'Flat Fee Pricing',
      billingPeriod: 'Month',
      billingTiming: 'IN_ADVANCE',
      triggerEvent: 'ContractEffective',
      uOM: k % 2 ? 'Calls' : 'Each',
      defaultQuantity: k % 2 ? null : 1,
      taxable: k % 3 !== 0,
    }),
    invoices: (k, u) => ({
      ...audit('invoices', k, u),
      invoiceNumber: `INV${pad(k + 1, 8)}`,
      accountId: zid('accounts', accountOf(k)),
      status: k % 50 === 49 ? 'Draft' : 'Posted',
      invoiceDate: day((u ?? updatedAt('invoices', k))),
      dueDate: day((u ?? updatedAt('invoices', k)) + 30 * DAY),
      targetDate: day((u ?? updatedAt('invoices', k))),
      ...(k % 50 === 49 ? {} : { postedDate: ts((u ?? updatedAt('invoices', k)) - MINUTE), postedBy: '2c93808457d787030157e031d8ae4a51' }),
      currency: currencies[accountOf(k) % 3],
      amount: 119 + (k % 9) * 59.5,
      amountWithoutTax: 100 + (k % 9) * 50,
      taxAmount: 19 + (k % 9) * 9.5,
      balance: k % 4 === 0 ? 119 + (k % 9) * 59.5 : 0,
      paymentAmount: k % 4 === 0 ? 0 : 119 + (k % 9) * 59.5,
      refundAmount: 0,
      creditMemoAmount: 0,
      adjustmentAmount: 0,
      source: k % 10 === 0 ? 'API' : 'BillRun',
      sourceType: 'Subscription',
      sourceId: k % 10 === 0 ? null : `BR-${pad(Math.floor(k / 40) + 1, 8)}`,
      reversed: false,
      autoPay: k % 2 === 0,
      includesOneTime: k % 10 === 0,
      includesRecurring: true,
      includesUsage: k % 3 === 2,
      billToContactId: zid('contacts', accountOf(k)),
      soldToContactId: zid('contacts', accountOf(k)),
      taxStatus: 'Complete',
      paymentTerm: 'Net 30',
      comments: k % 13 === 0 ? 'Thank you for your business' : null,
    }),
    'invoice-items': (k, u) => ({
      ...audit('invoice-items', k, u),
      invoiceId: zid('invoices', Math.floor(k / 2)),
      accountId: zid('accounts', accountOf(Math.floor(k / 2))),
      subscriptionId: zid('subscriptions', k % 320),
      subscriptionNumber: `A-S${pad((k % 320) + 1, 8)}`,
      ratePlanChargeId: zid('rate-plan-charges', k % 450),
      ratePlanId: zid('rate-plans', (k % 450) % 360),
      productId: zid('products', k % 30),
      productRatePlanId: zid('product-rate-plans', k % 90),
      productRatePlanChargeId: zid('product-rate-plan-charges', k % 180),
      chargeName: k % 2 ? 'API calls' : 'Platform fee',
      chargeNumber: `C-${pad((k % 450) + 1, 8)}`,
      chargeDate: ts((u ?? updatedAt('invoice-items', k)) - 2 * MINUTE),
      processingType: '0',
      quantity: k % 2 ? 1000 + k : 1,
      unitPrice: k % 2 ? 0.01 : 100,
      chargeAmount: k % 2 ? (1000 + k) * 0.01 : 100,
      taxAmount: k % 2 ? 0 : 19,
      taxMode: 'TaxExclusive',
      ...(k % 25 === 0 ? { discountAmount: 10 } : {}),
      balance: 0,
      serviceStartDate: day(START + (k % 12) * 30 * DAY),
      serviceEndDate: day(START + (k % 12) * 30 * DAY + 29 * DAY),
      uOM: k % 2 ? 'Calls' : 'Each',
      sKU: `SKU-${pad((k % 30) + 1, 8)}`,
      accountingCode: k % 2 ? 'Usage Revenue' : 'Subscription Revenue',
      description: null,
    }),
    'credit-memos': (k, u) => ({
      ...audit('credit-memos', k, u),
      memoNumber: `CM${pad(k + 1, 8)}`,
      accountId: zid('accounts', accountOf(k * 2)),
      invoiceId: zid('invoices', k * 10),
      status: k % 8 === 0 ? 'Draft' : 'Posted',
      memoDate: day((u ?? updatedAt('credit-memos', k))),
      targetDate: day((u ?? updatedAt('credit-memos', k))),
      ...(k % 8 === 0 ? {} : { postedOn: ts((u ?? updatedAt('credit-memos', k)) - MINUTE) }),
      currency: currencies[accountOf(k * 2) % 3],
      totalAmount: 23.8,
      totalAmountWithoutTax: 20,
      taxAmount: 3.8,
      appliedAmount: k % 2 ? 23.8 : 0,
      refundAmount: 0,
      balance: k % 2 ? 0 : 23.8,
      reasonCode: k % 3 ? 'Correcting invoice error' : 'Standard Adjustment',
      source: 'API',
      sourceType: 'Invoice',
      sourceId: `INV${pad(k * 10 + 1, 8)}`,
      reversed: false,
      comment: null,
    }),
    payments: (k, u) => ({
      ...audit('payments', k, u),
      paymentNumber: `P-${pad(k + 1, 8)}`,
      accountId: zid('accounts', accountOf(k)),
      amount: 119 + (k % 9) * 59.5,
      appliedAmount: k % 20 === 0 ? 0 : 119 + (k % 9) * 59.5,
      unappliedAmount: k % 20 === 0 ? 119 + (k % 9) * 59.5 : 0,
      refundAmount: k % 50 === 0 ? 50 : 0,
      currency: currencies[accountOf(k) % 3],
      status: k % 30 === 29 ? 'Error' : 'Processed',
      type: k % 3 ? 'Electronic' : 'External',
      // As Zuora documents it: yyyy-mm-dd hh:mm:ss.
      effectiveDate: `${day((u ?? updatedAt('payments', k)))} 00:00:00`,
      ...(k % 3 ? { paymentMethodId: `8ad0aa01a1${pad(accountOf(k), 22)}`, gateway: 'Stripe EU', gatewayState: k % 30 === 29 ? 'FailedToSettle' : 'Settled', gatewayResponse: k % 30 === 29 ? 'Your card was declined.' : 'Approved', gatewayResponseCode: k % 30 === 29 ? 'card_declined' : 'approved', referenceId: `ch_${pad(k, 20)}` } : {}),
      source: k % 3 ? 'PaymentRun' : 'Manually',
      sourceName: k % 3 ? `PR-${pad(Math.floor(k / 50) + 1, 8)}` : null,
      comment: k % 3 ? null : 'Bank transfer',
    }),
    refunds: (k, u) => ({
      ...audit('refunds', k, u),
      refundNumber: `R-${pad(k + 1, 8)}`,
      accountId: zid('accounts', accountOf(k * 4)),
      amount: 50,
      currency: currencies[accountOf(k * 4) % 3],
      status: 'Processed',
      type: k % 2 ? 'Electronic' : 'External',
      methodType: k % 2 ? 'CreditCard' : 'Check',
      refundDate: day((u ?? updatedAt('refunds', k))),
      reasonCode: 'Standard Refund',
      sourceType: k % 3 ? 'Payment' : 'CreditMemo',
      ...(k % 2 ? { paymentMethodId: `8ad0aa01a1${pad(accountOf(k * 4), 22)}`, gateway: 'Stripe EU', gatewayState: 'Settled', referenceID: `re_${pad(k, 20)}` } : {}),
      comment: null,
    }),
    usages: (k, u) => ({
      ...audit('usages', k, u),
      accountId: zid('accounts', accountOf(k)),
      accountNumber: `A${pad(accountOf(k) + 1, 8)}`,
      subscriptionId: zid('subscriptions', k % 320),
      ratePlanChargeId: zid('rate-plan-charges', ((k % 150) * 3) + 2),
      productRatePlanChargeId: zid('product-rate-plan-charges', ((k % 90) * 2) + 1),
      quantity: 100 + (k % 900),
      uOM: 'Calls',
      startDateTime: ts((u ?? updatedAt('usages', k)) - DAY),
      endDateTime: ts((u ?? updatedAt('usages', k)) - 1000),
      submissionDateTime: ts((u ?? updatedAt('usages', k))),
      rbeStatus: k % 10 === 0 ? 'Pending' : 'Processed',
      sourceType: k % 4 ? 'API' : 'Import',
      description: null,
      uniqueKey: `usage-${pad(k, 6)}`,
      ...(k % 4 ? {} : { importId: `8ad0aa04a1${pad(Math.floor(k / 100), 22)}`, fileName: `usage-${Math.floor(k / 100)}.csv` }),
    }),
  };

  data = Object.fromEntries(Object.entries(KINDS).map(([kind, [count]]) => [kind, Array.from({ length: count }, (_, k) => make[kind](k))]));

  const field = (record, name) => {
    const key = Object.keys(record).find((x) => x.toLowerCase() === name.toLowerCase());
    return key === undefined ? undefined : record[key];
  };
  const compare = (a, b) => {
    if (typeof a === 'string' && typeof b === 'string' && /^\d{4}-\d\d-\d\d/.test(a) && /^\d{4}-\d\d-\d\d/.test(b)) return Date.parse(a) - Date.parse(b);
    if (typeof a === 'number') return a - Number(b);
    return String(a).localeCompare(String(b));
  };
  const OPS = {
    EQ: (v, x) => (x === 'null' ? v === undefined || v === null : v !== undefined && v !== null && compare(v, x) === 0),
    NE: (v, x) => (x === 'null' ? v !== undefined && v !== null : v === undefined || v === null || compare(v, x) !== 0),
    LT: (v, x) => v != null && compare(v, x) < 0,
    LE: (v, x) => v != null && compare(v, x) <= 0,
    GT: (v, x) => v != null && compare(v, x) > 0,
    GE: (v, x) => v != null && compare(v, x) >= 0,
    SW: (v, x) => typeof v === 'string' && v.startsWith(x),
    IN: (v, x) => x.replace(/^\[|\]$/g, '').split(',').some((y) => v != null && compare(v, y) === 0),
  };

  const token = (req) => {
    if (req.method !== 'POST') return reasons(405, 90000005, 'Method not allowed');
    const body = req.body || {};
    if (req.headers.authorization) return { status: 400, json: { error: 'invalid_request', error_description: 'Do not send an Authorization header to /oauth/token' } };
    if (body.grant_type !== 'client_credentials') return { status: 400, json: { error: 'unsupported_grant_type', error_description: 'Unsupported grant type' } };
    if (body.client_id !== CLIENT_ID || body.client_secret !== CLIENT_SECRET) return { status: 401, json: { error: 'invalid_client', error_description: 'Bad client credentials' } };
    tokenCount += 1;
    const t = `recorded-zuora-token-${pad(tokenCount, 4)}`;
    tokens.add(t);
    return { json: { access_token: t, token_type: 'bearer', expires_in: 3599, scope: 'user.2c93808457d787030157e031d8ae4a51 entity.1a2b7a37-3e7d-4cb3-b0e2-883de9e766cc service.billing.read tenant.12345', jti: `jti-${pad(tokenCount, 8)}` } };
  };

  const query = (req, kind, withEntity) => {
    if (req.method !== 'GET') return reasons(405, 90000005, 'Method not allowed');
    const auth = String(req.headers.authorization || '');
    if (!auth.startsWith('Bearer ') || !tokens.has(auth.slice(7))) return { status: 401, json: { message: 'Authentication error' } };
    if (withEntity && req.headers['zuora-entity-ids'] !== ENTITY) return reasons(400, 50000040, 'The Zuora-Entity-Ids header is needed: this token is valid for more than one entity');
    queries += 1;
    if (queries === 7) return { status: 429, headers: { 'retry-after': '1', 'ratelimit-limit': '50', 'ratelimit-remaining': '0', 'ratelimit-reset': '1' }, json: { message: 'You have exceeded the limit of concurrent requests' } };
    if (!data[kind]) return reasons(404, 50000020, `Unknown object ${kind}`);
    let size = 10;
    if (req.query.has('pageSize')) {
      size = Number(req.query.get('pageSize'));
      if (!Number.isInteger(size) || size < 1 || size > 99) return reasons(400, 50000040, 'pageSize must be between 1 and 99');
    }
    const filters = req.query.getAll('filter[]');
    if (NEEDS_FILTER.has(kind) && !filters.length) return reasons(400, 50000040, `A filter[] is required to query ${kind}`);
    let rows = data[kind];
    for (const f of filters) {
      const m = /^([A-Za-z0-9_]+)\.(EQ|NE|LT|GT|LE|GE|SW|IN):(.*)$/.exec(f);
      if (!m) return reasons(400, 50000040, `Invalid filter ${f}`);
      const [, name, op, value] = m;
      if (/^\d{4}-\d\d-\d\dT/.test(value) && !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?Z$/.test(value)) return reasons(400, 50000040, `Invalid date-time ${value}`);
      rows = rows.filter((r) => OPS[op](field(r, name), value));
    }
    const sorts = req.query.getAll('sort[]');
    if (sorts.length > 1) return reasons(400, 50000040, 'Only one sort[] field is supported');
    const [sortField, dir] = sorts.length ? sorts[0].split('.') : ['id', 'ASC'];
    if (!['ASC', 'DESC'].includes(String(dir).toUpperCase())) return reasons(400, 50000040, `Invalid sort ${sorts[0]}`);
    rows = rows.slice().sort((a, b) => compare(field(a, sortField), field(b, sortField)) || a.id.localeCompare(b.id));
    if (String(dir).toUpperCase() === 'DESC') rows.reverse();
    // The cursor holds where the next page starts, for this query only.
    const key = JSON.stringify([kind, filters, sorts]);
    let offset = 0;
    if (req.query.has('cursor')) {
      const c = cursorBack(req.query.get('cursor'));
      if (!c || c.key !== key) return reasons(400, 50000040, 'Invalid cursor');
      offset = c.o;
    }
    const page = rows.slice(offset, offset + size);
    return { json: offset + size < rows.length ? { nextPage: cursorOf(offset + size, key), data: page } : { data: page } };
  };

  const handler = (req) => {
    if (req.path === '/oauth/token') return token(req);
    const m = /^\/object-query\/([a-z-]+)$/.exec(req.path);
    if (m) return query(req, m[1], handler.entity);
    return reasons(404, 50000020, 'Not found');
  };
  handler.entity = false;

  return {
    clientId: CLIENT_ID,
    clientSecret: CLIENT_SECRET,
    entity: ENTITY,
    origin: ORIGIN,
    handler,
    // Ask for the Zuora-Entity-Ids header on every query (Multi-entity).
    needEntity: () => {
      handler.entity = true;
    },
    data: () => data,
    tokensIssued: () => tokenCount,
    // A changed account and a new one; a new contact; a new version of a
    // subscription (the old version is no longer the latest); a new rate
    // plan and two new charges; a changed catalog charge; three new invoices
    // and one changed (paid); six new invoice items; a new credit memo; four
    // new payments; ten new usage records.
    advance: () => {
      const now = Date.now();
      const touch = (kind, k, changes, at) => {
        const r = data[kind][k];
        Object.assign(r, changes, { updatedDate: ts(at) });
      };
      touch('accounts', 5, { balance: 0, totalInvoiceBalance: 0, status: 'Active' }, now - 10 * MINUTE);
      data.accounts.push(make.accounts(260, now - HOUR));
      data.contacts.push(make.contacts(400, now - HOUR));
      touch('subscriptions', 12, { isLatestVersion: false }, now - 20 * MINUTE);
      data.subscriptions.push({ ...make.subscriptions(12, now - 20 * MINUTE), id: zid('subscriptions', 320), version: 2, previousSubscriptionId: zid('subscriptions', 12), cMRR: 499 });
      data['rate-plans'].push(make['rate-plans'](360, now - 20 * MINUTE));
      data['rate-plan-charges'].push(make['rate-plan-charges'](450, now - 20 * MINUTE), make['rate-plan-charges'](451, now - 20 * MINUTE));
      touch('product-rate-plan-charges', 3, { description: 'Now with a description' }, now - 2 * HOUR);
      for (let k = 0; k < 3; k += 1) data.invoices.push(make.invoices(1200 + k, now - (3 - k) * 10 * MINUTE));
      touch('invoices', 400, { balance: 0, paymentAmount: 357 }, now - 5 * MINUTE);
      for (let k = 0; k < 6; k += 1) data['invoice-items'].push(make['invoice-items'](2400 + k, now - (6 - k) * 5 * MINUTE));
      data['credit-memos'].push(make['credit-memos'](120, now - 30 * MINUTE));
      for (let k = 0; k < 4; k += 1) data.payments.push(make.payments(1000 + k, now - (4 - k) * 5 * MINUTE));
      for (let k = 0; k < 10; k += 1) data.usages.push(make.usages(3000 + k, now - (10 - k) * MINUTE));
    },
  };
};

module.exports = { createZuoraApi, ORIGIN };
