'use strict';
// Recorded Squarespace Commerce and Profiles APIs (api.squarespace.com) for
// the tests, written by hand from Squarespace's developer reference
// (developers.squarespace.com), in the shape it documents. NOT captured from a
// real site: every record here is sample data made up for the tests.
//
// Bearer API key and a User-Agent header (without one, a 400); a wrong key is
// a 401 { type, subtype, message, details, contextId }. Lists answer
// { <things>: [...], pagination: { hasNextPage, nextPageCursor, nextPageUrl } },
// 50 to a page; the next page is asked for with the cursor alone. Orders and
// transactions need modifiedAfter and modifiedBefore together. Money is
// { currency, value: '12.50' }. One 429.

const ORIGIN = 'https://api.squarespace.com';
const KEY = 'sqsp-recorded-key-0000000001';
const T0 = Date.parse('2025-01-01T00:00:00Z');
const iso = (t) => new Date(t).toISOString().replace('.000Z', 'Z');
const usd = (cents) => ({ currency: 'USD', value: (cents / 100).toFixed(2) });

const createSquarespaceApi = () => {
  let calls = 0;
  const order = (k, made, changed = made) => ({ id: `o${String(k).padStart(5, '0')}`, orderNumber: String(1000 + k), createdOn: iso(made), modifiedOn: iso(changed), channel: 'web', testmode: k % 50 === 0, customerEmail: `buyer${k % 40}@example.com`, billingAddress: {}, shippingAddress: {}, fulfillmentStatus: k % 6 ? 'FULFILLED' : 'PENDING', lineItems: [{ id: `li${k}`, variantId: `v${k % 30}`, sku: `SKU-${k % 30}`, productName: `Product ${k % 15}`, quantity: 1 + (k % 3), unitPricePaid: usd(2500) }], subtotal: usd(2500 * (1 + (k % 3))), shippingTotal: usd(500), discountTotal: usd(0), taxTotal: usd(200), refundedTotal: usd(k % 30 ? 0 : 2500), grandTotal: usd(2500 * (1 + (k % 3)) + 700), channelName: 'Squarespace', externalOrderReference: null, priceTaxInterpretation: 'EXCLUSIVE' });
  const txn = (k, at) => ({ id: `tx${String(k).padStart(5, '0')}`, createdOn: iso(at), modifiedOn: iso(at), customerEmail: `buyer${k % 40}@example.com`, salesOrderId: `o${String(k).padStart(5, '0')}`, voided: k % 25 === 0, totalSales: usd(2500), totalNetSales: usd(2500), totalNetShipping: usd(500), totalTaxes: usd(200), total: usd(3200), totalNetPayment: usd(3100), payments: [{ id: `p${k}`, amount: usd(3200), processingFees: [], provider: 'STRIPE', paidOn: iso(at) }], salesLineItems: [], discounts: [], shippingLineItems: [], paymentGatewayError: null });
  const data = {
    orders: Array.from({ length: 180 }, (_, k) => order(k, T0 + k * 4 * 3600000)),
    transactions: Array.from({ length: 120 }, (_, k) => txn(k, T0 + k * 6 * 3600000)),
    products: Array.from({ length: 15 }, (_, k) => ({ id: `pr${k}`, type: k === 14 ? 'DIGITAL' : 'PHYSICAL', storePageId: 'sp1', name: `Product ${k}`, description: `<p>About ${k}</p>`, url: `https://shop.example.com/store/p/product-${k}`, urlSlug: `product-${k}`, tags: k % 2 ? ['sale'] : [], isVisible: k !== 13, variants: [{ id: `v${k}`, sku: `SKU-${k}`, pricing: { basePrice: usd(2500) } }, { id: `v${k + 15}`, sku: `SKU-${k + 15}`, pricing: { basePrice: usd(2700) } }], images: [], createdOn: iso(T0 - 86400000 * 30), modifiedOn: iso(T0) })),
    inventory: Array.from({ length: 30 }, (_, k) => ({ variantId: `v${k}`, sku: `SKU-${k}`, descriptor: `Product ${k % 15} [${k < 15 ? 'Small' : 'Large'}]`, isUnlimited: k === 14 || k === 29, quantity: k === 14 || k === 29 ? 0 : 100 - k })),
    profiles: Array.from({ length: 60 }, (_, k) => ({ id: `pf${k}`, firstName: `First${k}`, lastName: `Last${k}`, email: `buyer${k}@example.com`, hasAccount: k % 3 === 0, isCustomer: k < 40, createdOn: iso(T0 - 86400000 * (60 - k)), address: null, acceptsMarketing: k % 4 === 0, transactionsSummary: k < 40 ? { firstOrderSubmittedOn: iso(T0), totalOrderCount: 4, totalRevenue: usd(14000) } : null })),
  };
  const paths = { '/1.0/commerce/orders': ['orders', 'result'], '/1.0/commerce/transactions': ['transactions', 'documents'], '/1.1/commerce/products': ['products', 'products'], '/1.0/commerce/inventory': ['inventory', 'inventory'], '/1.0/profiles': ['profiles', 'profiles'] };
  const handler = (req) => {
    if (!req.headers['user-agent'] || !/RosettaInlet/.test(req.headers['user-agent'])) return { status: 400, json: { type: 'INVALID_REQUEST_ERROR', message: 'User-Agent header is required' } };
    if (req.headers.authorization !== `Bearer ${KEY}`) return { status: 401, json: { type: 'AUTHORIZATION_ERROR', subtype: null, message: 'Authorization header is invalid', details: null, contextId: 'CTX1' } };
    calls += 1;
    if (calls === 4) return { status: 429, headers: { 'retry-after': '1' }, json: { type: 'RATE_LIMITED', message: 'Too many requests' } };
    if (req.path === '/1.0/authorization/website') return { json: { id: 'site1', url: 'https://shop.example.com', siteTitle: 'Example Shop' } };
    const route = paths[req.path];
    if (!route) return { status: 404, json: { type: 'NOT_FOUND', message: 'Not found' } };
    const [name, key] = route;
    const cursor = req.query.get('cursor');
    let rows = data[name].slice();
    let from = 0;
    if (cursor) {
      if (req.query.get('modifiedAfter')) return { status: 400, json: { type: 'INVALID_REQUEST_ERROR', message: 'Cannot use cursor with other filters' } };
      const [after, before, at] = Buffer.from(cursor, 'base64').toString().split('|');
      if (after) rows = rows.filter((r) => r.modifiedOn > after && r.modifiedOn <= before);
      from = Number(at);
    } else if (name === 'orders' || name === 'transactions') {
      const after = req.query.get('modifiedAfter');
      const before = req.query.get('modifiedBefore');
      if (!after || !before) return { status: 400, json: { type: 'INVALID_REQUEST_ERROR', message: 'modifiedAfter and modifiedBefore must both be given' } };
      rows = rows.filter((r) => Date.parse(r.modifiedOn) > Date.parse(after) && Date.parse(r.modifiedOn) <= Date.parse(before));
    }
    rows.reverse();
    const page = rows.slice(from, from + 50);
    const more = from + 50 < rows.length;
    let next = null;
    if (more) {
      const after = req.query.get('modifiedAfter') ? iso(Date.parse(req.query.get('modifiedAfter'))) : '';
      const before = req.query.get('modifiedBefore') ? iso(Date.parse(req.query.get('modifiedBefore'))) : '';
      const prev = cursor ? Buffer.from(cursor, 'base64').toString().split('|') : [after, before];
      next = Buffer.from([prev[0], prev[1], from + 50].join('|')).toString('base64');
    }
    return { json: { [key]: page, pagination: { hasNextPage: more, nextPageCursor: next, nextPageUrl: next ? `${ORIGIN}${req.path}?cursor=${encodeURIComponent(next)}` : null } } };
  };
  return {
    key: KEY,
    handler,
    // Two new orders, an old order refunded, two new transactions.
    advance: () => {
      const now = Date.now();
      data.orders.push(order(180, now - 120000), order(181, now - 60000));
      data.orders[30] = { ...data.orders[30], refundedTotal: usd(9700), modifiedOn: iso(now - 30000) };
      data.transactions.push(txn(120, now - 90000), txn(121, now - 45000));
    },
  };
};

module.exports = { createSquarespaceApi, ORIGIN };
