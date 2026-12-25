'use strict';
// Recorded Mollie API v2 (api.mollie.com/v2) for the tests, written by hand
// from Mollie's API reference (docs.mollie.com/reference), in the shape it
// documents. NOT captured from a real account: every record here is sample
// data made up for the tests.
//
// Bearer API key (live_ or test_); a wrong one is a 401 application/hal+json
// { status, title, detail }. Lists answer { count, _embedded: { <things> },
// _links: { self, previous, next } } newest first, and take limit (at most
// 250) and from (an id); _links.next is null on the last page. Amounts are
// { value: '10.00', currency }. One 429.

const ORIGIN = 'https://api.mollie.com';
const KEY = 'test_recordedmolliekey00000000001';
const DAY = 86400000;
const T0 = Date.parse('2025-01-01T00:00:00Z');
const iso = (t) => new Date(t).toISOString().replace('.000Z', '+00:00');
const money = (cents) => ({ value: (cents / 100).toFixed(2), currency: 'EUR' });
const STATUSES = ['paid', 'paid', 'paid', 'open', 'canceled', 'expired', 'failed'];

const createMollieApi = () => {
  let data;
  let calls = 0;
  const payment = (k, at = T0 + k * 3600000) => {
    const status = STATUSES[k % 7];
    return { resource: 'payment', id: `tr_${String(k).padStart(8, '0')}`, mode: 'test', createdAt: iso(at), status, isCancelable: false, paidAt: status === 'paid' ? iso(at + 60000) : null, canceledAt: status === 'canceled' ? iso(at + 60000) : null, expiresAt: iso(at + DAY), expiredAt: status === 'expired' ? iso(at + DAY) : null, failedAt: status === 'failed' ? iso(at + 60000) : null, amount: money(1000 + k), amountRefunded: status === 'paid' ? money(k % 30 === 0 ? 500 : 0) : undefined, amountRemaining: status === 'paid' ? money(1000 + k - (k % 30 === 0 ? 500 : 0)) : undefined, amountChargedBack: undefined, settlementAmount: status === 'paid' ? money(1000 + k) : undefined, description: `Order #${k}`, redirectUrl: 'https://shop.example.com/return', method: ['ideal', 'creditcard', 'bancontact'][k % 3], metadata: { order_id: String(k) }, locale: 'nl_NL', countryCode: 'NL', profileId: 'pfl_QkEhN94Ba', sequenceType: k % 10 ? 'oneoff' : 'recurring', customerId: k % 10 ? undefined : `cst_${k % 50}`, mandateId: undefined, subscriptionId: undefined, settlementId: status === 'paid' ? 'stl_jDk30akdN' : undefined, _links: { self: { href: `${ORIGIN}/v2/payments/tr_${k}`, type: 'application/hal+json' } } };
  };
  const build = () => {
    data = {
      payments: Array.from({ length: 700 }, (_, k) => payment(k)),
      refunds: Array.from({ length: 24 }, (_, k) => ({ resource: 'refund', id: `re_${String(k).padStart(6, '0')}`, amount: money(500), status: k < 20 ? 'refunded' : 'pending', createdAt: iso(T0 + k * 30 * 3600000), description: 'Partial refund', metadata: null, paymentId: `tr_${String(k * 30).padStart(8, '0')}`, settlementId: k < 20 ? 'stl_jDk30akdN' : null, settlementAmount: money(-500) })),
      chargebacks: Array.from({ length: 3 }, (_, k) => ({ resource: 'chargeback', id: `chb_${k}xkz`, amount: money(1007 + k * 7), settlementAmount: money(-(1007 + k * 7)), createdAt: iso(T0 + 10 * DAY + k * DAY), reversedAt: k === 2 ? iso(T0 + 20 * DAY) : null, reason: { code: 'AC01', description: 'Account identifier incorrect' }, paymentId: `tr_${String(7 + k * 7).padStart(8, '0')}`, settlementId: null })),
      customers: Array.from({ length: 50 }, (_, k) => ({ resource: 'customer', id: `cst_${k}`, mode: 'test', name: `Customer ${k}`, email: `customer${k}@example.com`, locale: 'nl_NL', metadata: null, createdAt: iso(T0 - (50 - k) * DAY) })),
      subscriptions: Array.from({ length: 20 }, (_, k) => ({ resource: 'subscription', id: `sub_${k}rTk`, mode: 'test', createdAt: iso(T0 - 30 * DAY + k * DAY), status: k % 5 ? 'active' : 'canceled', amount: money(2500), times: k % 2 ? 12 : null, timesRemaining: k % 2 ? 10 : null, interval: '1 month', startDate: '2024-12-15', nextPaymentDate: k % 5 ? '2025-01-15' : null, description: `Membership ${k}`, method: null, mandateId: `mdt_${k}`, canceledAt: k % 5 ? null : iso(T0), webhookUrl: '', metadata: null, customerId: `cst_${k}` })),
    };
  };
  build();

  const handler = (req) => {
    if (req.headers.authorization !== `Bearer ${KEY}`) return { status: 401, json: { status: 401, title: 'Unauthorized Request', detail: 'Missing authentication, or failed to authenticate', _links: {} } };
    calls += 1;
    if (calls === 5) return { status: 429, headers: { 'retry-after': '1' }, json: { status: 429, title: 'Too Many Requests', detail: 'Rate limit reached' } };
    const p = req.path.replace(/^\/v2\//, '').replace(/\/+$/, '');
    if (!data[p]) return { status: 404, json: { status: 404, title: 'Not Found', detail: 'The resource does not exist' } };
    const limit = Number(req.query.get('limit') ?? 50);
    if (!(limit >= 1 && limit <= 250)) return { status: 400, json: { status: 400, title: 'Bad Request', detail: 'The limit must be between 1 and 250' } };
    const rows = data[p].slice().reverse();
    const fromId = req.query.get('from');
    const from = fromId ? rows.findIndex((x) => x.id === fromId) : 0;
    const page = rows.slice(from, from + limit);
    const next = rows[from + limit];
    return { json: { count: page.length, _embedded: { [p]: page }, _links: { self: { href: `${ORIGIN}${req.path}`, type: 'application/hal+json' }, previous: null, next: next ? { href: `${ORIGIN}/v2/${p}?from=${next.id}&limit=${limit}`, type: 'application/hal+json' } : null, documentation: { href: 'https://docs.mollie.com/', type: 'text/html' } } } };
  };

  return {
    key: KEY,
    origin: ORIGIN,
    handler,
    // Six new payments and a new refund.
    advance: () => {
      for (let k = 0; k < 6; k += 1) data.payments.push(payment(700 + k, Date.now() - (6 - k) * 60000));
      data.refunds.push({ ...data.refunds[23], id: 're_000024', createdAt: iso(Date.now()) });
    },
  };
};

module.exports = { createMollieApi, ORIGIN };
