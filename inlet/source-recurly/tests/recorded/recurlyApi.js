'use strict';
// Recorded Recurly API v2021-02-25 for the tests, in the shape of Recurly's
// API reference: https://v3.recurly.com (v3.eu.recurly.com for EU sites),
// HTTP Basic with a private API key as the user name and an empty password,
// and the version in the Accept header (application/vnd.recurly.v2021-02-25,
// optionally +json; anything else answers 406 invalid_api_version). Site-wide
// lists (/accounts, /subscriptions, /invoices, /line_items, /transactions,
// /plans, /add_ons, /coupons, /credit_payments, /sites) answer
// { object: 'list', has_more, next, data }; next is the path of the next page
// with the same query and a cursor. limit 1 to 200 (default 20), sort
// created_at or updated_at (default created_at), order asc or desc (default
// desc), begin_time and end_time inclusive on the sort field (ISO 8601).
// Times are ISO 8601 in UTC, amounts in the currency's units (19.99). Errors
// as { error: { type, message } }, and one 429 rate_limited with the
// X-RateLimit headers. Not captured from a real account.

const API_KEY = 'recorded-recurly-key';
const HOUR = 3600000;
const DAY = 24 * HOUR;
const T0 = Date.parse('2025-01-01T00:00:00Z');
const BEFORE = Date.parse('2024-03-01T00:00:00Z');
const iso = (ms) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z');
const ISO = /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})?)?$/;

const money = (x) => Math.round(x * 100) / 100;
const fail = (status, type, message, params) => ({ status, json: { error: { type, message, ...(params ? { params } : {}) } } });
const mini = (k) => ({ id: `acct${String(k).padStart(9, '0')}`, object: 'account', code: `customer-${k}`, email: `customer${k}@example.com`, first_name: 'Customer', last_name: String(k), company: null, parent_account_id: null, bill_to: 'self' });

const createRecurlyApi = () => {
  let data;
  let calls = 0;

  const account = (k, at, extra = {}) => ({
    id: mini(k).id,
    object: 'account',
    code: `customer-${k}`,
    state: 'active',
    hosted_login_token: `hlt${k}recorded`,
    has_live_subscription: k % 4 !== 3,
    has_active_subscription: k % 4 !== 3,
    has_future_subscription: false,
    has_canceled_subscription: k % 4 === 3,
    has_paused_subscription: false,
    has_past_due_invoice: k % 13 === 0,
    created_at: iso(at - DAY),
    updated_at: iso(at),
    deleted_at: null,
    username: null,
    email: `customer${k}@example.com`,
    preferred_locale: k % 5 ? 'en-US' : 'de-DE',
    preferred_time_zone: 'Europe/Skopje',
    cc_emails: null,
    first_name: 'Customer',
    last_name: String(k),
    company: k % 3 ? `Company ${k % 40}` : null,
    vat_number: null,
    tax_exempt: false,
    bill_to: 'self',
    parent_account_id: null,
    address: { phone: null, street1: `${k} Main St`, street2: null, city: 'Skopje', region: null, postal_code: '1000', country: 'MK' },
    billing_info: k % 3 ? { id: `bi${k}`, object: 'billing_info', account_id: mini(k).id, first_name: 'Customer', last_name: String(k), valid: true, payment_method: { object: 'credit_card', card_type: 'Visa', first_six: '411111', last_four: '1111', exp_month: 12, exp_year: 2030 }, created_at: iso(at - DAY), updated_at: iso(at - DAY) } : null,
    custom_fields: k % 10 === 0 ? [{ name: 'segment', value: 'enterprise' }] : [],
    ...extra,
  });

  const plan = (k, at) => ({
    id: `plan${String(k).padStart(9, '0')}`,
    object: 'plan',
    code: `plan-${k}`,
    state: k === 7 ? 'inactive' : 'active',
    name: `Plan ${k}`,
    description: `Tier ${k}`,
    pricing_model: 'fixed',
    interval_unit: 'months',
    interval_length: k % 4 === 3 ? 12 : 1,
    trial_unit: 'days',
    trial_length: k === 0 ? 14 : 0,
    trial_requires_billing_info: true,
    total_billing_cycles: null,
    auto_renew: true,
    revenue_schedule_type: 'evenly',
    tax_exempt: false,
    allow_any_item_on_subscriptions: false,
    currencies: [{ currency: 'USD', setup_fee: 0, unit_amount: money(19.99 + k * 10) }, { currency: 'EUR', setup_fee: 0, unit_amount: money(18.99 + k * 10) }],
    created_at: iso(at - DAY),
    updated_at: iso(at),
    deleted_at: k === 7 ? iso(at) : null,
  });

  const subscription = (k, at, extra = {}) => {
    const p = data ? data.plans[k % 7] : null;
    const unit = money(19.99 + (k % 7) * 10);
    const qty = 1 + (k % 3);
    return {
      id: `sub${String(k).padStart(10, '0')}`,
      object: 'subscription',
      uuid: `${String(k).padStart(8, '0')}recordedsubscription0000`,
      account: mini(k % 360),
      plan: { id: p ? p.id : `plan${String(k % 7).padStart(9, '0')}`, object: 'plan', code: `plan-${k % 7}`, name: `Plan ${k % 7}` },
      state: ['active', 'active', 'active', 'canceled', 'expired', 'paused', 'future'][k % 7],
      current_period_started_at: iso(at - 2 * DAY),
      current_period_ends_at: iso(at + 28 * DAY),
      current_term_started_at: iso(at - 2 * DAY),
      current_term_ends_at: iso(at + 363 * DAY),
      trial_started_at: null,
      trial_ends_at: null,
      remaining_billing_cycles: null,
      total_billing_cycles: null,
      renewal_billing_cycles: null,
      auto_renew: true,
      currency: 'USD',
      unit_amount: unit,
      tax_inclusive: false,
      quantity: qty,
      add_ons: k % 5 === 0 ? [{ id: `sao${k}`, object: 'subscription_add_on', subscription_id: `sub${String(k).padStart(10, '0')}`, add_on: { id: 'addon00000001', code: 'seats', name: 'Seats' }, quantity: 3, unit_amount: 5 }] : [],
      add_ons_total: k % 5 === 0 ? 15 : 0,
      subtotal: money(unit * qty + (k % 5 === 0 ? 15 : 0)),
      tax: 0,
      total: money(unit * qty + (k % 5 === 0 ? 15 : 0)),
      collection_method: k % 9 ? 'automatic' : 'manual',
      net_terms: k % 9 ? 0 : 30,
      net_terms_type: 'net',
      coupon_redemptions: k % 8 === 0 ? [{ id: `cr${k}`, object: 'coupon_redemption', coupon: { id: 'coup00000001', code: 'welcome10' }, state: 'active', discounted: 2 }] : [],
      pending_change: null,
      custom_fields: [],
      created_at: iso(at - 30 * DAY),
      updated_at: iso(at),
      activated_at: iso(at - 30 * DAY),
      canceled_at: k % 7 === 3 ? iso(at) : null,
      expires_at: k % 7 === 4 ? iso(at) : null,
      expiration_reason: k % 7 === 4 ? 'nonpayment' : null,
      paused_at: k % 7 === 5 ? iso(at) : null,
      ...extra,
    };
  };

  const invoice = (k, at, extra = {}) => {
    const subtotal = money(19.99 + (k % 7) * 10);
    const tax = money(subtotal * 0.18);
    const total = money(subtotal + tax);
    const paid = k % 11 !== 0;
    return {
      id: `inv${String(k).padStart(10, '0')}`,
      uuid: `${String(k).padStart(8, '0')}recordedinvoice000000000`,
      object: 'invoice',
      type: 'charge',
      origin: k < 320 ? 'purchase' : 'renewal',
      state: paid ? 'paid' : 'past_due',
      account: mini(k % 360),
      billing_info_id: `bi${k % 360}`,
      subscription_ids: [`sub${String(k % 320).padStart(10, '0')}`],
      previous_invoice_id: null,
      number: String(1000 + k),
      collection_method: 'automatic',
      po_number: null,
      net_terms: 0,
      net_terms_type: 'net',
      address: { name_on_account: `Customer ${k % 360}`, company: null, street1: 'Main St', city: 'Skopje', postal_code: '1000', country: 'MK' },
      currency: 'USD',
      discount: 0,
      subtotal,
      subtotal_after_discount: subtotal,
      tax,
      total,
      refundable_amount: paid ? total : 0,
      paid: paid ? total : 0,
      balance: paid ? 0 : total,
      tax_info: { type: 'vat', region: 'MK', rate: 0.18 },
      used_tax_service: false,
      vat_number: null,
      line_items: [],
      has_more_line_items: false,
      transactions: [],
      credit_payments: [],
      created_at: iso(at),
      updated_at: iso(at + 60000),
      due_at: iso(at),
      closed_at: paid ? iso(at + 60000) : null,
      dunning_events_sent: paid ? 0 : 1,
      final_dunning_event: false,
      custom_fields: [],
      ...extra,
    };
  };

  const lineItem = (k, inv, n) => {
    const addon = n === 1;
    const amount = addon ? 15 : inv.subtotal;
    return {
      id: `li${String(k).padStart(11, '0')}`,
      object: 'line_item',
      uuid: `${String(k).padStart(8, '0')}recordedlineitem00000000`,
      type: 'charge',
      state: 'invoiced',
      legacy_category: null,
      account: inv.account,
      subscription_id: inv.subscription_ids[0],
      plan_id: `plan${String(Number(inv.number) % 7).padStart(9, '0')}`,
      plan_code: `plan-${Number(inv.number) % 7}`,
      add_on_id: addon ? 'addon00000001' : null,
      add_on_code: addon ? 'seats' : null,
      invoice_id: inv.id,
      invoice_number: inv.number,
      origin: addon ? 'add_on' : 'plan',
      currency: 'USD',
      amount,
      description: addon ? 'Seats' : `Plan ${Number(inv.number) % 7}`,
      quantity: addon ? 3 : 1,
      unit_amount: addon ? 5 : amount,
      tax_inclusive: false,
      subtotal: amount,
      discount: 0,
      tax: money(amount * 0.18),
      taxable: true,
      tax_exempt: false,
      tax_info: { type: 'vat', region: 'MK', rate: 0.18 },
      proration_rate: null,
      refund: false,
      refunded_quantity: null,
      credit_applied: 0,
      start_date: inv.created_at,
      end_date: iso(Date.parse(inv.created_at) + 30 * DAY),
      custom_fields: [],
      created_at: inv.created_at,
      updated_at: iso(Date.parse(inv.updated_at) + n * 1000),
    };
  };

  const transaction = (k, at, extra = {}) => ({
    id: `txn${String(k).padStart(10, '0')}`,
    object: 'transaction',
    uuid: `${String(k).padStart(8, '0')}recordedtransaction00000`,
    original_transaction_id: null,
    account: mini(k % 360),
    invoice: { id: `inv${String(k).padStart(10, '0')}`, object: 'invoice', number: String(1000 + k), type: 'charge', state: 'paid' },
    voided_by_invoice: null,
    subscription_ids: [`sub${String(k % 320).padStart(10, '0')}`],
    type: k % 40 === 39 ? 'refund' : 'purchase',
    origin: k % 40 === 39 ? 'refund' : 'recurring',
    currency: 'USD',
    amount: money((19.99 + (k % 7) * 10) * 1.18),
    status: k % 37 === 0 ? 'declined' : 'success',
    success: k % 37 !== 0,
    refunded: false,
    billing_address: { first_name: 'Customer', last_name: String(k % 360), country: 'MK' },
    collection_method: 'automatic',
    payment_method: { object: 'credit_card', card_type: 'Visa', first_six: '411111', last_four: '1111', exp_month: 12, exp_year: 2030 },
    ip_address_v4: null,
    ip_address_country: 'MK',
    status_code: k % 37 === 0 ? 'declined' : null,
    status_message: k % 37 === 0 ? 'The transaction was declined.' : null,
    customer_message: null,
    payment_gateway: { id: 'gw00000001', object: 'payment_gateway', type: 'test', name: 'Test gateway' },
    gateway_message: k % 37 === 0 ? 'Declined' : 'Successful test transaction',
    gateway_reference: `ref${k}`,
    cvv_check: 'M',
    avs_check: 'D',
    initiator: 'merchant',
    created_at: iso(at),
    updated_at: iso(at + 30000),
    voided_at: null,
    collected_at: k % 37 === 0 ? null : iso(at),
    ...extra,
  });

  const build = () => {
    data = {};
    // 8 plans and 6 add-ons in January, 10 coupons.
    data.plans = Array.from({ length: 8 }, (_, k) => plan(k, T0 + k * DAY + 3 * 60000));
    data.add_ons = Array.from({ length: 6 }, (_, k) => ({ id: `addon${String(k + 1).padStart(8, '0')}`, object: 'add_on', plan_id: data.plans[k].id, code: k === 0 ? 'seats' : `extra-${k}`, state: 'active', name: k === 0 ? 'Seats' : `Extra ${k}`, add_on_type: k === 5 ? 'usage' : 'fixed', usage_type: k === 5 ? 'price' : null, usage_calculation_type: k === 5 ? 'cumulative' : null, measured_unit_id: k === 5 ? 'mu0000000001' : null, tier_type: k === 4 ? 'tiered' : 'flat', usage_timeframe: 'billing_period', default_quantity: 1, display_quantity: true, optional: true, revenue_schedule_type: 'evenly', currencies: [{ currency: 'USD', unit_amount: 5 + k }], tiers: k === 4 ? [{ ending_quantity: 10, currencies: [{ currency: 'USD', unit_amount: 5 }] }, { ending_quantity: 999999999, currencies: [{ currency: 'USD', unit_amount: 4 }] }] : [], percentage_tiers: [], item: null, created_at: iso(T0 + (10 + k) * DAY), updated_at: iso(T0 + (10 + k) * DAY + HOUR), deleted_at: null }));
    data.coupons = Array.from({ length: 10 }, (_, k) => ({ id: `coup${String(k + 1).padStart(8, '0')}`, object: 'coupon', code: k === 0 ? 'welcome10' : `promo${k}`, name: k === 0 ? 'Welcome 10%' : `Promo ${k}`, state: 'redeemable', max_redemptions: k % 3 ? null : 100, max_redemptions_per_account: 1, unique_coupon_codes_count: 0, duration: k % 2 ? 'temporal' : 'single_use', temporal_amount: k % 2 ? 3 : null, temporal_unit: k % 2 ? 'month' : null, free_trial_unit: null, free_trial_amount: null, applies_to_all_plans: k % 4 !== 1, applies_to_all_items: false, applies_to_non_plan_charges: false, plans: k % 4 === 1 ? [{ id: data.plans[1].id, object: 'plan', code: 'plan-1', name: 'Plan 1' }] : [], items: [], redemption_resource: 'account', discount: k % 2 ? { type: 'fixed', currencies: [{ currency: 'USD', amount: 5 + k }] } : { type: 'percent', percent: 10 + k }, coupon_type: 'single_code', hosted_page_description: null, invoice_description: null, redeem_by: k === 9 ? iso(T0 + 365 * DAY) : null, created_at: iso(T0 + k * 7 * DAY), updated_at: iso(T0 + k * 7 * DAY + HOUR), expired_at: null }));
    // 390 accounts: 30 last changed in 2024 (before the start date), 360 every
    // 10 hours from January 2025; 9 of them closed.
    data.accounts = [];
    for (let k = 0; k < 30; k += 1) data.accounts.push(account(2000 + k, BEFORE + k * DAY));
    for (let k = 0; k < 360; k += 1) data.accounts.push(account(k, T0 + k * 10 * HOUR + 5 * 60000, k % 40 === 39 ? { state: 'inactive', deleted_at: iso(T0 + k * 10 * HOUR + 5 * 60000) } : {}));
    data.subscriptions = Array.from({ length: 320 }, (_, k) => subscription(k, T0 + k * 12 * HOUR + 7 * 60000));
    // 600 invoices every 7 hours, each with one line item and every fifth
    // with a second (seats): 720 line items; 650 transactions every 6 hours;
    // 40 credit payments.
    data.invoices = Array.from({ length: 600 }, (_, k) => invoice(k, T0 + k * 7 * HOUR + 11 * 60000));
    data.line_items = [];
    for (const inv of data.invoices) {
      data.line_items.push(lineItem(data.line_items.length, inv, 0));
      if (Number(inv.number) % 5 === 0) data.line_items.push(lineItem(data.line_items.length, inv, 1));
    }
    data.transactions = Array.from({ length: 650 }, (_, k) => transaction(k, T0 + k * 6 * HOUR + 13 * 60000));
    data.credit_payments = Array.from({ length: 40 }, (_, k) => ({ id: `cp${String(k).padStart(11, '0')}`, object: 'credit_payment', uuid: `${String(k).padStart(8, '0')}recordedcreditpayment000`, action: ['payment', 'payment', 'refund', 'write_off'][k % 4], account: mini(k * 7 % 360), applied_to_invoice: { id: `inv${String(k * 13).padStart(10, '0')}`, object: 'invoice', number: String(1000 + k * 13), type: 'charge', state: 'paid' }, original_invoice: { id: `inv9${String(k).padStart(9, '0')}`, object: 'invoice', number: String(9000 + k), type: 'credit', state: 'closed' }, currency: 'USD', amount: 10 + k, original_credit_payment_id: null, refund_transaction: k % 4 === 2 ? { id: `txnr${k}`, object: 'transaction', type: 'refund', status: 'success', amount: 10 + k, currency: 'USD' } : null, created_at: iso(T0 + k * 4 * DAY + 17 * 60000), updated_at: iso(T0 + k * 4 * DAY + 17 * 60000 + HOUR), voided_at: null }));
    data.sites = [{ id: 'recsite00001', object: 'site', subdomain: 'rosetta-test', mode: 'sandbox', public_api_key: 'recorded-public-key', address: { country: 'MK' }, settings: { billing_address_requirement: 'full', accepted_currencies: ['USD', 'EUR'], default_currency: 'USD' }, features: ['credit_memos'], created_at: iso(BEFORE), updated_at: iso(BEFORE), deleted_at: null }];
  };
  build();

  const list = (name, req) => {
    const q = req.query;
    const limit = Number(q.get('limit') || 20);
    if (!(Number.isInteger(limit) && limit >= 1 && limit <= 200)) return fail(400, 'invalid_request', 'limit must be between 1 and 200', [{ param: 'limit', message: 'must be between 1 and 200' }]);
    const sort = q.get('sort') || 'created_at';
    const order = q.get('order') || 'desc';
    if (!['created_at', 'updated_at'].includes(sort)) return fail(400, 'invalid_request', `sort must be one of created_at, updated_at`, [{ param: 'sort', message: 'is invalid' }]);
    if (!['asc', 'desc'].includes(order)) return fail(400, 'invalid_request', 'order must be one of asc, desc', [{ param: 'order', message: 'is invalid' }]);
    for (const p of ['begin_time', 'end_time']) if (q.has(p) && !ISO.test(q.get(p))) return fail(400, 'invalid_request', `${p} is not a valid ISO 8601 time`, [{ param: p, message: 'is invalid' }]);
    const begin = q.has('begin_time') ? Date.parse(q.get('begin_time')) : -Infinity;
    const end = q.has('end_time') ? Date.parse(q.get('end_time')) : Infinity;
    let rows = data[name].filter((r) => Date.parse(r[sort]) >= begin && Date.parse(r[sort]) <= end);
    rows = rows.map((r, i) => [r, i]).sort((a, b) => Date.parse(a[0][sort]) - Date.parse(b[0][sort]) || a[1] - b[1]).map(([r]) => r);
    if (order === 'desc') rows.reverse();
    let from = 0;
    if (q.has('cursor')) {
      const m = /^c(\d+):recorded$/.exec(Buffer.from(q.get('cursor'), 'base64').toString());
      if (!m) return fail(400, 'invalid_request', 'The cursor is invalid', [{ param: 'cursor', message: 'is invalid' }]);
      from = Number(m[1]);
    }
    const page = rows.slice(from, from + limit);
    const more = from + limit < rows.length;
    let next = null;
    if (more) {
      const nq = new URLSearchParams(q);
      nq.set('cursor', Buffer.from(`c${from + limit}:recorded`).toString('base64'));
      next = `${req.path}?${nq.toString()}`;
    }
    return { json: { object: 'list', has_more: more, next, data: page } };
  };

  const handler = (req) => {
    const accept = req.headers.accept || '';
    if (!/^application\/vnd\.recurly\.v2021-02-25(\+json)?$/.test(accept)) return { status: 406, json: { error: { type: 'invalid_api_version', message: 'A valid API version was not supplied in the Accept header.', acceptable_accept_headers: ['application/vnd.recurly.v2021-02-25', 'application/vnd.recurly.v2021-02-25+json'] } } };
    if (req.headers.authorization !== `Basic ${Buffer.from(`${API_KEY}:`).toString('base64')}`) return fail(401, 'unauthorized', 'The API key provided is invalid. Check the key under Integrations → API Credentials.');
    calls += 1;
    if (calls === 6) return { status: 429, headers: { 'X-RateLimit-Limit': '1000', 'X-RateLimit-Remaining': '0', 'X-RateLimit-Reset': String(Math.floor(Date.now() / 1000) + 1) }, json: { error: { type: 'rate_limited', message: 'You have made too many API requests in the last five minutes. Retry later.' } } };
    if (req.method !== 'GET') return fail(405, 'invalid_request', 'Method not allowed');
    const m = /^\/([a-z_]+)$/.exec(req.path);
    if (!m || !data[m[1]]) return fail(404, 'not_found', `Couldn't find a resource at ${req.path}`);
    return list(m[1], req);
  };

  return {
    apiKey: API_KEY,
    handler,
    reset: build,
    // Two new accounts, one changed and one closed; one subscription
    // canceled; three new invoices (three line items) and one paid; two new
    // transactions; one plan changed; one coupon expired; one credit payment.
    advance: () => {
      const now = Date.now();
      data.accounts.push(account(500, now - 600000), account(501, now - 540000));
      Object.assign(data.accounts.find((a) => a.code === 'customer-10'), { email: 'changed10@example.com', updated_at: iso(now - 120000) });
      Object.assign(data.accounts.find((a) => a.code === 'customer-20'), { state: 'inactive', deleted_at: iso(now - 100000), updated_at: iso(now - 100000) });
      Object.assign(data.subscriptions.find((s) => s.id === 'sub0000000002'), { state: 'canceled', canceled_at: iso(now - 300000), updated_at: iso(now - 300000) });
      for (let k = 600; k < 603; k += 1) {
        const inv = invoice(k, now - (1000 - (k - 600) * 100) * 1000);
        data.invoices.push(inv);
        data.line_items.push(lineItem(data.line_items.length, inv, 0));
      }
      Object.assign(data.invoices.find((i) => i.number === '1011'), { state: 'paid', paid: data.invoices.find((i) => i.number === '1011').total, balance: 0, closed_at: iso(now - 200000), updated_at: iso(now - 200000) });
      data.transactions.push(transaction(650, now - 850000), transaction(651, now - 750000));
      Object.assign(data.plans.find((p) => p.code === 'plan-2'), { name: 'Plan 2 (2026)', updated_at: iso(now - 400000) });
      Object.assign(data.coupons.find((c) => c.code === 'promo3'), { state: 'expired', expired_at: iso(now - 350000), updated_at: iso(now - 350000) });
      data.credit_payments.push({ ...data.credit_payments[0], id: 'cp99999999999', uuid: '99999999recordedcreditpayment000', created_at: iso(now - 250000), updated_at: iso(now - 250000) });
    },
  };
};

module.exports = { createRecurlyApi };
