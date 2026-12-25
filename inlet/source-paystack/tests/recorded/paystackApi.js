'use strict';
// Recorded Paystack API for the tests, written by hand in the shape of
// Paystack's API reference (paystack.com/docs/api); NOT captured from a real
// business. Every name in it is made up; amounts are in the currency's
// subunit (kobo).
//
// "Authorization: Bearer <secret key>". Lists take perPage (at most 100) and
// page (from 1) and answer { status, message, data, meta: { page, pageCount } },
// newest first. Transactions and customers take from (a time). Errors are
// { status: false, message }; one 429 on the way.

const ORIGIN = 'https://api.paystack.co';
const KEY = 'sk_test_recordedpaystack';
const HOUR = 3600000;
const DAY = 24 * HOUR;
const iso = (t) => new Date(t).toISOString();

const createPaystackApi = () => {
  let calls = 0;
  const MIDNIGHT = Math.floor(Date.now() / DAY) * DAY;
  const customer = (k, t) => ({ id: 9000 + k, customer_code: `CUS_${k}`, email: `buyer${k}@mail.example`, first_name: `Buyer${k}`, last_name: 'Example', phone: null, risk_action: 'default', international_format_phone: null, metadata: null, createdAt: iso(t), updatedAt: iso(t + HOUR) });
  const transaction = (k, t) => ({ id: 400000 + k, reference: `ref_${k}`, status: k % 9 === 4 ? 'failed' : 'success', amount: 500000 + k * 100, currency: 'NGN', fees: 7500, channel: k % 3 ? 'card' : 'bank_transfer', gateway_response: k % 9 === 4 ? 'Declined' : 'Approved', domain: 'test', paid_at: iso(t + 60000), created_at: iso(t), createdAt: iso(t), customer: { id: 9000 + (k % 80), email: `buyer${k % 80}@mail.example`, customer_code: `CUS_${k % 80}` }, authorization: k % 3 ? { card_type: 'visa', bank: 'Test Bank', last4: '4081' } : {}, plan: null, subaccount: {}, metadata: { cart: k }, ip_address: '192.0.2.1' });
  // 260 transactions, one every 8 hours over the last 86 days; 80 customers, one a day.
  const transactions = Array.from({ length: 260 }, (_, k) => transaction(k, MIDNIGHT - (259 - k) * 8 * HOUR + HOUR));
  const customers = Array.from({ length: 80 }, (_, k) => customer(k, MIDNIGHT - (79 - k) * DAY + HOUR));
  const refunds = Array.from({ length: 6 }, (_, k) => ({ id: 70 + k, transaction: k % 2 ? 400000 + k : { id: 400000 + k, reference: `ref_${k}` }, amount: 10000, deducted_amount: 10000, currency: 'NGN', status: 'processed', channel: 'card', refunded_by: 'owner@business.example', refunded_at: iso(MIDNIGHT - (k + 1) * DAY), customer_note: 'Refund', merchant_note: 'Damaged', createdAt: iso(MIDNIGHT - (k + 2) * DAY) }));
  const settlements = Array.from({ length: 30 }, (_, k) => ({ id: 3000 + k, status: 'success', currency: 'NGN', total_amount: 2000000, effective_amount: 1950000, total_fees: 50000, total_processed: 2000000, deductions: 0, settlement_date: iso(MIDNIGHT - k * DAY), settled_by: null, createdAt: iso(MIDNIGHT - k * DAY), updatedAt: iso(MIDNIGHT - k * DAY) }));
  const plans = [{ id: 1, plan_code: 'PLN_monthly', name: 'Monthly', description: null, amount: 250000, interval: 'monthly', currency: 'NGN', send_invoices: true, send_sms: false, is_archived: false, createdAt: iso(MIDNIGHT - 200 * DAY), updatedAt: iso(MIDNIGHT - 200 * DAY) }];
  const subscriptions = Array.from({ length: 12 }, (_, k) => ({ id: 600 + k, subscription_code: `SUB_${k}`, status: k % 4 ? 'active' : 'cancelled', amount: 250000, quantity: 1, cron_expression: '0 0 1 * *', next_payment_date: iso(MIDNIGHT + 10 * DAY), customer: { id: 9000 + k, customer_code: `CUS_${k}` }, plan: { plan_code: 'PLN_monthly' }, createdAt: iso(MIDNIGHT - 50 * DAY) }));
  const transfers = Array.from({ length: 4 }, (_, k) => ({ id: 800 + k, transfer_code: `TRF_${k}`, reference: `tr_${k}`, amount: 100000, currency: 'NGN', status: 'success', reason: 'Payout', source: 'balance', recipient: { recipient_code: `RCP_${k}`, name: `Supplier ${k}` }, createdAt: iso(MIDNIGHT - k * DAY), updatedAt: iso(MIDNIGHT - k * DAY) }));
  const disputes = [{ id: 50, status: 'resolved', category: 'chargeback', resolution: 'merchant-accepted', refund_amount: 500000, currency: 'NGN', transaction: { reference: 'ref_8' }, dueAt: iso(MIDNIGHT - 2 * DAY), resolvedAt: iso(MIDNIGHT - DAY), createdAt: iso(MIDNIGHT - 9 * DAY), updatedAt: iso(MIDNIGHT - DAY) }];

  const list = (req, rows, field) => {
    const size = Number(req.query.get('perPage') || 50);
    if (size > 100) return { status: 400, json: { status: false, message: 'perPage must be 100 or less' } };
    let kept = [...rows].reverse();
    const from = req.query.get('from');
    if (field && from) {
      if (Number.isNaN(Date.parse(from))) return { status: 400, json: { status: false, message: 'Invalid from date' } };
      kept = kept.filter((r) => r[field] >= iso(Date.parse(from)));
    }
    const page = Number(req.query.get('page') || 1);
    return { json: { status: true, message: 'Retrieved', data: kept.slice((page - 1) * size, page * size), meta: { total: kept.length, perPage: size, page, pageCount: Math.max(1, Math.ceil(kept.length / size)) } } };
  };

  const handler = (req) => {
    if (req.headers.authorization !== `Bearer ${KEY}`) return { status: 401, json: { status: false, message: 'Invalid key' } };
    calls += 1;
    if (calls === 3) return { status: 429, headers: { 'retry-after': '1' }, json: { status: false, message: 'Too many requests' } };
    if (req.path === '/balance') return { json: { status: true, message: 'Balances retrieved', data: [{ currency: 'NGN', balance: 1000000 }, { currency: 'USD', balance: 0 }] } };
    if (req.path === '/transaction') return list(req, transactions, 'created_at');
    if (req.path === '/customer') return list(req, customers, 'createdAt');
    const route = { '/refund': refunds, '/settlement': settlements, '/subscription': subscriptions, '/plan': plans, '/transfer': transfers, '/dispute': disputes }[req.path];
    if (route) return list(req, route);
    return { status: 404, json: { status: false, message: 'Not found' } };
  };

  return {
    key: KEY,
    handler,
    // A new customer pays.
    advance: () => {
      customers.push(customer(80, MIDNIGHT + 2 * HOUR));
      transactions.push(transaction(260, MIDNIGHT + 2 * HOUR));
    },
  };
};

module.exports = { createPaystackApi, ORIGIN };
