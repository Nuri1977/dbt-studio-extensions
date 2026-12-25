'use strict';
// Recorded Razorpay API for the tests, written by hand in the shape of
// Razorpay's API reference (razorpay.com/docs/api); NOT captured from a real
// account. Every name in it is made up; amounts are in paise.
//
// Basic auth with the key id and key secret. Lists take count (at most 100),
// skip, from and to (Unix seconds) and answer { entity: 'collection', count,
// items }, newest first; times are Unix seconds. Errors are
// { error: { code, description } }; one 429 on the way.

const ORIGIN = 'https://api.razorpay.com';
const KEY_ID = 'rzp_test_recorded';
const SECRET = 'recorded_secret';
const HOUR = 3600;
const DAY = 24 * HOUR;

const createRazorpayApi = () => {
  let calls = 0;
  const MIDNIGHT = Math.floor(Date.now() / 1000 / DAY) * DAY;
  const payment = (k, t) => ({ id: `pay_${k}`, entity: 'payment', amount: 50000 + k * 100, currency: 'INR', status: k % 10 === 6 ? 'failed' : 'captured', method: ['card', 'upi', 'netbanking'][k % 3], order_id: `order_${k}`, invoice_id: null, international: false, amount_refunded: 0, refund_status: null, captured: k % 10 !== 6, description: 'Order', card_id: k % 3 ? null : `card_${k}`, bank: k % 3 === 2 ? 'HDFC' : null, wallet: null, vpa: k % 3 === 1 ? 'buyer@upi' : null, email: `buyer${k}@mail.example`, contact: '+919000000000', fee: 1180, tax: 180, error_code: k % 10 === 6 ? 'BAD_REQUEST_ERROR' : null, error_description: k % 10 === 6 ? 'Payment failed' : null, notes: { cart: String(k) }, created_at: t });
  const order = (k, t) => ({ id: `order_${k}`, entity: 'order', amount: 50000 + k * 100, amount_paid: 50000 + k * 100, amount_due: 0, currency: 'INR', receipt: `rcpt_${k}`, offer_id: null, status: 'paid', attempts: 1, notes: [], created_at: t });
  // 230 payments and orders, one every 9 hours over the last 86 days.
  const times = Array.from({ length: 230 }, (_, k) => MIDNIGHT - (229 - k) * 9 * HOUR + HOUR);
  const payments = times.map((t, k) => payment(k, t));
  const orders = times.map((t, k) => order(k, t - 60));
  const refunds = Array.from({ length: 9 }, (_, k) => ({ id: `rfnd_${k}`, entity: 'refund', payment_id: `pay_${k * 20}`, amount: 1000, currency: 'INR', status: 'processed', receipt: null, speed_requested: 'normal', speed_processed: 'normal', batch_id: null, notes: [], created_at: MIDNIGHT - (40 - k * 4) * DAY }));
  const customers = Array.from({ length: 45 }, (_, k) => ({ id: `cust_${k}`, entity: 'customer', name: `Buyer ${k}`, email: `buyer${k}@mail.example`, contact: '+919000000000', gstin: null, notes: {}, created_at: MIDNIGHT - (100 - k) * DAY }));
  const settlements = Array.from({ length: 20 }, (_, k) => ({ id: `setl_${k}`, entity: 'settlement', amount: 900000, status: 'processed', fees: 2000, tax: 300, utr: `UTR${k}`, created_at: MIDNIGHT - k * DAY }));
  const invoices = Array.from({ length: 5 }, (_, k) => ({ id: `inv_${k}`, entity: 'invoice', type: 'invoice', status: k ? 'paid' : 'issued', customer_id: `cust_${k}`, order_id: `order_${k}`, payment_id: k ? `pay_${k}` : null, amount: 100000, amount_paid: k ? 100000 : 0, amount_due: k ? 0 : 100000, currency: 'INR', description: 'Consulting', short_url: `https://rzp.io/i/${k}`, issued_at: MIDNIGHT - 10 * DAY, paid_at: k ? MIDNIGHT - 9 * DAY : null, expired_at: null, cancelled_at: null, line_items: [{ name: 'Hours', amount: 100000, quantity: 1 }], notes: [], created_at: MIDNIGHT - 11 * DAY }));
  const plans = [{ id: 'plan_1', entity: 'plan', period: 'monthly', interval: 1, item: { name: 'Pro', amount: 99900, currency: 'INR' }, notes: [], created_at: MIDNIGHT - 300 * DAY }];
  const subscriptions = Array.from({ length: 7 }, (_, k) => ({ id: `sub_${k}`, entity: 'subscription', plan_id: 'plan_1', customer_id: `cust_${k}`, status: k % 3 ? 'active' : 'cancelled', quantity: 1, total_count: 12, paid_count: 3, remaining_count: 9, auth_attempts: 0, current_start: MIDNIGHT - 5 * DAY, current_end: MIDNIGHT + 25 * DAY, charge_at: MIDNIGHT + 25 * DAY, start_at: MIDNIGHT - 95 * DAY, end_at: MIDNIGHT + 270 * DAY, ended_at: k % 3 ? null : MIDNIGHT - DAY, short_url: `https://rzp.io/s/${k}`, notes: [], created_at: MIDNIGHT - 96 * DAY }));

  const list = (req, rows, dated) => {
    const count = Number(req.query.get('count') || 10);
    if (count > 100) return { status: 400, json: { error: { code: 'BAD_REQUEST_ERROR', description: 'count must be less than or equal to 100' } } };
    let kept = [...rows].reverse();
    const from = req.query.get('from');
    if (dated && from) {
      if (!/^\d+$/.test(from)) return { status: 400, json: { error: { code: 'BAD_REQUEST_ERROR', description: 'from must be an integer' } } };
      kept = kept.filter((r) => r.created_at >= Number(from));
    }
    const skip = Number(req.query.get('skip') || 0);
    const items = kept.slice(skip, skip + count);
    return { json: { entity: 'collection', count: items.length, items } };
  };

  const handler = (req) => {
    if (req.headers.authorization !== `Basic ${Buffer.from(`${KEY_ID}:${SECRET}`).toString('base64')}`) return { status: 401, json: { error: { code: 'BAD_REQUEST_ERROR', description: 'The api key provided is invalid' } } };
    calls += 1;
    if (calls === 3) return { status: 429, headers: { 'retry-after': '1' }, json: { error: { code: 'BAD_REQUEST_ERROR', description: 'Too many requests' } } };
    const dated = { '/v1/payments': payments, '/v1/orders': orders, '/v1/refunds': refunds }[req.path];
    if (dated) return list(req, dated, true);
    const route = { '/v1/customers': customers, '/v1/settlements': settlements, '/v1/invoices': invoices, '/v1/plans': plans, '/v1/subscriptions': subscriptions }[req.path];
    if (route) return list(req, route, false);
    return { status: 404, json: { error: { code: 'BAD_REQUEST_ERROR', description: 'The requested URL was not found on the server.' } } };
  };

  return {
    keyId: KEY_ID,
    secret: SECRET,
    handler,
    // A new order is paid.
    advance: () => {
      orders.push(order(230, MIDNIGHT + 2 * HOUR - 60));
      payments.push(payment(230, MIDNIGHT + 2 * HOUR));
    },
  };
};

module.exports = { createRazorpayApi, ORIGIN };
