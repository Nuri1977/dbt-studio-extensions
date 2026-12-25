'use strict';
// Recorded Omnisend REST API v3 (api.omnisend.com/v3) for the tests, written
// by hand from Omnisend's API reference (api-docs.omnisend.com), in the shape
// it documents. NOT captured from a real store: every record here is sample
// data made up for the tests.
//
// The key goes in X-API-KEY; a wrong one is a 401 { error }. Lists answer
// { <things>: [...], paging: { previous, next, limit, offset } } and take
// limit (at most 250) and offset; next is a full URL, or null on the last
// page. Money is in cents. One 429.

const ORIGIN = 'https://api.omnisend.com';
const KEY = 'recorded-omnisend-key-000001';
const DAY = 86400000;
const T0 = Date.parse('2025-01-01T00:00:00Z');
const iso = (t) => new Date(t).toISOString().replace('.000Z', 'Z');
const STATUSES = ['subscribed', 'subscribed', 'nonSubscribed', 'unsubscribed'];

const createOmnisendApi = () => {
  let data;
  let calls = 0;
  const contact = (k, at = T0 + k * 3600000) => ({ contactID: `5d5be5635c3762bd644e947${k}`, email: `shopper${k}@example.com`, phone: k % 3 ? [] : [`+38970000${String(k).padStart(3, '0')}`], firstName: `Shopper${k}`, lastName: 'Example', status: STATUSES[k % 4], country: 'North Macedonia', countryCode: 'MK', city: 'Skopje', gender: k % 2 ? 'f' : 'm', birthdate: k % 5 ? null : '1990-05-17', tags: k % 2 ? ['vip'] : [], identifiers: [{ type: 'email', id: `shopper${k}@example.com`, channels: { email: { status: STATUSES[k % 4], statusDate: iso(at) } } }], customProperties: { size: 'M' }, createdAt: iso(at) });
  const build = () => {
    data = {
      contacts: Array.from({ length: 600 }, (_, k) => contact(k)),
      campaigns: Array.from({ length: 9 }, (_, k) => ({ campaignID: `c${1000 + k}`, name: `Sale ${k}`, type: k % 3 ? 'normal' : 'automated', status: k < 6 ? 'sent' : 'draft', subject: `Sale ${k}`, fromName: 'Acme', sent: k < 6 ? 500 : 0, opened: k < 6 ? 200 : 0, clicked: k < 6 ? 40 : 0, bounced: 2, unsubscribed: 1, createdAt: iso(T0 + k * DAY), updatedAt: iso(T0 + k * DAY + 60000), startDate: k < 6 ? iso(T0 + k * DAY + 3600000) : null, endDate: null })),
      products: Array.from({ length: 30 }, (_, k) => ({ productID: `p${200 + k}`, title: `Shirt ${k}`, status: k % 10 ? 'inStock' : 'outOfStock', currency: 'EUR', vendor: 'Acme', type: 'Shirts', productUrl: `https://shop.example.com/p${200 + k}`, categoryIDs: ['cat1'], tags: [], variants: [{ variantID: `v${k}`, price: 1999 }], createdAt: iso(T0 - 50 * DAY), updatedAt: iso(T0 - k * DAY) })),
      orders: Array.from({ length: 260 }, (_, k) => ({ orderID: `o${5000 + k}`, orderNumber: 5000 + k, email: `shopper${k % 600}@example.com`, contactID: `5d5be5635c3762bd644e947${k % 600}`, currency: 'EUR', orderSum: 2499 + k, subTotalSum: 1999 + k, discountSum: 0, taxSum: 400, shippingSum: 100, paymentStatus: k % 10 ? 'paid' : 'awaitingPayment', fulfillmentStatus: k % 4 ? 'fulfilled' : 'unfulfilled', products: [{ productID: `p${200 + (k % 30)}`, quantity: 1 }], createdAt: iso(T0 + k * 3600000), updatedAt: iso(T0 + k * 3600000) })),
    };
  };
  build();

  const handler = (req) => {
    if (req.headers['x-api-key'] !== KEY) return { status: 401, json: { error: 'Unauthorized: wrong API key' } };
    calls += 1;
    if (calls === 6) return { status: 429, headers: { 'retry-after': '1' }, json: { error: 'Too many requests' } };
    const p = req.path.replace(/^\/v3\//, '').replace(/\/+$/, '');
    if (!data[p]) return { status: 404, json: { error: 'Not found' } };
    const limit = Number(req.query.get('limit') ?? 100);
    if (!(limit >= 1 && limit <= 250)) return { status: 400, json: { error: 'limit must be between 1 and 250' } };
    const offset = Number(req.query.get('offset') ?? 0);
    const rows = data[p];
    const more = offset + limit < rows.length;
    return { json: { [p]: rows.slice(offset, offset + limit), paging: { previous: null, next: more ? `${ORIGIN}/v3/${p}?limit=${limit}&offset=${offset + limit}` : null, limit, offset } } };
  };

  return {
    key: KEY,
    origin: ORIGIN,
    handler,
    // Five new contacts and two new orders.
    advance: () => {
      for (let k = 0; k < 5; k += 1) data.contacts.push(contact(600 + k, Date.now() - k * 60000));
      for (let k = 0; k < 2; k += 1) data.orders.push({ ...data.orders[0], orderID: `o${5260 + k}`, orderNumber: 5260 + k, createdAt: iso(Date.now()) });
    },
  };
};

module.exports = { createOmnisendApi, ORIGIN };
