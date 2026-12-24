'use strict';
// Recorded Chargify (Maxio Advanced Billing) API for the tests, written by
// hand in the shape of Maxio's own API reference (developers.maxio.com);
// NOT captured from a real site. Every name and amount in it is made up.
//
// https://acme.chargify.com, HTTP Basic with the API key as the user and "x"
// as the password. Lists take page (from 1) and per_page (at most 200) and
// answer an array of one-key wrappers ([{ "customer": {...} }]); invoices
// answer { "invoices": [...] }. Customers and subscriptions take
// date_field=updated_at with start_datetime ("YYYY-MM-DD HH:MM:SS", the
// site's time zone, UTC here); invoices take date_field and start_date;
// transactions since_date. Errors are { "errors": [...] }; one 429 on the way.

const ORIGIN = 'https://acme.chargify.com';
const KEY = 'chargify_recorded_0000000000000';
const MINUTE = 60000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

const iso = (t) => `${new Date(t).toISOString().slice(0, 19)}Z`;
const day = (t) => new Date(t).toISOString().slice(0, 10);

const createChargifyApi = () => {
  let calls = 0;
  const MIDNIGHT = Math.floor(Date.now() / DAY) * DAY;
  const at = (n, step, k) => MIDNIGHT - 2 * HOUR - (n - 1 - k) * step;
  const customer = (k, t) => ({ id: 1000 + k, first_name: `First${k}`, last_name: 'Acme', email: `c${k}@acme.example`, cc_emails: null, organization: k % 3 ? `Org ${k}` : null, reference: `ref-${k}`, phone: null, city: 'Springfield', state: 'IL', zip: '62701', country: 'US', vat_number: null, tax_exempt: k % 10 === 0, locale: null, parent_id: k % 50 === 49 ? 1000 : null, created_at: iso(t - 100 * DAY), updated_at: iso(t) });
  const subscription = (k, t) => ({ id: 5000 + k, state: ['active', 'trialing', 'canceled', 'past_due'][k % 4], customer: { id: 1000 + (k % 450), email: `c${k % 450}@acme.example` }, product: { id: 300 + (k % 12), handle: `plan-${k % 12}` }, balance_in_cents: k % 4 === 3 ? 4900 : 0, total_revenue_in_cents: 4900 * (k % 9), product_price_in_cents: 4900, currency: 'USD', payment_collection_method: 'automatic', coupon_code: null, reference: null, activated_at: iso(t - 60 * DAY), trial_started_at: null, trial_ended_at: null, current_period_started_at: iso(t - 10 * DAY), current_period_ends_at: iso(t + 20 * DAY), next_assessment_at: iso(t + 20 * DAY), canceled_at: k % 4 === 2 ? iso(t) : null, cancellation_message: null, expires_at: null, created_at: iso(t - 60 * DAY), updated_at: iso(t) });
  const invoice = (k, t) => ({ uid: `inv_${String(k).padStart(6, '0')}`, number: String(k + 1), status: k % 5 ? 'paid' : 'open', role: 'renewal', issue_date: day(t), due_date: day(t + 30 * DAY), paid_date: k % 5 ? day(t) : null, customer_id: 1000 + (k % 450), subscription_id: 5000 + (k % 300), currency: 'USD', subtotal_amount: '49.0', discount_amount: '0.0', tax_amount: '4.9', total_amount: '53.9', credit_amount: '0.0', paid_amount: k % 5 ? '53.9' : '0.0', refund_amount: '0.0', due_amount: k % 5 ? '0.0' : '53.9', collection_method: 'automatic', memo: '', created_at: iso(t), updated_at: iso(t) });
  const transaction = (k, t) => ({ id: 90000 + k, transaction_type: k % 3 ? 'payment' : 'charge', kind: k % 3 ? null : 'baseline', amount_in_cents: 4900, ending_balance_in_cents: 0, success: k % 17 !== 0, memo: '', customer_id: 1000 + (k % 450), subscription_id: 5000 + (k % 300), product_id: 300 + (k % 12), payment_id: null, gateway_transaction_id: k % 3 ? `ch_${k}` : null, card_type: k % 3 ? 'visa' : null, created_at: iso(t) });
  // 450 customers updated every 4 hours, 300 subscriptions every 6 hours, 250
  // invoices every 12 hours (the oldest 125 days ago), 900 transactions every
  // 2 hours; the newest two hours before UTC midnight.
  const customers = Array.from({ length: 450 }, (_, k) => customer(k, at(450, 4 * HOUR, k)));
  const subscriptions = Array.from({ length: 300 }, (_, k) => subscription(k, at(300, 6 * HOUR, k)));
  const invoices = Array.from({ length: 250 }, (_, k) => invoice(k, at(250, 12 * HOUR, k)));
  const transactions = Array.from({ length: 900 }, (_, k) => transaction(k, at(900, 2 * HOUR, k)));
  const products = Array.from({ length: 12 }, (_, k) => ({ id: 300 + k, name: `Plan ${k}`, handle: `plan-${k}`, description: '', price_in_cents: 4900, interval: 1, interval_unit: 'month', initial_charge_in_cents: null, trial_price_in_cents: null, trial_interval: null, trial_interval_unit: 'month', taxable: true, product_family: { id: 20 + (k % 2), name: `Family ${k % 2}` }, archived_at: k === 11 ? '2025-06-01T10:00:00Z' : null, created_at: '2025-01-01T10:00:00Z', updated_at: '2025-01-01T10:00:00Z' }));

  const page = (req, rows) => {
    const per = Number(req.query.get('per_page') || 20);
    if (per > 200) return { error: { status: 422, json: { errors: ['per_page must be at most 200'] } } };
    const n = Number(req.query.get('page') || 1);
    return { rows: rows.slice((n - 1) * per, n * per) };
  };
  const wrapped = (req, rows, key) => {
    const p = page(req, rows);
    return p.error || { json: p.rows.map((r) => ({ [key]: r })) };
  };
  const changed = (req, rows) => {
    const since = req.query.get('start_datetime');
    if (!since) return rows;
    if (!/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(since)) return null;
    if (req.query.get('date_field') !== 'updated_at' || req.query.get('direction') !== 'asc') return null;
    const from = `${since.replace(' ', 'T')}Z`;
    return rows.filter((r) => r.updated_at >= from).sort((a, b) => a.updated_at.localeCompare(b.updated_at));
  };

  const handler = (req) => {
    calls += 1;
    const auth = Buffer.from(String(req.headers.authorization || '').replace(/^Basic /, ''), 'base64').toString();
    if (auth !== `${KEY}:x`) return { status: 401, text: 'HTTP Basic: Access denied.\n' };
    if (calls === 5) return { status: 429, headers: { 'retry-after': '1' }, json: { errors: ['Too many requests'] } };
    if (req.path === '/customers.json' || req.path === '/subscriptions.json') {
      const rows = changed(req, req.path === '/customers.json' ? customers : subscriptions);
      if (!rows) return { status: 422, json: { errors: ['start_datetime: invalid'] } };
      return wrapped(req, rows, req.path === '/customers.json' ? 'customer' : 'subscription');
    }
    if (req.path === '/products.json') return wrapped(req, req.query.get('include_archived') === 'true' ? products : products.filter((p) => !p.archived_at), 'product');
    if (req.path === '/transactions.json') {
      const since = req.query.get('since_date');
      return wrapped(req, transactions.filter((t) => !since || t.created_at.slice(0, 10) >= since), 'transaction');
    }
    if (req.path === '/invoices.json') {
      const from = req.query.get('start_date');
      if (from && req.query.get('date_field') !== 'updated_at') return { status: 422, json: { errors: ['expected date_field=updated_at in the recorded API'] } };
      const p = page(req, invoices.filter((i) => !from || i.updated_at.slice(0, 10) >= from));
      return p.error || { json: { invoices: p.rows } };
    }
    return { status: 404, json: { errors: ['Not found'] } };
  };

  return {
    key: KEY,
    handler,
    // A customer and a subscription updated, a new invoice and a new
    // transaction.
    advance: () => {
      const now = Date.now();
      customers[10].updated_at = iso(now - 30 * MINUTE);
      subscriptions[20].updated_at = iso(now - 20 * MINUTE);
      subscriptions[20].state = 'canceled';
      invoices.push(invoice(250, now - 10 * MINUTE));
      transactions.push(transaction(900, now - 5 * MINUTE));
    },
  };
};

module.exports = { createChargifyApi, ORIGIN };
