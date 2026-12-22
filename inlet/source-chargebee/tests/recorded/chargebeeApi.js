'use strict';
// Recorded Chargebee API v2 for the tests, in the shape of Chargebee's API
// reference: https://{site}.chargebee.com/api/v2, HTTP Basic with the API key
// as the user name and an empty password. List endpoints answer
// { list: [{ customer: {...} }, ...], next_offset }, each record wrapped in
// an object named after its kind (a subscription comes with its customer and
// card beside it); next_offset is there only while more pages follow and goes
// back as offset. limit 1 to 100 (default 10). Filters
// updated_at[after] (strictly after, Unix seconds) and occurred_at[after] for
// events; sort_by[asc] with the attributes each list allows (updated_at for
// customers, subscriptions, invoices, transactions, items and item prices;
// date for credit notes; created_at for coupons; occurred_at for events; none
// for the Product catalog 1.0 plans and addons, which this site, on catalog
// 2.0, refuses with configuration_incompatible); include_deleted adds deleted
// records (deleted: true). Times are Unix seconds, amounts in cents. Errors as
// { message, type, api_error_code, error_code, error_msg, http_status_code },
// and one 429 api_request_limit_exceeded. Not captured from a real account.

const SITE = 'rosetta-test';
const API_KEY = 'recorded-chargebee-key';
const HOUR = 3600;
const DAY = 24 * HOUR;
const T0 = Date.parse('2025-01-01T00:00:00Z') / 1000;
const BEFORE = Date.parse('2024-06-01T00:00:00Z') / 1000;

const fail = (status, type, code, message) => ({ status, json: { message, type, api_error_code: code, error_code: code, error_msg: message, http_status_code: status } });

const createChargebeeApi = () => {
  let data;
  let calls = 0;

  const customer = (k, at, extra = {}) => ({
    id: `cust_rec_${String(k).padStart(4, '0')}`,
    first_name: 'Customer',
    last_name: String(k),
    email: `customer${k}@example.com`,
    company: k % 3 ? `Company ${k % 40}` : undefined,
    auto_collection: k % 5 ? 'on' : 'off',
    net_term_days: k % 5 ? 0 : 30,
    allow_direct_debit: false,
    created_at: at - DAY,
    taxability: 'taxable',
    updated_at: at,
    locale: k % 4 ? undefined : 'de',
    pii_cleared: 'active',
    channel: 'web',
    resource_version: at * 1000,
    deleted: false,
    object: 'customer',
    billing_address: { first_name: 'Customer', last_name: String(k), line1: `${k} Main St`, city: 'Skopje', country: 'MK', validation_status: 'not_validated', object: 'billing_address' },
    card_status: k % 3 ? 'valid' : 'no_card',
    promotional_credits: 0,
    refundable_credits: k % 17 === 0 ? 500 : 0,
    excess_payments: 0,
    unbilled_charges: 0,
    preferred_currency_code: k % 9 === 0 ? 'EUR' : 'USD',
    meta_data: k % 10 === 0 ? { segment: 'enterprise' } : undefined,
    ...extra,
  });

  const subscription = (k, at, extra = {}) => ({
    id: `sub_rec_${String(k).padStart(4, '0')}`,
    customer_id: `cust_rec_${String(k % 300).padStart(4, '0')}`,
    status: ['active', 'active', 'active', 'in_trial', 'non_renewing', 'cancelled', 'paused'][k % 7],
    currency_code: 'USD',
    billing_period: 1,
    billing_period_unit: k % 4 ? 'month' : 'year',
    start_date: at - 30 * DAY,
    started_at: at - 30 * DAY,
    activated_at: at - 30 * DAY,
    current_term_start: at - 2 * DAY,
    current_term_end: at + 28 * DAY,
    next_billing_at: at + 28 * DAY,
    created_at: at - 30 * DAY,
    updated_at: at,
    has_scheduled_changes: false,
    auto_collection: 'on',
    channel: 'web',
    resource_version: at * 1000,
    deleted: false,
    object: 'subscription',
    mrr: k % 4 ? 2900 + (k % 5) * 1000 : Math.round((29000 + (k % 5) * 10000) / 12),
    due_invoices_count: k % 11 === 0 ? 1 : 0,
    total_dues: k % 11 === 0 ? 2900 : 0,
    subscription_items: [
      { item_price_id: `plan-${k % 6}-USD-${k % 4 ? 'monthly' : 'yearly'}`, item_type: 'plan', quantity: 1 + (k % 3), unit_price: 2900 + (k % 5) * 1000, amount: (1 + (k % 3)) * (2900 + (k % 5) * 1000), free_quantity: 0, object: 'subscription_item' },
      ...(k % 5 === 0 ? [{ item_price_id: 'seats-USD-monthly', item_type: 'addon', quantity: 3, unit_price: 500, amount: 1500, object: 'subscription_item' }] : []),
    ],
    ...(k % 7 === 5 ? { cancelled_at: at, cancel_reason_code: 'Too expensive' } : {}),
    ...(k % 8 === 0 ? { coupons: [{ coupon_id: 'WELCOME10', apply_till: at + 90 * DAY, applied_count: 1, coupon_code: 'WELCOME10', object: 'coupon' }] } : {}),
    ...extra,
  });

  const invoice = (k, at, extra = {}) => {
    const sub = 2900 + (k % 5) * 1000;
    const tax = Math.round(sub * 0.18);
    const paid = k % 9 !== 0;
    return {
      id: String(10000 + k),
      customer_id: `cust_rec_${String(k % 300).padStart(4, '0')}`,
      subscription_id: `sub_rec_${String(k % 250).padStart(4, '0')}`,
      recurring: true,
      status: paid ? 'paid' : 'payment_due',
      price_type: 'tax_exclusive',
      date: at,
      due_date: at,
      net_term_days: 0,
      exchange_rate: 1.0,
      total: sub + tax,
      amount_paid: paid ? sub + tax : 0,
      amount_adjusted: 0,
      write_off_amount: 0,
      credits_applied: 0,
      amount_due: paid ? 0 : sub + tax,
      paid_at: paid ? at + 60 : undefined,
      dunning_status: paid ? undefined : 'in_progress',
      updated_at: at + 60,
      resource_version: (at + 60) * 1000,
      deleted: false,
      object: 'invoice',
      first_invoice: k < 250,
      amount_to_collect: paid ? 0 : sub + tax,
      round_off_amount: 0,
      new_sales_amount: k < 250 ? sub : 0,
      has_advance_charges: false,
      currency_code: 'USD',
      base_currency_code: 'USD',
      is_gifted: false,
      term_finalized: true,
      channel: 'web',
      tax,
      sub_total: sub,
      line_items: [{ id: `li_rec_${k}`, date_from: at, date_to: at + 30 * DAY, unit_amount: sub, quantity: 1, amount: sub, pricing_model: 'flat_fee', is_taxed: true, tax_amount: tax, object: 'line_item', subscription_id: `sub_rec_${String(k % 250).padStart(4, '0')}`, customer_id: `cust_rec_${String(k % 300).padStart(4, '0')}`, description: `Plan ${k % 6}`, entity_type: 'plan_item_price', entity_id: `plan-${k % 6}-USD-monthly`, discount_amount: 0, item_level_discount_amount: 0 }],
      taxes: [{ name: 'VAT', amount: tax, description: 'VAT @ 18%', object: 'tax' }],
      linked_payments: paid ? [{ txn_id: `txn_rec_${String(k).padStart(5, '0')}`, applied_amount: sub + tax, applied_at: at + 60, txn_status: 'success', txn_date: at + 60, txn_amount: sub + tax }] : [],
      applied_credits: [],
      billing_address: { first_name: 'Customer', last_name: String(k % 300), country: 'MK', object: 'billing_address' },
      ...extra,
    };
  };

  const transaction = (k, at, extra = {}) => {
    const refund = k % 30 === 29;
    return {
      id: `txn_rec_${String(k).padStart(5, '0')}`,
      customer_id: `cust_rec_${String(k % 300).padStart(4, '0')}`,
      subscription_id: `sub_rec_${String(k % 250).padStart(4, '0')}`,
      gateway_account_id: 'gw_rec_stripe',
      payment_source_id: `pm_rec_${k % 300}`,
      payment_method: 'card',
      gateway: 'stripe',
      type: refund ? 'refund' : 'payment',
      date: at,
      settled_at: at + 2 * DAY,
      exchange_rate: 1.0,
      amount: 3422 + (k % 5) * 1180,
      id_at_gateway: `ch_rec_${k}`,
      status: k % 43 === 0 ? 'failure' : 'success',
      ...(k % 43 === 0 ? { error_code: 'card_declined', error_text: 'Your card was declined.' } : {}),
      updated_at: at + 30,
      resource_version: (at + 30) * 1000,
      deleted: false,
      object: 'transaction',
      masked_card_number: '************4242',
      currency_code: 'USD',
      base_currency_code: 'USD',
      amount_unused: 0,
      linked_invoices: refund ? [] : [{ invoice_id: String(10000 + k), applied_amount: 3422 + (k % 5) * 1180, applied_at: at, invoice_date: at, invoice_total: 3422 + (k % 5) * 1180, invoice_status: 'paid' }],
      linked_refunds: [],
      ...(refund ? { linked_credit_notes: [{ cn_id: `CN-${k}`, applied_amount: 3422, applied_at: at, cn_reason_code: 'product_unsatisfactory', cn_date: at, cn_total: 3422, cn_status: 'refunded', cn_reference_invoice_id: String(10000 + k - 1) }] } : {}),
      ...extra,
    };
  };

  const creditNote = (k, at) => ({
    id: `CN-${String(k).padStart(4, '0')}`,
    customer_id: `cust_rec_${String(k * 7 % 300).padStart(4, '0')}`,
    subscription_id: `sub_rec_${String(k * 7 % 250).padStart(4, '0')}`,
    reference_invoice_id: String(10000 + k * 11),
    type: k % 3 ? 'refundable' : 'adjustment',
    reason_code: 'product_unsatisfactory',
    create_reason_code: 'Product Unsatisfactory',
    status: k % 3 ? 'refunded' : 'adjusted',
    date: at,
    price_type: 'tax_exclusive',
    exchange_rate: 1.0,
    total: 1200 + k * 10,
    amount_allocated: k % 3 ? 0 : 1200 + k * 10,
    amount_refunded: k % 3 ? 1200 + k * 10 : 0,
    amount_available: 0,
    refunded_at: k % 3 ? at + HOUR : undefined,
    generated_at: at,
    updated_at: at + HOUR,
    channel: 'web',
    resource_version: (at + HOUR) * 1000,
    deleted: false,
    object: 'credit_note',
    currency_code: 'USD',
    base_currency_code: 'USD',
    sub_total: 1200 + k * 10,
    line_items: [{ id: `cnli_rec_${k}`, unit_amount: 1200 + k * 10, quantity: 1, amount: 1200 + k * 10, object: 'line_item', description: 'Refund', entity_type: 'adhoc' }],
    allocations: [],
    linked_refunds: k % 3 ? [{ txn_id: `txn_rec_r${k}`, applied_amount: 1200 + k * 10, applied_at: at + HOUR, txn_status: 'success', txn_date: at + HOUR, txn_amount: 1200 + k * 10 }] : [],
    taxes: [],
  });

  const event = (k, at, kind = 'customer_changed', content = null) => ({
    id: `ev_rec_${String(k).padStart(5, '0')}`,
    occurred_at: at,
    source: ['admin_console', 'api', 'scheduled_job', 'system'][k % 4],
    user: k % 4 === 0 ? 'admin@example.com' : undefined,
    object: 'event',
    api_version: 'v2',
    content: content || { customer: { id: `cust_rec_${String(k % 300).padStart(4, '0')}`, email: `customer${k % 300}@example.com`, updated_at: at, object: 'customer' } },
    event_type: kind,
    webhook_status: 'not_configured',
    webhooks: [],
  });

  const build = () => {
    // 320 customers: 20 last changed in 2024 (before the start date), 300
    // every 12 hours from January 2025; 6 of them deleted.
    const customers = [];
    for (let k = 0; k < 20; k += 1) customers.push(customer(1000 + k, BEFORE + k * DAY));
    for (let k = 0; k < 300; k += 1) customers.push(customer(k, T0 + k * 12 * HOUR + 5 * 60, k % 50 === 49 ? { deleted: true } : {}));
    const subscriptions = Array.from({ length: 250 }, (_, k) => subscription(k, T0 + k * 14 * HOUR + 7 * 60));
    // 480 invoices every 8 hours; 600 transactions every 6 hours.
    const invoices = Array.from({ length: 480 }, (_, k) => invoice(k, T0 + k * 8 * HOUR + 11 * 60));
    const transactions = Array.from({ length: 600 }, (_, k) => transaction(k, T0 + k * 6 * HOUR + 13 * 60));
    const creditNotes = Array.from({ length: 45 }, (_, k) => creditNote(k, T0 + k * 3 * DAY + 17 * 60));
    const items = [
      ...Array.from({ length: 6 }, (_, k) => ({ id: `plan-${k}`, name: `Plan ${k}`, external_name: `Plan ${k}`, description: `Tier ${k}`, status: k === 5 ? 'archived' : 'active', resource_version: (T0 + k * DAY) * 1000, updated_at: T0 + k * DAY, item_family_id: 'saas', type: 'plan', is_shippable: false, is_giftable: false, enabled_for_checkout: true, enabled_in_portal: true, item_applicability: 'all', metered: false, channel: 'web', object: 'item', ...(k === 5 ? { archived_at: T0 + k * DAY } : {}), metadata: k === 0 ? { featured: true } : undefined })),
      { id: 'seats', name: 'Extra seats', external_name: 'Seats', status: 'active', resource_version: (T0 + 10 * DAY) * 1000, updated_at: T0 + 10 * DAY, item_family_id: 'saas', type: 'addon', unit: 'seat', is_shippable: false, is_giftable: false, enabled_for_checkout: true, enabled_in_portal: true, item_applicability: 'all', metered: false, channel: 'web', object: 'item' },
      { id: 'onboarding', name: 'Onboarding', external_name: 'Onboarding', status: 'active', resource_version: (T0 + 11 * DAY) * 1000, updated_at: T0 + 11 * DAY, item_family_id: 'saas', type: 'charge', is_shippable: false, is_giftable: false, enabled_for_checkout: true, enabled_in_portal: false, item_applicability: 'all', metered: false, channel: 'web', object: 'item' },
    ];
    const itemPrices = [];
    for (let k = 0; k < 6; k += 1) {
      for (const [period, unit] of [['monthly', 'month'], ['yearly', 'year']]) {
        for (const cur of ['USD', 'EUR']) {
          const at = T0 + k * DAY + itemPrices.length * 60;
          itemPrices.push({ id: `plan-${k}-${cur}-${period}`, name: `Plan ${k} ${cur} ${period}`, item_family_id: 'saas', item_id: `plan-${k}`, status: 'active', external_name: `Plan ${k}`, pricing_model: 'per_unit', price: (2900 + k * 1000) * (unit === 'year' ? 10 : 1), period: 1, period_unit: unit, trial_period: k === 0 ? 14 : undefined, trial_period_unit: k === 0 ? 'day' : undefined, trial_end_action: k === 0 ? 'site_default' : undefined, free_quantity: 0, channel: 'web', resource_version: at * 1000, updated_at: at, created_at: at, is_taxable: true, item_type: 'plan', currency_code: cur, object: 'item_price', tax_detail: { tax_profile_id: 'standard' } });
        }
      }
    }
    itemPrices.push({ id: 'seats-USD-monthly', name: 'Seats USD monthly', item_family_id: 'saas', item_id: 'seats', status: 'active', pricing_model: 'tiered', period: 1, period_unit: 'month', free_quantity: 0, channel: 'web', resource_version: (T0 + 10 * DAY) * 1000, updated_at: T0 + 10 * DAY, created_at: T0 + 10 * DAY, is_taxable: true, item_type: 'addon', currency_code: 'USD', object: 'item_price', tiers: [{ starting_unit: 1, ending_unit: 10, price: 500, object: 'tier' }, { starting_unit: 11, price: 400, object: 'tier' }] });
    const coupons = Array.from({ length: 12 }, (_, k) => ({ id: k === 0 ? 'WELCOME10' : `PROMO${k}`, name: k === 0 ? 'Welcome 10%' : `Promo ${k}`, discount_type: k % 2 ? 'fixed_amount' : 'percentage', ...(k % 2 ? { discount_amount: 500 + k * 100, currency_code: 'USD' } : { discount_percentage: 10 + k }), duration_type: k % 3 ? 'limited_period' : 'one_time', ...(k % 3 ? { period: 3, period_unit: 'month' } : {}), status: k === 11 ? 'archived' : 'active', apply_on: 'invoice_amount', created_at: T0 + k * 9 * DAY, updated_at: T0 + k * 9 * DAY + HOUR, resource_version: (T0 + k * 9 * DAY + HOUR) * 1000, object: 'coupon', redemptions: k * 3, max_redemptions: k % 4 ? undefined : 100, item_constraints: [{ item_type: 'plan', constraint: 'all' }] }));
    // 700 events every 9 hours.
    const events = Array.from({ length: 700 }, (_, k) => event(k, T0 + k * 9 * HOUR + 19 * 60, ['customer_changed', 'subscription_renewed', 'invoice_generated', 'payment_succeeded'][k % 4]));
    data = { customers, subscriptions, invoices, transactions, credit_notes: creditNotes, items, item_prices: itemPrices, coupons, events };
  };
  build();

  // Each list: its wrapper name, the sort attributes it allows, its filter
  // field and whether include_deleted applies.
  const LISTS = {
    customers: { key: 'customer', sorts: ['created_at', 'updated_at'], deleted: true },
    subscriptions: { key: 'subscription', sorts: ['created_at', 'updated_at'], deleted: true, around: (r) => ({ customer: data.customers.find((c) => c.id === r.customer_id) || { id: r.customer_id, object: 'customer' }, card: { status: 'valid', gateway: 'stripe', last4: '4242', object: 'card', customer_id: r.customer_id } }) },
    invoices: { key: 'invoice', sorts: ['date', 'updated_at'], deleted: true },
    credit_notes: { key: 'credit_note', sorts: ['date'], deleted: true },
    transactions: { key: 'transaction', sorts: ['date', 'updated_at'], deleted: true },
    items: { key: 'item', sorts: ['name', 'id', 'updated_at'], deleted: false },
    item_prices: { key: 'item_price', sorts: ['name', 'id', 'updated_at'], deleted: false },
    coupons: { key: 'coupon', sorts: ['created_at'], deleted: false },
    events: { key: 'event', sorts: ['occurred_at'], deleted: false, time: 'occurred_at' },
  };

  const list = (name, req) => {
    const spec = LISTS[name];
    const limit = Number(req.query.get('limit') || 10);
    if (!(Number.isInteger(limit) && limit >= 1 && limit <= 100)) return fail(400, 'invalid_request', 'param_wrong_value', 'limit : cannot be more than 100');
    const asc = req.query.get('sort_by[asc]');
    const desc = req.query.get('sort_by[desc]');
    const sortBy = asc || desc;
    if (sortBy && !spec.sorts.includes(sortBy)) return fail(400, 'invalid_request', 'param_wrong_value', `sort_by[${asc ? 'asc' : 'desc'}] : invalid value ${sortBy}`);
    const timeField = spec.time || 'updated_at';
    for (const [k] of req.query) {
      if (/\[after\]$/.test(k) && k !== `${timeField}[after]`) return fail(400, 'invalid_request', 'param_not_allowed', `${k} : is not allowed`);
    }
    const after = req.query.get(`${timeField}[after]`);
    if (after !== null && !/^\d+$/.test(after)) return fail(400, 'invalid_request', 'param_wrong_value', `${timeField}[after] : invalid timestamp`);
    const withDeleted = req.query.get('include_deleted') === 'true';
    let rows = data[name].filter((r) => (after === null || (r[timeField] !== undefined && r[timeField] > Number(after))) && (!spec.deleted || withDeleted || !r.deleted));
    const field = sortBy || (name === 'events' ? 'occurred_at' : name === 'invoices' || name === 'credit_notes' || name === 'transactions' ? 'date' : name === 'items' || name === 'item_prices' ? 'id' : 'created_at');
    rows = rows.map((r, i) => [r, i]).sort((a, b) => (a[0][field] < b[0][field] ? -1 : a[0][field] > b[0][field] ? 1 : a[1] - b[1])).map(([r]) => r);
    if (desc) rows.reverse();
    let from = 0;
    const offset = req.query.get('offset');
    if (offset) {
      let parsed;
      try {
        parsed = JSON.parse(offset);
      } catch (e) {
        parsed = null;
      }
      if (!Array.isArray(parsed) || !/^\d+$/.test(parsed[1] || '')) return fail(400, 'invalid_request', 'param_wrong_value', 'offset : invalid value');
      from = Number(parsed[1]);
    }
    const page = rows.slice(from, from + limit);
    const out = { list: page.map((r) => ({ [spec.key]: r, ...(spec.around ? spec.around(r) : {}) })) };
    if (from + limit < rows.length) out.next_offset = JSON.stringify([String((page[page.length - 1][field] || 0) * 1000), String(from + limit)]);
    return { json: out };
  };

  const handler = (req) => {
    if (req.headers.authorization !== `Basic ${Buffer.from(`${API_KEY}:`).toString('base64')}`) return fail(401, 'invalid_request', 'api_authentication_failed', 'Sorry, authentication failed. Invalid api key');
    calls += 1;
    if (calls === 5) return { status: 429, json: { message: 'Sorry, access has been blocked temporarily due to request count exceeding acceptable limits. Please try after some time.', type: 'invalid_request', api_error_code: 'api_request_limit_exceeded', error_code: 'api_request_limit_exceeded', error_msg: 'Sorry, access has been blocked temporarily due to request count exceeding acceptable limits. Please try after some time.', http_status_code: 429 } };
    if (req.method !== 'GET') return fail(405, 'invalid_request', 'http_method_not_supported', 'Sorry, the http method is not supported for this url');
    const m = /^\/api\/v2\/([a-z_]+)$/.exec(req.path);
    if (!m) return fail(404, 'invalid_request', 'resource_not_found', 'Sorry, we couldn\'t find that resource');
    if (m[1] === 'plans' || m[1] === 'addons') return fail(400, 'invalid_request', 'configuration_incompatible', 'Product catalog 1.0 operations are not available for this site, which uses Product catalog 2.0.');
    if (!LISTS[m[1]]) return fail(404, 'invalid_request', 'resource_not_found', 'Sorry, we couldn\'t find that resource');
    return list(m[1], req);
  };

  return {
    site: SITE,
    apiKey: API_KEY,
    handler,
    reset: build,
    // Three new customers, one changed and one deleted; one subscription
    // cancelled; two new invoices and one paid; two new transactions; one new
    // credit note; one item price changed; eight new events.
    advance: () => {
      const now = Math.floor(Date.now() / 1000);
      for (let k = 0; k < 3; k += 1) data.customers.push(customer(500 + k, now - 600 + k * 60));
      Object.assign(data.customers.find((c) => c.id === 'cust_rec_0010'), { email: 'changed10@example.com', updated_at: now - 120, resource_version: (now - 120) * 1000 });
      Object.assign(data.customers.find((c) => c.id === 'cust_rec_0020'), { deleted: true, updated_at: now - 100, resource_version: (now - 100) * 1000 });
      Object.assign(data.subscriptions.find((s) => s.id === 'sub_rec_0003'), { status: 'cancelled', cancelled_at: now - 300, cancel_reason_code: 'Not needed', updated_at: now - 300 });
      data.invoices.push(invoice(480, now - 900), invoice(481, now - 800));
      Object.assign(data.invoices.find((i) => i.id === '10009'), { status: 'paid', amount_paid: data.invoices.find((i) => i.id === '10009').total, amount_due: 0, amount_to_collect: 0, paid_at: now - 200, dunning_status: undefined, updated_at: now - 200 });
      data.transactions.push(transaction(600, now - 850), transaction(601, now - 750));
      data.credit_notes.push(creditNote(45, now - 2 * HOUR));
      Object.assign(data.item_prices.find((p) => p.id === 'plan-1-USD-monthly'), { price: 4400, updated_at: now - 400 });
      for (let k = 0; k < 8; k += 1) data.events.push(event(800 + k, now - 1000 + k * 100, 'subscription_cancelled', { subscription: { id: 'sub_rec_0003', status: 'cancelled', object: 'subscription' } }));
    },
  };
};

module.exports = { createChargebeeApi };
