'use strict';
// Recorded Lago API (v1) for the tests, written by hand in the shape of
// Lago's own API reference (getlago.com/docs/api-reference); NOT captured
// from a real organization. Every name and amount in it is made up.
//
// https://api.getlago.com/api/v1 with "Authorization: Bearer <api key>".
// Lists take page (from 1) and per_page (at most 100) and answer
// { <name>: [...], meta: { current_page, next_page, prev_page, total_pages,
// total_count } }. Subscriptions list only active ones unless status[] names
// more. Invoices take issuing_date_from (YYYY-MM-DD). Errors are
// { status, error, code }; one 429 on the way.

const ORIGIN = 'https://api.getlago.com';
const KEY = 'lago_recorded_0000000000000000';
const MINUTE = 60000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

const iso = (t) => `${new Date(t).toISOString().slice(0, 19)}Z`;
const day = (t) => new Date(t).toISOString().slice(0, 10);
const fail = (status, error, code) => ({ status, json: { status, error, code } });

const createLagoApi = () => {
  let calls = 0;
  const MIDNIGHT = Math.floor(Date.now() / DAY) * DAY;
  const STATUSES = ['active', 'pending', 'canceled', 'terminated'];
  const customers = Array.from({ length: 120 }, (_, k) => ({ lago_id: `c-${k}`, external_id: `cust_${k}`, name: `Customer ${k}`, firstname: null, lastname: null, email: `c${k}@acme.example`, customer_type: k % 4 ? 'company' : 'individual', account_type: 'customer', currency: k % 3 ? 'USD' : 'EUR', country: 'US', city: 'Springfield', timezone: 'UTC', billing_entity_code: 'acme', metadata: k === 0 ? [{ key: 'tier', value: 'gold' }] : [], created_at: iso(MIDNIGHT - 300 * DAY + k * HOUR), updated_at: iso(MIDNIGHT - 10 * DAY) }));
  const subscriptions = Array.from({ length: 40 }, (_, k) => ({ lago_id: `s-${k}`, external_id: `sub_${k}`, name: '', status: STATUSES[k % 4], plan_code: `plan_${k % 3}`, lago_customer_id: `c-${k}`, external_customer_id: `cust_${k}`, billing_time: 'calendar', subscription_at: iso(MIDNIGHT - 100 * DAY), started_at: k % 4 === 1 ? null : iso(MIDNIGHT - 100 * DAY), ending_at: null, canceled_at: k % 4 === 2 ? iso(MIDNIGHT - 5 * DAY) : null, terminated_at: k % 4 === 3 ? iso(MIDNIGHT - 4 * DAY) : null, trial_ended_at: null, created_at: iso(MIDNIGHT - 100 * DAY) }));
  // 600 invoices, three a day over the last 200 days (the newest today).
  const invoice = (k, t) => ({ lago_id: `i-${k}`, sequential_id: k + 1, number: `ACM-${String(k + 1).padStart(4, '0')}`, issuing_date: day(t), payment_due_date: day(t + 30 * DAY), invoice_type: k % 10 ? 'subscription' : 'one_off', status: 'finalized', payment_status: k % 7 ? 'succeeded' : 'pending', payment_overdue: false, currency: 'USD', fees_amount_cents: 1000 + k, taxes_amount_cents: 200, credit_notes_amount_cents: 0, prepaid_credit_amount_cents: 0, total_amount_cents: 1200 + k, total_due_amount_cents: k % 7 ? 0 : 1200 + k, customer: { lago_id: `c-${k % 120}`, external_id: `cust_${k % 120}`, name: `Customer ${k % 120}` }, created_at: iso(t + HOUR), updated_at: iso(t + 2 * HOUR) });
  const invoices = Array.from({ length: 600 }, (_, k) => invoice(k, MIDNIGHT - (199 - Math.floor(k / 3)) * DAY));
  const data = {
    credit_notes: Array.from({ length: 12 }, (_, k) => ({ lago_id: `cn-${k}`, sequential_id: k + 1, number: `ACM-CN${k + 1}`, lago_invoice_id: `i-${k * 10}`, invoice_number: `ACM-${String(k * 10 + 1).padStart(4, '0')}`, issuing_date: day(MIDNIGHT - k * DAY), credit_status: 'available', refund_status: k % 2 ? 'succeeded' : null, reason: 'other', currency: 'USD', total_amount_cents: 500, credit_amount_cents: 500, refund_amount_cents: 0, balance_amount_cents: 500, created_at: iso(MIDNIGHT - k * DAY), updated_at: iso(MIDNIGHT - k * DAY) })),
    plans: Array.from({ length: 3 }, (_, k) => ({ lago_id: `p-${k}`, name: `Plan ${k}`, invoice_display_name: null, code: `plan_${k}`, interval: ['monthly', 'yearly', 'weekly'][k], description: '', amount_cents: 1000 * (k + 1), amount_currency: 'USD', trial_period: k ? 0.0 : 14.0, pay_in_advance: k === 1, active_subscriptions_count: 10, charges: [{ lago_id: `ch-${k}`, charge_model: 'standard', billable_metric_code: 'api_calls' }], created_at: '2025-01-01T10:00:00Z' })),
    billable_metrics: [{ lago_id: 'bm-0', name: 'API calls', code: 'api_calls', description: '', aggregation_type: 'count_agg', field_name: null, recurring: false, filters: [], created_at: '2025-01-01T10:00:00Z' }, { lago_id: 'bm-1', name: 'Storage', code: 'storage_gb', description: '', aggregation_type: 'max_agg', field_name: 'gb', recurring: true, filters: [{ key: 'region', values: ['eu', 'us'] }], created_at: '2025-01-01T10:00:00Z' }],
    coupons: [{ lago_id: 'cp-0', name: 'Welcome', code: 'WELCOME', coupon_type: 'percentage', amount_cents: null, amount_currency: null, percentage_rate: '10.0', frequency: 'once', frequency_duration: null, expiration: 'no_expiration', expiration_at: null, terminated_at: null, created_at: '2025-01-01T10:00:00Z' }],
  };

  const list = (req, rows, key) => {
    const per = Number(req.query.get('per_page') || 20);
    if (per > 100) return fail(422, 'Unprocessable Entity', 'per_page_too_large');
    const page = Number(req.query.get('page') || 1);
    const total = Math.ceil(rows.length / per);
    return { json: { [key]: rows.slice((page - 1) * per, page * per), meta: { current_page: page, next_page: page < total ? page + 1 : null, prev_page: page > 1 ? page - 1 : null, total_pages: total, total_count: rows.length } } };
  };

  const handler = (req) => {
    calls += 1;
    if (req.headers.authorization !== `Bearer ${KEY}`) return fail(401, 'Unauthorized', 'unauthorized');
    if (calls === 5) return { status: 429, headers: { 'retry-after': '1' }, json: { status: 429, error: 'Too Many Requests', code: 'too_many_requests' } };
    const p = req.path.replace(/^\/api\/v1/, '');
    if (p === '/customers') return list(req, customers, 'customers');
    if (p === '/subscriptions') {
      const want = req.query.getAll('status[]');
      const keep = want.length ? want : ['active'];
      return list(req, subscriptions.filter((s) => keep.includes(s.status)), 'subscriptions');
    }
    if (p === '/invoices') {
      const from = req.query.get('issuing_date_from');
      if (from && !/^\d{4}-\d\d-\d\d$/.test(from)) return fail(422, 'Unprocessable Entity', 'invalid_date');
      return list(req, invoices.filter((i) => !from || i.issuing_date >= from), 'invoices');
    }
    if (data[p.slice(1)]) return list(req, data[p.slice(1)], p.slice(1));
    return fail(404, 'Not Found', 'not_found');
  };

  return {
    key: KEY,
    handler,
    // A new invoice issued today.
    advance: () => { invoices.push(invoice(600, MIDNIGHT)); },
  };
};

module.exports = { createLagoApi, ORIGIN };
