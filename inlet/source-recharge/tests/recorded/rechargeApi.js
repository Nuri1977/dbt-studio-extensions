'use strict';
// Recorded Recharge API (version 2021-11, which Recharge now also calls v2)
// for the tests, written from Recharge's own API reference, in the shapes it
// documents. It was NOT captured from a real store: every record below is
// sample data.
//
// https://api.rechargeapps.com, with the token in X-Recharge-Access-Token and
// the version in X-Recharge-Version (2021-11 or v2; an unknown version answers
// 426). GET /token_information answers { token_information: { name, scopes,
// contact_email, expires_at } }. Lists answer { <resource>: [...],
// next_cursor, previous_cursor } (the orders example in the reference names
// them next and previous, so orders answer that way here); limit 1 to 250
// (default 50). Filters updated_at_min (records updated after it) and
// sort_by (updated_at-asc and the others each list allows); when cursor is
// sent, limit is the only other parameter allowed. Times are ISO 8601 with an
// offset, days (next_charge_scheduled_at, a charge's scheduled_at) are
// YYYY-MM-DD, and amounts are text ("29.00"). Errors as { errors } or, for a
// refused token, { error, error_description }; one 429.

const TOKEN = 'recorded-recharge-token';
const MIN = 60 * 1000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const T0 = Date.parse('2025-01-01T00:00:00Z');
const OLD = Date.parse('2024-04-01T00:00:00Z');

const iso = (ms) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, '+00:00');
const day = (ms) => new Date(ms).toISOString().slice(0, 10);
const money = (n) => n.toFixed(2);
const ext = (v) => ({ ecommerce: String(v) });

const createRechargeApi = () => {
  let data;
  let calls = 0;

  const customer = (k, at, extra = {}) => ({
    id: 1000 + k,
    analytics_data: { utm_params: [] },
    apply_credit_to_next_checkout_charge: false,
    apply_credit_to_next_recurring_charge: false,
    created_at: iso(at - DAY),
    email: `subscriber${k}@example.com`,
    external_customer_id: ext(7000000 + k),
    first_charge_processed_at: iso(at - DAY + HOUR),
    first_name: 'Subscriber',
    has_payment_method_in_dunning: k % 23 === 0,
    has_valid_payment_method: k % 23 !== 0,
    hash: `hash${k}`,
    last_name: String(k),
    phone: null,
    subscriptions_active_count: k % 5 ? 1 : 0,
    subscriptions_total_count: 1 + (k % 2),
    subscription_related_charge_streak: k % 12,
    tax_exempt: false,
    total_processed_charge_count: k % 12,
    recharge_lifetime_value_total_amount_store_default_currency: money((k % 12) * 29),
    updated_at: iso(at),
    ...extra,
  });

  const address = (k, at, extra = {}) => ({
    id: 2000 + k,
    customer_id: 1000 + (k % 400),
    payment_method_id: 3000 + (k % 400),
    address1: `${k} Main St`,
    address2: null,
    city: 'Skopje',
    company: null,
    country_code: 'MK',
    first_name: 'Subscriber',
    last_name: String(k % 400),
    order_attributes: [],
    order_note: null,
    phone: null,
    presentment_currency: 'USD',
    province: null,
    zip: '1000',
    discounts: k % 10 === 0 ? [{ id: 9001 }] : [],
    shipping_lines_override: null,
    created_at: iso(at - HOUR),
    updated_at: iso(at),
    ...extra,
  });

  const subscription = (k, at, extra = {}) => ({
    id: 4000 + k,
    address_id: 2000 + (k % 450),
    customer_id: 1000 + (k % 400),
    analytics_data: { utm_params: [] },
    cancellation_reason: null,
    cancellation_reason_comments: null,
    cancelled_at: null,
    charge_interval_frequency: k % 3 ? 1 : 2,
    created_at: iso(at - DAY),
    expire_after_specific_number_of_charges: null,
    external_product_id: ext(8000 + (k % 24)),
    external_variant_id: ext(9000 + (k % 24)),
    has_queued_charges: true,
    is_prepaid: false,
    is_skippable: true,
    is_swappable: false,
    max_retries_reached: false,
    next_charge_scheduled_at: day(at + 30 * DAY),
    order_day_of_month: null,
    order_day_of_week: null,
    order_interval_frequency: k % 3 ? 1 : 2,
    order_interval_unit: k % 7 ? 'month' : 'week',
    plan_id: 600 + (k % 24),
    presentment_currency: 'USD',
    price: money(19 + (k % 4) * 10),
    product_title: `Box ${k % 24}`,
    properties: k % 9 === 0 ? [{ name: 'grind', value: 'whole bean' }] : [],
    quantity: 1 + (k % 2),
    sku: `BOX-${k % 24}`,
    sku_override: false,
    status: 'active',
    type: 'subscription',
    updated_at: iso(at),
    variant_title: k % 2 ? 'Large' : 'Small',
    ...extra,
  });

  const onetime = (k, at) => ({
    id: 5000 + k,
    address_id: 2000 + (k % 450),
    customer_id: 1000 + (k % 400),
    created_at: iso(at - HOUR),
    external_product_id: ext(8100 + (k % 5)),
    external_variant_id: ext(9100 + (k % 5)),
    is_cancelled: k % 11 === 0,
    next_charge_scheduled_at: day(at + 10 * DAY),
    presentment_currency: 'USD',
    price: money(5 + (k % 5)),
    product_title: `Add-on ${k % 5}`,
    properties: [],
    quantity: 1,
    sku: `ADD-${k % 5}`,
    sku_override: false,
    updated_at: iso(at),
    variant_title: null,
  });

  const lineItems = (k, sub) => [{ purchase_item_id: 4000 + (k % 600), purchase_item_type: 'subscription', external_product_id: ext(8000 + (k % 24)), external_variant_id: ext(9000 + (k % 24)), quantity: 1, sku: `BOX-${k % 24}`, title: `Box ${k % 24}`, unit_price: money(sub), total_price: money(sub), taxable: true, tax_due: money(sub * 0.18) }];

  const charge = (k, at, extra = {}) => {
    const sub = 19 + (k % 4) * 10;
    const tax = Math.round(sub * 18) / 100;
    const ok = k % 17 !== 0;
    return {
      id: 6000 + k,
      address_id: 2000 + (k % 450),
      analytics_data: { utm_params: [] },
      billing_address: { address1: `${k} Main St`, city: 'Skopje', country_code: 'MK', zip: '1000' },
      client_details: { browser_ip: null, user_agent: null },
      created_at: iso(at - DAY),
      currency: 'USD',
      customer: { id: 1000 + (k % 400), email: `subscriber${k % 400}@example.com`, external_customer_id: ext(7000000 + (k % 400)), hash: `hash${k % 400}` },
      discounts: [],
      error: ok ? null : 'Your card was declined.',
      error_type: ok ? null : 'CLOSED_MAX_RETRIES_REACHED',
      external_order_id: ok ? ext(9900000 + k) : { ecommerce: null },
      external_transaction_id: ok ? { payment_processor: `ch_rec_${k}` } : {},
      has_uncommitted_changes: false,
      line_items: lineItems(k, sub),
      note: null,
      order_attributes: [],
      orders_count: ok ? 1 : 0,
      payment_processor: 'stripe',
      processed_at: ok ? iso(at) : null,
      retry_date: ok ? null : iso(at + 3 * DAY),
      scheduled_at: day(at),
      shipping_address: { address1: `${k} Main St`, city: 'Skopje', country_code: 'MK', zip: '1000' },
      shipping_lines: [{ code: 'Standard', price: '0.00', title: 'Standard' }],
      status: ok ? 'success' : 'error',
      subtotal_price: money(sub),
      tags: 'Subscription, Subscription Recurring Order',
      tax_lines: [{ price: money(tax), rate: '0.18', title: 'VAT' }],
      taxable: true,
      taxes_included: false,
      total_discounts: '0.00',
      total_duties: '0.00',
      total_line_items_price: money(sub),
      total_price: money(sub + tax),
      total_refunds: '0.00',
      total_tax: money(tax),
      total_weight_grams: 500,
      type: k < 50 ? 'checkout' : 'recurring',
      updated_at: iso(at),
      ...extra,
    };
  };

  const order = (k, at) => {
    const sub = 19 + (k % 4) * 10;
    const tax = Math.round(sub * 18) / 100;
    return {
      id: 7000 + k,
      address_id: 2000 + (k % 450),
      billing_address: { address1: `${k} Main St`, city: 'Skopje', country_code: 'MK', zip: '1000' },
      charge: { id: 6000 + k, status: 'success', payment_processor_name: 'stripe' },
      created_at: iso(at - HOUR),
      currency: 'USD',
      customer: { id: 1000 + (k % 400), email: `subscriber${k % 400}@example.com`, hash: `hash${k % 400}` },
      discounts: [],
      error: null,
      external_order_id: ext(9900000 + k),
      external_order_name: ext(`#${1000 + k}`),
      external_order_number: ext(1000 + k),
      is_prepaid: false,
      line_items: lineItems(k, sub),
      note: null,
      order_attributes: [],
      processed_at: iso(at - HOUR),
      scheduled_at: iso(at - HOUR),
      shipping_address: { address1: `${k} Main St`, city: 'Skopje', country_code: 'MK', zip: '1000' },
      shipping_lines: [],
      status: 'success',
      subtotal_price: money(sub),
      tags: 'Subscription',
      tax_lines: [{ price: money(tax), rate: '0.18', title: 'VAT' }],
      taxable: true,
      total_discounts: '0.00',
      total_line_items_price: money(sub),
      total_price: money(sub + tax),
      total_refunds: '0.00',
      total_tax: money(tax),
      total_weight_grams: 500,
      type: k < 50 ? 'checkout' : 'recurring',
      updated_at: iso(at),
    };
  };

  const discount = (k, at, extra = {}) => ({
    id: 9000 + k,
    application_method: 'code',
    applies_to: { ids: [], purchase_item_type: 'ALL', resource: null },
    applies_to_existing_addresses: false,
    channel_settings: { api: { can_apply: true }, checkout_page: { can_apply: true }, customer_portal: { can_apply: true }, merchant_portal: { can_apply: true } },
    code: `SAVE${k}`,
    created_at: iso(at - DAY),
    ends_at: k % 3 ? null : iso(at + 90 * DAY),
    external_discount_id: { ecommerce: null },
    external_discount_source: null,
    prerequisite_subtotal_min: k % 4 ? null : '50.00',
    starts_at: iso(at - DAY),
    status: k % 10 === 9 ? 'disabled' : 'enabled',
    title: `Save ${k}`,
    updated_at: iso(at),
    usage_limits: { first_time_customer_restriction: false, max_subsequent_redemptions: null, one_application_per_customer: k % 2 === 0, redemptions: k * 4 },
    value: k % 2 ? money(5 + k) : String(10 + k),
    value_type: k % 2 ? 'fixed_amount' : 'percentage',
    ...extra,
  });

  const plan = (k, at) => ({
    id: 600 + k,
    addon_settings: null,
    channel_settings: { api: { display: true }, checkout_page: { display: true }, customer_portal: { display: true }, merchant_portal: { display: true } },
    created_at: iso(at - DAY),
    deleted_at: null,
    discount_amount: k % 2 ? '10' : '0',
    discount_type: 'percentage',
    external_plan_group_id: `gid-${k}`,
    external_plan_id: `sp-${k}`,
    external_plan_name: `Deliver every ${1 + (k % 3)} month(s)`,
    external_product_id: ext(8000 + k),
    external_variant_ids: [String(9000 + k)],
    has_variant_restrictions: false,
    sort_order: k,
    subscription_preferences: { charge_interval_frequency: 1 + (k % 3), cutoff_day_of_month: null, cutoff_day_of_week: null, expire_after_specific_number_of_charges: null, order_day_of_month: null, order_day_of_week: null, order_interval_frequency: 1 + (k % 3), interval_unit: 'month', pricing_progression: [] },
    title: `Box ${k} subscription`,
    translations: [],
    type: k % 6 === 5 ? 'prepaid' : 'subscription',
    updated_at: iso(at),
  });

  const build = () => {
    // 420 customers: 20 last updated in 2024 (before the start date), 400
    // every 15 hours from January 2025. Other lists start in January 2025.
    const customers = [];
    for (let k = 0; k < 20; k += 1) customers.push(customer(500 + k, OLD + k * DAY));
    for (let k = 0; k < 400; k += 1) customers.push(customer(k, T0 + k * 15 * HOUR + 5 * MIN));
    data = {
      customers,
      addresses: Array.from({ length: 450 }, (_, k) => address(k, T0 + k * 13 * HOUR + 7 * MIN)),
      subscriptions: Array.from({ length: 600 }, (_, k) => subscription(k, T0 + k * 10 * HOUR + 9 * MIN)),
      onetimes: Array.from({ length: 80 }, (_, k) => onetime(k, T0 + k * 3 * DAY + 11 * MIN)),
      charges: Array.from({ length: 700 }, (_, k) => charge(k, T0 + k * 9 * HOUR + 13 * MIN)),
      orders: Array.from({ length: 650 }, (_, k) => order(k, T0 + k * 9 * HOUR + 17 * MIN)),
      discounts: Array.from({ length: 30 }, (_, k) => discount(k, T0 + k * 7 * DAY + 19 * MIN)),
      plans: Array.from({ length: 24 }, (_, k) => plan(k, T0 + k * DAY + 23 * MIN)),
    };
  };
  build();

  // The sort_by values each list allows.
  const SORTS = {
    customers: ['id-asc', 'id-desc', 'updated_at-asc', 'updated_at-desc', 'created_at-asc', 'created_at-desc'],
    addresses: ['id-asc', 'id-desc', 'updated_at-asc', 'updated_at-desc'],
    subscriptions: ['id-asc', 'id-desc', 'created_at-asc', 'created_at-desc', 'updated_at-asc', 'updated_at-desc'],
    onetimes: ['id-asc', 'id-desc', 'created_at-asc', 'created_at-desc', 'updated_at-asc', 'updated_at-desc'],
    charges: ['id-asc', 'id-desc', 'created_at-asc', 'created_at-desc', 'updated_at-asc', 'updated_at-desc', 'scheduled_at-asc', 'scheduled_at-desc'],
    orders: ['id-asc', 'id-desc', 'updated_at-asc', 'updated_at-desc', 'processed_at-asc', 'processed_at-desc', 'scheduled_at-asc', 'scheduled_at-desc'],
    discounts: ['id-asc', 'id-desc', 'created_at-asc', 'created_at-desc', 'updated_at-asc', 'updated_at-desc'],
    plans: ['id-asc', 'id-desc', 'updated_at-asc', 'updated_at-desc'],
  };
  const DEFAULT_SORT = { charges: 'id-asc' };

  const fail = (status, errors) => ({ status, json: { errors } });
  const encode = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const decode = (s) => {
    try {
      return JSON.parse(Buffer.from(s, 'base64url').toString('utf8'));
    } catch (e) {
      return null;
    }
  };

  const list = (name, req) => {
    const limit = Number(req.query.get('limit') || 50);
    if (!Number.isInteger(limit) || limit < 1 || limit > 250) return fail(422, { limit: ['must be between 1 and 250'] });
    let filters;
    let from = 0;
    const cursor = req.query.get('cursor');
    if (cursor !== null) {
      const others = [...req.query.keys()].filter((k) => k !== 'cursor' && k !== 'limit');
      if (others.length) return fail(422, `When cursor is passed, limit is the only other parameter allowed (got ${others.join(', ')}).`);
      const c = decode(cursor);
      if (!c || c.name !== name) return fail(422, 'Invalid cursor.');
      ({ filters, from } = c);
    } else {
      filters = { updated_at_min: req.query.get('updated_at_min'), sort_by: req.query.get('sort_by') || DEFAULT_SORT[name] || 'id-desc' };
      if (!SORTS[name].includes(filters.sort_by)) return fail(422, { sort_by: [`is not one of ${SORTS[name].join(', ')}`] });
      if (filters.updated_at_min !== null && !/^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}:\d{2})?$/.test(filters.updated_at_min)) return fail(422, { updated_at_min: ['is not a valid date'] });
    }
    let rows = data[name];
    if (filters.updated_at_min) {
      const min = Date.parse(filters.updated_at_min.length === 10 ? `${filters.updated_at_min}T00:00:00Z` : `${filters.updated_at_min}Z`);
      rows = rows.filter((r) => Date.parse(r.updated_at) > min);
    }
    const [field, dir] = filters.sort_by.split('-');
    rows = [...rows].sort((a, b) => (field === 'id' ? a.id - b.id : Date.parse(a[field]) - Date.parse(b[field]) || a.id - b.id));
    if (dir === 'desc') rows.reverse();
    const page = rows.slice(from, from + limit);
    const next = from + limit < rows.length ? encode({ name, filters, from: from + limit }) : null;
    const previous = from > 0 ? encode({ name, filters, from: Math.max(0, from - limit) }) : null;
    // The orders example in the reference names the cursors next and previous.
    return { json: name === 'orders' ? { [name]: page, next, previous } : { next_cursor: next, previous_cursor: previous, [name]: page } };
  };

  const handler = (req) => {
    const token = req.headers['x-recharge-access-token'];
    if (token !== TOKEN) return { status: 401, headers: { 'www-authenticate': 'Bearer error="invalid_token", error_description="The access token is invalid"' }, json: { error: 'invalid_token', error_description: 'The access token is invalid' } };
    const version = String(req.headers['x-recharge-version'] || '').toLowerCase();
    if (!['2021-11', 'v2', '2021-01'].includes(version)) return fail(426, 'Invalid API version.');
    calls += 1;
    if (calls === 5) return fail(429, 'Too many requests');
    if (req.method !== 'GET') return fail(405, 'Method not allowed');
    if (req.path === '/token_information') {
      return { json: { token_information: { client: null, contact_email: 'owner@example.com', created_by_email: 'owner@example.com', created_by_user_id: 1, expires_at: '2027-03-01T00:00:00', name: 'Rosetta Inlet', scopes: ['read_customers', 'read_subscriptions', 'read_orders', 'read_discounts', 'read_products', 'read_plans', 'read_payment_methods'] } } };
    }
    const name = req.path.slice(1);
    if (!SORTS[name]) return fail(404, 'Not Found');
    return list(name, req);
  };

  return {
    token: TOKEN,
    handler,
    reset: build,
    // Two new customers and one with a new email; one address moved; two new
    // subscriptions and one cancelled; one new one-time product; three new
    // charges and one refunded; two new orders; one discount disabled.
    advance: () => {
      const now = Date.now();
      data.customers.push(customer(800, now - 40 * MIN), customer(801, now - 38 * MIN));
      Object.assign(data.customers.find((c) => c.id === 1010), { email: 'changed10@example.com', updated_at: iso(now - 30 * MIN) });
      Object.assign(data.addresses.find((a) => a.id === 2005), { city: 'Ohrid', updated_at: iso(now - 29 * MIN) });
      data.subscriptions.push(subscription(800, now - 28 * MIN), subscription(801, now - 27 * MIN));
      Object.assign(data.subscriptions.find((s) => s.id === 4003), { status: 'cancelled', cancelled_at: iso(now - 26 * MIN), cancellation_reason: 'Too much product', updated_at: iso(now - 26 * MIN) });
      data.onetimes.push(onetime(200, now - 25 * MIN));
      data.charges.push(charge(800, now - 24 * MIN), charge(801, now - 23 * MIN), charge(802, now - 22 * MIN));
      Object.assign(data.charges.find((c) => c.id === 6001), { status: 'refunded', total_refunds: data.charges.find((c) => c.id === 6001).total_price, updated_at: iso(now - 21 * MIN) });
      data.orders.push(order(800, now - 20 * MIN), order(801, now - 19 * MIN));
      Object.assign(data.discounts.find((d) => d.id === 9002), { status: 'disabled', updated_at: iso(now - 18 * MIN) });
    },
  };
};

module.exports = { createRechargeApi };
