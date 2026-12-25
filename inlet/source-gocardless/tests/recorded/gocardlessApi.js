'use strict';
// Recorded GoCardless API (api.gocardless.com, version 2015-07-06) for the
// tests, written by hand from GoCardless' API reference
// (developer.gocardless.com/api-reference), in the shape it documents. NOT
// captured from a real account: every record here is sample data made up for
// the tests.
//
// Bearer token and a GoCardless-Version header; a wrong token is a 401
// { error: { message, type, code } }. Lists answer { <things>: [...], meta:
// { cursors: { before, after }, limit } } and take limit (at most 500) and
// after (an id). Payments take created_at[gte]. One 429.

const ORIGINS = { live: 'https://api.gocardless.com', sandbox: 'https://api-sandbox.gocardless.com' };
const TOKEN = 'sandbox_recordedgocardlesstoken0001';
const DAY = 86400000;
const T0 = Date.parse('2025-01-01T00:00:00Z');
const iso = (t) => new Date(t).toISOString();
const day = (t) => iso(t).slice(0, 10);
const STATUSES = ['paid_out', 'paid_out', 'confirmed', 'submitted', 'failed', 'cancelled'];

const createGocardlessApi = () => {
  let data;
  let calls = 0;
  // Payment k was created 2 hours after k-1, from 1 day before the start date.
  const payment = (k, at = T0 - DAY + k * 2 * 3600000) => ({ id: `PM${String(k).padStart(6, '0')}`, created_at: iso(at), charge_date: day(at + 3 * DAY), amount: 1500 + (k % 10) * 100, description: 'Monthly plan', currency: 'GBP', status: STATUSES[k % 6], amount_refunded: k % 50 === 0 ? 500 : 0, reference: null, metadata: {}, fx: { fx_currency: 'GBP' }, links: { mandate: `MD${String(k % 300).padStart(6, '0')}`, creditor: 'CR000001', subscription: k % 3 ? `SB${String(k % 100).padStart(6, '0')}` : undefined, payout: STATUSES[k % 6] === 'paid_out' ? `PO${String(k % 40).padStart(6, '0')}` : undefined }, retry_if_possible: true });
  const build = () => {
    data = {
      customers: Array.from({ length: 300 }, (_, k) => ({ id: `CU${String(k).padStart(6, '0')}`, created_at: iso(T0 - (300 - k) * DAY), email: `payer${k}@example.com`, given_name: 'Payer', family_name: String(k), company_name: k % 10 ? null : 'Acme Ltd', address_line1: '1 Example Street', city: 'London', postal_code: 'E1 6AN', country_code: 'GB', language: 'en', phone_number: null, metadata: { crm_id: String(k) } })),
      mandates: Array.from({ length: 300 }, (_, k) => ({ id: `MD${String(k).padStart(6, '0')}`, created_at: iso(T0 - (300 - k) * DAY), reference: `ACME-${k}`, status: k % 15 ? 'active' : 'cancelled', scheme: 'bacs', next_possible_charge_date: day(T0 + 3 * DAY), payments_require_approval: false, metadata: {}, links: { customer_bank_account: `BA${String(k).padStart(6, '0')}`, creditor: 'CR000001', customer: `CU${String(k).padStart(6, '0')}` } })),
      payments: Array.from({ length: 1200 }, (_, k) => payment(k)),
      payouts: Array.from({ length: 40 }, (_, k) => ({ id: `PO${String(k).padStart(6, '0')}`, amount: 50000 + k, arrival_date: day(T0 + k * DAY), created_at: iso(T0 + k * DAY - 2 * DAY), currency: 'GBP', deducted_fees: 1200, payout_type: 'merchant', reference: `GC-${k}`, status: k < 38 ? 'paid' : 'pending', links: { creditor: 'CR000001', creditor_bank_account: 'BA999999' } })),
      subscriptions: Array.from({ length: 100 }, (_, k) => ({ id: `SB${String(k).padStart(6, '0')}`, created_at: iso(T0 - 100 * DAY + k * DAY), amount: 1500, currency: 'GBP', status: k % 12 ? 'active' : 'cancelled', name: 'Monthly plan', start_date: day(T0 - 90 * DAY), end_date: null, interval: 1, interval_unit: 'monthly', day_of_month: 1, month: null, count: null, payment_reference: null, upcoming_payments: [{ charge_date: '2025-02-01', amount: 1500 }], metadata: {}, links: { mandate: `MD${String(k).padStart(6, '0')}` } })),
    };
  };
  build();

  const handler = (req) => {
    if (req.headers.authorization !== `Bearer ${TOKEN}`) return { status: 401, json: { error: { message: 'Invalid access token', type: 'invalid_api_usage', code: 401, errors: [{ reason: 'invalid_api_key', message: 'Invalid access token' }] } } };
    if (req.headers['gocardless-version'] !== '2015-07-06') return { status: 400, json: { error: { message: 'Missing GoCardless-Version header', type: 'invalid_api_usage', code: 400 } } };
    calls += 1;
    if (calls === 4) return { status: 429, headers: { 'retry-after': '1' }, json: { error: { message: 'Rate limit exceeded', type: 'invalid_api_usage', code: 429 } } };
    const p = req.path.replace(/^\//, '').replace(/\/+$/, '');
    if (p === 'creditors') return { json: { creditors: [{ id: 'CR000001', name: 'Acme Ltd', country_code: 'GB' }], meta: { cursors: { before: null, after: null }, limit: 1 } } };
    if (!data[p]) return { status: 404, json: { error: { message: 'Resource not found', type: 'invalid_api_usage', code: 404 } } };
    const limit = Number(req.query.get('limit') ?? 50);
    if (!(limit >= 1 && limit <= 500)) return { status: 422, json: { error: { message: 'limit must be between 1 and 500', type: 'validation_failed', code: 422 } } };
    let rows = data[p];
    const gte = req.query.get('created_at[gte]');
    if (p === 'payments' && gte) rows = rows.filter((x) => Date.parse(x.created_at) >= Date.parse(gte));
    const after = req.query.get('after');
    const from = after ? rows.findIndex((x) => x.id === after) + 1 : 0;
    const page = rows.slice(from, from + limit);
    const more = from + limit < rows.length;
    return { json: { [p]: page, meta: { cursors: { before: from ? page[0].id : null, after: more ? page[page.length - 1].id : null }, limit } } };
  };

  return {
    token: TOKEN,
    origins: ORIGINS,
    handler,
    // Ten new payments and a new payout.
    advance: () => {
      const now = Math.floor(Date.now() / 1000) * 1000;
      for (let k = 0; k < 10; k += 1) data.payments.push(payment(1200 + k, now - (10 - k) * 60000));
      data.payouts.push({ ...data.payouts[39], id: 'PO000040', created_at: iso(now) });
    },
  };
};

module.exports = { createGocardlessApi };
