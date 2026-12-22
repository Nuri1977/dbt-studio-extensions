'use strict';
// Recorded Stripe API for the tests: one sample object per type in the shape
// Stripe's API reference documents, made into a few hundred objects with
// different ids, creation times and amounts, served the way the list
// endpoints answer (newest first, created[gte]/created[lt], limit,
// starting_after, has_more, status=all for subscriptions). Not captured from
// a real account.

const KEY = 'sk_test_recorded';
const T0 = Date.parse('2025-01-01T00:00:00Z') / 1000;
const DAY = 86400;

const SAMPLES = {
  customer: { object: 'customer', address: { city: 'Skopje', country: 'MK', line1: 'Ulica 1', line2: null, postal_code: '1000', state: null }, balance: 0, currency: 'eur', default_source: null, delinquent: false, description: null, discount: null, email: 'jenny.rosen@example.com', invoice_prefix: '0759376C', invoice_settings: { custom_fields: null, default_payment_method: null, footer: null, rendering_options: null }, livemode: false, metadata: {}, name: 'Jenny Rosen', next_invoice_sequence: 1, phone: null, preferred_locales: [], shipping: null, tax_exempt: 'none', test_clock: null },
  charge: { object: 'charge', amount: 1099, amount_captured: 1099, amount_refunded: 0, application: null, application_fee: null, application_fee_amount: null, balance_transaction: 'txn_X', billing_details: { address: { city: null, country: null, line1: null, line2: null, postal_code: null, state: null }, email: null, name: null, phone: null }, calculated_statement_descriptor: 'ROSETTA', captured: true, currency: 'eur', customer: null, description: null, disputed: false, failure_balance_transaction: null, failure_code: null, failure_message: null, fraud_details: {}, livemode: false, metadata: {}, on_behalf_of: null, outcome: { network_status: 'approved_by_network', reason: null, risk_level: 'normal', risk_score: 32, seller_message: 'Payment complete.', type: 'authorized' }, paid: true, payment_intent: 'pi_X', payment_method: 'pm_X', payment_method_details: { card: { brand: 'visa', country: 'US', exp_month: 3, exp_year: 2027, funding: 'credit', last4: '4242', network: 'visa' }, type: 'card' }, receipt_email: null, receipt_number: null, receipt_url: 'https://pay.stripe.com/receipts/example', refunded: false, review: null, shipping: null, source_transfer: null, statement_descriptor: null, statement_descriptor_suffix: null, status: 'succeeded', transfer_data: null, transfer_group: null },
  payment_intent: { object: 'payment_intent', amount: 2000, amount_capturable: 0, amount_received: 2000, application: null, application_fee_amount: null, automatic_payment_methods: { enabled: true }, canceled_at: null, cancellation_reason: null, capture_method: 'automatic', client_secret: 'pi_X_secret_X', confirmation_method: 'automatic', currency: 'eur', customer: null, description: null, last_payment_error: null, latest_charge: 'ch_X', livemode: false, metadata: {}, next_action: null, on_behalf_of: null, payment_method: 'pm_X', payment_method_types: ['card'], receipt_email: null, setup_future_usage: null, shipping: null, statement_descriptor: null, status: 'succeeded', transfer_group: null },
  refund: { object: 'refund', amount: 100, balance_transaction: 'txn_X', charge: 'ch_X', currency: 'eur', description: null, metadata: {}, payment_intent: 'pi_X', reason: 'requested_by_customer', receipt_number: null, status: 'succeeded' },
  invoice: { object: 'invoice', account_country: 'MK', account_name: 'Rosetta Test', amount_due: 1500, amount_paid: 1500, amount_remaining: 0, amount_shipping: 0, attempt_count: 1, attempted: true, auto_advance: false, automatic_tax: { enabled: false, liability: null, status: null }, billing_reason: 'subscription_cycle', collection_method: 'charge_automatically', currency: 'eur', customer: 'cus_X', customer_email: 'jenny.rosen@example.com', customer_name: 'Jenny Rosen', description: null, discounts: [], due_date: null, ending_balance: 0, footer: null, hosted_invoice_url: 'https://invoice.stripe.com/i/example', invoice_pdf: 'https://pay.stripe.com/invoice/example/pdf', lines: { object: 'list', data: [{ id: 'il_X', object: 'line_item', amount: 1500, currency: 'eur', description: '1 × Basic (at €15.00 / month)', quantity: 1 }], has_more: false, total_count: 1, url: '/v1/invoices/in_X/lines' }, livemode: false, metadata: {}, next_payment_attempt: null, number: 'ABC-0001', paid_out_of_band: false, parent: { subscription_details: { subscription: 'sub_X' }, type: 'subscription_details' }, period_end: 0, period_start: 0, receipt_number: null, starting_balance: 0, status: 'paid', status_transitions: { finalized_at: 0, marked_uncollectible_at: null, paid_at: 0, voided_at: null }, subtotal: 1500, total: 1500, total_taxes: [], webhooks_delivered_at: 0 },
  subscription: { object: 'subscription', application: null, billing_cycle_anchor: 0, cancel_at: null, cancel_at_period_end: false, canceled_at: null, cancellation_details: { comment: null, feedback: null, reason: null }, collection_method: 'charge_automatically', currency: 'eur', customer: 'cus_X', days_until_due: null, default_payment_method: null, description: null, discounts: [], ended_at: null, items: { object: 'list', data: [{ id: 'si_X', object: 'subscription_item', current_period_end: 0, current_period_start: 0, price: { id: 'price_X', object: 'price', unit_amount: 1500 }, quantity: 1 }], has_more: false, total_count: 1, url: '/v1/subscription_items?subscription=sub_X' }, latest_invoice: 'in_X', livemode: false, metadata: {}, pause_collection: null, schedule: null, start_date: 0, status: 'active', trial_end: null, trial_start: null },
  product: { object: 'product', active: true, default_price: null, description: 'A monthly plan', images: [], livemode: false, marketing_features: [], metadata: {}, name: 'Basic plan', package_dimensions: null, shippable: null, statement_descriptor: null, tax_code: null, type: 'service', unit_label: null, updated: 0, url: null },
  price: { object: 'price', active: true, billing_scheme: 'per_unit', currency: 'eur', livemode: false, lookup_key: null, metadata: {}, nickname: null, product: 'prod_X', recurring: { aggregate_usage: null, interval: 'month', interval_count: 1, trial_period_days: null, usage_type: 'licensed' }, tax_behavior: 'unspecified', tiers_mode: null, transform_quantity: null, type: 'recurring', unit_amount: 1500, unit_amount_decimal: '1500' },
  balance_transaction: { object: 'balance_transaction', amount: 1099, available_on: 0, currency: 'eur', description: null, exchange_rate: null, fee: 62, fee_details: [{ amount: 62, application: null, currency: 'eur', description: 'Stripe processing fees', type: 'stripe_fee' }], net: 1037, reporting_category: 'charge', source: 'ch_X', status: 'available', type: 'charge' },
  payout: { object: 'payout', amount: 50000, arrival_date: 0, automatic: true, balance_transaction: 'txn_X', currency: 'eur', description: 'STRIPE PAYOUT', destination: 'ba_X', failure_balance_transaction: null, failure_code: null, failure_message: null, livemode: false, metadata: {}, method: 'standard', original_payout: null, reconciliation_status: 'completed', reversed_by: null, source_type: 'card', statement_descriptor: null, status: 'paid', type: 'bank_account' },
  dispute: { object: 'dispute', amount: 1000, balance_transactions: [], charge: 'ch_X', currency: 'eur', evidence: { customer_name: null, product_description: null }, evidence_details: { due_by: 0, has_evidence: false, past_due: false, submission_count: 0 }, is_charge_refundable: true, livemode: false, metadata: {}, payment_intent: 'pi_X', reason: 'general', status: 'warning_needs_response' },
  event: { object: 'event', api_version: '2026-09-30.endive', data: { object: { id: 'cus_X', object: 'customer', email: 'jenny.rosen@example.com' }, previous_attributes: { email: 'old@example.com' } }, livemode: false, pending_webhooks: 0, request: { id: 'req_X', idempotency_key: null }, type: 'customer.updated' },
};

const RESOURCES = {
  customers: ['customer', 'cus', 120],
  charges: ['charge', 'ch', 260],
  payment_intents: ['payment_intent', 'pi', 250],
  refunds: ['refund', 're', 12],
  invoices: ['invoice', 'in', 140],
  subscriptions: ['subscription', 'sub', 45],
  products: ['product', 'prod', 6],
  prices: ['price', 'price', 9],
  balance_transactions: ['balance_transaction', 'txn', 270],
  payouts: ['payout', 'po', 24],
  disputes: ['dispute', 'dp', 3],
  events: ['event', 'evt', 40],
};

// Seconds-valued fields of the samples, set relative to the object's creation.
const TIMES = ['billing_cycle_anchor', 'start_date', 'period_start', 'period_end', 'webhooks_delivered_at', 'updated', 'available_on', 'arrival_date'];

const make = (resource, i, created) => {
  const [type, prefix] = RESOURCES[resource];
  const o = JSON.parse(JSON.stringify(SAMPLES[type]));
  o.id = `${prefix}_rec${String(i).padStart(5, '0')}`;
  o.created = created;
  for (const k of TIMES) if (k in o) o[k] = created + (k === 'period_end' || k === 'available_on' ? 2 * DAY : 0);
  if ('amount' in o) o.amount = 500 + ((i * 137) % 9500);
  if (type === 'customer') {
    o.email = `customer${i}@example.com`;
    o.name = `Customer ${i}`;
    o.metadata = { segment: i % 2 ? 'smb' : 'enterprise' };
  }
  if (type === 'charge' && i % 23 === 0) Object.assign(o, { status: 'failed', paid: false, captured: false, failure_code: 'card_declined', failure_message: 'Your card was declined.' });
  if (type === 'subscription' && i % 9 === 0) Object.assign(o, { status: 'canceled', canceled_at: created + 40 * DAY, ended_at: created + 40 * DAY });
  return o;
};

// The objects of each list, spread over 2025-01-01 to 2026-12-01.
const build = () => {
  const data = {};
  for (const [resource, [, , count]] of Object.entries(RESOURCES)) {
    data[resource] = Array.from({ length: count }, (_, i) => make(resource, i + 1, T0 + Math.floor((i * (700 * DAY)) / count)));
  }
  return data;
};

const createStripeApi = () => {
  let data = build();
  const handler = (req) => {
    const auth = req.headers.authorization || '';
    if (auth !== `Bearer ${KEY}`) {
      return { status: 401, json: { error: { message: `Invalid API Key provided: ${auth.replace(/^Bearer /, '').slice(0, 8)}****`, type: 'invalid_request_error' } } };
    }
    const m = /^\/v1\/([a-z_]+)$/.exec(req.path);
    if (!m || !data[m[1]]) return { status: 404, json: { error: { message: `Unrecognized request URL (GET: ${req.path}).`, type: 'invalid_request_error' } } };
    const q = req.query;
    const limit = Math.min(Number(q.get('limit') || 10), 100);
    const gte = q.has('created[gte]') ? Number(q.get('created[gte]')) : -Infinity;
    const lt = q.has('created[lt]') ? Number(q.get('created[lt]')) : Infinity;
    let rows = data[m[1]].filter((o) => o.created >= gte && o.created < lt);
    if (m[1] === 'subscriptions' && q.get('status') !== 'all') rows = rows.filter((o) => o.status !== 'canceled');
    rows.sort((a, b) => b.created - a.created || (a.id < b.id ? 1 : -1));
    const after = q.get('starting_after');
    if (after) rows = rows.slice(rows.findIndex((o) => o.id === after) + 1);
    return { json: { object: 'list', url: req.path, has_more: rows.length > limit, data: rows.slice(0, limit) } };
  };
  return {
    key: KEY,
    handler,
    reset: () => {
      data = build();
    },
    // New objects created a minute ago, as on a working account.
    advance: () => {
      const now = Math.floor(Date.now() / 1000) - 60;
      const add = { customers: 3, charges: 7, payment_intents: 7, balance_transactions: 7, invoices: 2, events: 10 };
      for (const [resource, k] of Object.entries(add)) {
        const start = data[resource].length;
        for (let j = 1; j <= k; j += 1) data[resource].push(make(resource, start + j, now - k + j));
      }
    },
    data: () => data,
  };
};

module.exports = { createStripeApi, RESOURCES, KEY };
