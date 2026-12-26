'use strict';
// Recorded Ecwid REST API (v3) for the tests, written by hand in the shape of
// Ecwid's API reference (api-docs.ecwid.com); NOT captured from a real store.
// Every name in it is made up.
//
// Bearer secret token on https://app.ecwid.com/api/v3/{storeId}. Lists answer
// { total, count, offset, limit, items } and take offset and limit (at most
// 100); orders and products take updatedFrom (seconds). Errors are
// { errorMessage, errorCode }; one 429.

const ORIGIN = 'https://app.ecwid.com';
const TOKEN = 'secret_recorded';
const STORE = '1003';
const HOUR = 3600000;
const unix = (t) => Math.floor(t / 1000);

const createEcwidApi = () => {
  let calls = 0;
  const T0 = Date.now() - 30 * 24 * HOUR;
  const orders = [];
  const addOrder = (k, t) => orders.push({ id: `ORD${k}`, orderNumber: 1000 + k, email: `buyer${k % 50}@shop.example`, customerId: 500 + (k % 50), paymentStatus: k % 7 ? 'PAID' : 'AWAITING_PAYMENT', fulfillmentStatus: 'SHIPPED', paymentMethod: 'Card', total: 24.5, subtotal: 20, tax: 4.5, couponDiscount: 0, items: [{ productId: 77, sku: 'MUG', quantity: 1, price: 20 }], shippingPerson: { name: 'Buyer', city: 'Skopje' }, createTimestamp: unix(t), updateTimestamp: unix(t) });
  for (let k = 0; k < 130; k += 1) addOrder(k, T0 + 2 * k * HOUR);
  const products = Array.from({ length: 4 }, (_, k) => ({ id: 77 + k, sku: `SKU${k}`, name: `Mug ${k}`, price: 20, quantity: 5, unlimited: k === 3, inStock: true, enabled: true, categoryIds: [9], createTimestamp: unix(T0), updateTimestamp: unix(T0 + 2 * k * HOUR) }));
  const customers = Array.from({ length: 50 }, (_, k) => ({ id: 500 + k, email: `buyer${k}@shop.example`, name: `Buyer ${k}`, customerGroupId: 0, customerGroupName: 'General', totalOrderCount: 2, acceptMarketing: k % 2 === 0, registered: '2026-01-01 10:00:00 +0000', updated: '2026-02-01 10:00:00 +0000' }));
  const categories = [{ id: 9, parentId: null, name: 'Kitchen', orderBy: 10, enabled: true, productCount: 4 }];
  const coupons = [{ id: 1, name: 'Ten off', code: 'TEN', discountType: 'PERCENT', status: 'ACTIVE', discount: 10, launchDate: '2026-01-01 00:00:00 +0000', expirationDate: null, orderCount: 3 }];
  const handler = (req) => {
    if (req.headers.authorization !== `Bearer ${TOKEN}`) return { status: 403, json: { errorMessage: 'Invalid access token', errorCode: 'ACCESS_DENIED' } };
    calls += 1;
    if (calls === 3) return { status: 429, headers: { 'retry-after': '1' }, json: { errorMessage: 'Too many requests' } };
    const base = `/api/v3/${STORE}`;
    if (req.path === `${base}/profile`) return { json: { generalInfo: { storeId: Number(STORE), storeUrl: 'https://shop.example' } } };
    let rows = { [`${base}/orders`]: orders, [`${base}/products`]: products, [`${base}/customers`]: customers, [`${base}/categories`]: categories, [`${base}/discount_coupons`]: coupons }[req.path];
    if (!rows) return { status: 404, json: { errorMessage: 'Not found' } };
    const from = req.query.get('updatedFrom');
    if (from) rows = rows.filter((r) => r.updateTimestamp >= Number(from));
    const limit = Math.min(Number(req.query.get('limit') || 100), 100);
    const offset = Number(req.query.get('offset') || 0);
    const items = rows.slice(offset, offset + limit);
    return { json: { total: rows.length, count: items.length, offset, limit, items } };
  };
  return { token: TOKEN, store: STORE, handler, advance: () => addOrder(130, Date.now() - 1000) };
};

module.exports = { createEcwidApi, ORIGIN };
