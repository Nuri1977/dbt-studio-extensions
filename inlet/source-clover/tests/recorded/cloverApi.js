'use strict';
// Recorded Clover REST API (api.clover.com/v3) for the tests, written by hand
// from Clover's API reference (docs.clover.com/reference), in the shape it
// documents. NOT captured from a real merchant: every record here is sample
// data made up for the tests.
//
// Bearer API token; a wrong one is a 401 { message }. Lists answer
// { elements: [...], href } and take limit (at most 1000), offset, expand and
// filter (such as modifiedTime>=<ms>). Times are epoch milliseconds; money is
// in cents. One 429.

const ORIGIN = 'https://api.clover.com';
const MID = 'MID0000ABC123';
const TOKEN = 'clover-recorded-token-00000001';
const T0 = Date.parse('2025-01-01T00:00:00Z');
const H = 3600000;

const createCloverApi = () => {
  let calls = 0;
  const order = (k, made, changed = made) => ({ id: `ORD${String(k).padStart(6, '0')}`, currency: 'USD', employee: { id: `EMP${k % 5}` }, total: 1000 + k * 5, title: '', note: k % 20 ? null : 'Extra napkins', paymentState: k % 15 ? 'PAID' : 'OPEN', state: k % 15 ? 'locked' : 'open', manualTransaction: false, testMode: false, customers: k % 4 ? undefined : { elements: [{ id: `CUS${k % 40}` }] }, lineItems: { elements: [{ id: `LI${k}`, name: `Item ${k % 45}`, price: 1000 + k * 5, item: { id: `ITM${k % 45}` } }] }, createdTime: made, clientCreatedTime: made - 1000, modifiedTime: changed });
  const payment = (k, at) => ({ id: `PAY${String(k).padStart(6, '0')}`, order: { id: `ORD${String(k).padStart(6, '0')}` }, device: { id: 'DEV1' }, tender: { id: 'TND1', label: k % 3 ? 'Credit Card' : 'Cash' }, amount: 1000 + k * 5, tipAmount: k % 2 ? 150 : 0, taxAmount: 80, cashbackAmount: 0, result: k % 40 === 39 ? 'FAIL' : 'SUCCESS', employee: { id: `EMP${k % 5}` }, cardTransaction: k % 3 ? { cardType: 'VISA', last4: '1111' } : undefined, createdTime: at, modifiedTime: at });
  const customer = (k, at) => ({ id: `CUS${k}`, firstName: `First${k}`, lastName: `Last${k}`, marketingAllowed: k % 2 === 0, customerSince: at, emailAddresses: { elements: [{ id: `EM${k}`, emailAddress: `guest${k}@example.com` }] }, modifiedTime: at });
  const data = {
    orders: Array.from({ length: 250 }, (_, k) => order(k, T0 + k * 3 * H)),
    payments: Array.from({ length: 200 }, (_, k) => payment(k, T0 + k * 3 * H + 60000)),
    refunds: Array.from({ length: 10 }, (_, k) => ({ id: `REF${k}`, payment: { id: `PAY${String(k * 20).padStart(6, '0')}` }, orderRef: { id: `ORD${String(k * 20).padStart(6, '0')}` }, amount: 500, taxAmount: 40, tipAmount: 0, employee: { id: 'EMP0' }, createdTime: T0 + k * 60 * H })),
    customers: Array.from({ length: 40 }, (_, k) => customer(k, T0 + k * 24 * H)),
    items: Array.from({ length: 45 }, (_, k) => ({ id: `ITM${k}`, hidden: k === 44, name: `Item ${k}`, alternateName: '', code: `0000${k}`, sku: `SKU${k}`, price: 1000 + k * 25, priceType: k === 43 ? 'VARIABLE' : 'FIXED', defaultTaxRates: true, unitName: null, cost: 400, isRevenue: true, categories: { elements: [{ id: `CAT${k % 6}`, name: `Category ${k % 6}` }] }, modifiedTime: T0 })),
    categories: Array.from({ length: 6 }, (_, k) => ({ id: `CAT${k}`, name: `Category ${k}`, sortOrder: k })),
    employees: Array.from({ length: 5 }, (_, k) => ({ id: `EMP${k}`, name: `Staff ${k}`, nickname: `S${k}`, role: k ? 'EMPLOYEE' : 'ADMIN', isOwner: k === 0, email: `staff${k}@example.com`, deletedTime: k === 4 ? T0 : undefined })),
  };
  const handler = (req) => {
    if (req.headers.authorization !== `Bearer ${TOKEN}`) return { status: 401, json: { message: '401 Unauthorized' } };
    calls += 1;
    if (calls === 5) return { status: 429, headers: { 'retry-after': '1' }, json: { message: 'Too Many Requests' } };
    const base = `/v3/merchants/${MID}`;
    if (!req.path.startsWith(base)) return { status: 404, json: { message: 'Not Found' } };
    const p = req.path.slice(base.length).replace(/^\//, '');
    if (p === '') return { json: { id: MID, name: 'Corner Cafe', href: `${ORIGIN}${base}` } };
    if (!data[p]) return { status: 404, json: { message: 'Not Found' } };
    const limit = Number(req.query.get('limit') ?? 100);
    if (!(limit >= 1 && limit <= 1000)) return { status: 400, json: { message: 'limit must be between 1 and 1000' } };
    const offset = Number(req.query.get('offset') ?? 0);
    let rows = data[p].slice();
    const f = /^modifiedTime>=(\d+)$/.exec(req.query.get('filter') || '');
    if (req.query.get('filter') && !f) return { status: 400, json: { message: 'Invalid filter' } };
    if (f) rows = rows.filter((r) => r.modifiedTime >= Number(f[1]));
    rows.sort((a, b) => (b.createdTime ?? b.customerSince ?? 0) - (a.createdTime ?? a.customerSince ?? 0));
    const expand = (req.query.get('expand') || '').split(',');
    const out = rows.slice(offset, offset + limit).map((r) => {
      const c = { ...r };
      ['lineItems', 'emailAddresses', 'categories'].forEach((key) => { if (!expand.includes(key)) delete c[key]; });
      return c;
    });
    return { json: { elements: out, href: `${ORIGIN}${req.path}?limit=${limit}` } };
  };
  return {
    mid: MID,
    token: TOKEN,
    handler,
    // Two new orders and payments, an old order paid, a new customer, a refund.
    advance: () => {
      const now = Date.now();
      data.orders.push(order(250, now - 120000), order(251, now - 60000));
      data.orders[15] = { ...data.orders[15], paymentState: 'PAID', state: 'locked', modifiedTime: now - 30000 };
      data.payments.push(payment(250, now - 110000), payment(251, now - 50000));
      data.customers.push(customer(40, now - 10000));
      data.refunds.push({ ...data.refunds[0], id: 'REF10', createdTime: now });
    },
  };
};

module.exports = { createCloverApi, ORIGIN };
