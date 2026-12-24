'use strict';
// Recorded Paddle Billing API for the tests, written by hand from Paddle's
// own API reference (developer.paddle.com/api-reference), in the shape it
// documents. NOT captured from a real account: every record here is sample
// data made up for the tests.
//
// https://api.paddle.com (live) or https://sandbox-api.paddle.com (sandbox),
// signed in with Authorization: Bearer <API key>; no header answers 403
// authentication_missing, a wrong key 403 invalid_token, in Paddle's error
// shape ({ error: { type, code, detail, documentation_url, errors? }, meta:
// { request_id } }). Paddle-Version: 1. Every list answers { data, meta:
// { request_id, pagination: { per_page, next, has_more, estimated_total } } }
// and pages with `after` (the last Paddle ID of the page before) and
// per_page (a larger value is cut to the most: 30 for transactions, 50 for
// adjustments, 200 for the rest); `next` keeps the other query parameters
// and comes even on the last page, so has_more says when to stop. order_by
// is id[ASC] or id[DESC] (default), and transactions also take updated_at,
// created_at and billed_at; transactions filter on updated_at[GTE] (and
// [GT], [LT], [LTE]). Products, prices, discounts, customers, addresses and
// businesses list only active ones unless status says otherwise. Addresses
// and businesses are listed per customer (/customers/{id}/addresses).
// Events (GET /events) are kept 90 days and filter on from and to (RFC
// 3339). One 429 too_many_requests on the way, with Retry-After.

const LIVE = 'https://api.paddle.com';
const SANDBOX = 'https://sandbox-api.paddle.com';
const API_KEY = 'pdl_sdbx_apikey_01hrecorded000000000000000_recordedSampleKey00000000Ab';
const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const T0 = Date.parse('2025-01-01T00:00:00Z');
const COUNTS = { products: 260, prices: 520, discounts: 230, groups: 12, customers: 450, subscriptions: 380, transactions: 700, adjustments: 120, events: 1140 };

const iso = (t) => new Date(t).toISOString();
const pad = (k, n) => String(k).padStart(n, '0');
// A Paddle ID: a prefix and 26 lowercase letters and digits, in order of k.
const pid = (prefix, k) => `${prefix}_01h${pad(k, 23)}`;
const errorOf = (status, type, code, detail, errors) => ({
  status,
  json: { error: { type, code, detail, documentation_url: `https://developer.paddle.com/errors/shared/${code}`, ...(errors ? { errors } : {}) }, meta: { request_id: `req-${code}` } },
});
const STATUSES = { subscriptions: ['active', 'canceled', 'past_due', 'paused', 'trialing'], transactions: ['draft', 'ready', 'billed', 'paid', 'completed', 'canceled', 'past_due'] };
const totals = (subtotal, currency) => {
  const tax = Math.round(subtotal * 0.2);
  const fee = Math.round((subtotal + tax) * 0.05) + 50;
  return { subtotal: String(subtotal), discount: '0', tax: String(tax), total: String(subtotal + tax), credit: '0', credit_to_balance: '0', balance: '0', grand_total: String(subtotal + tax), grand_total_tax: String(tax), fee: String(fee), earnings: String(subtotal + tax - fee - tax), currency_code: currency };
};

const createPaddleApi = ({ origin = SANDBOX } = {}) => {
  let data;
  let calls = 0;
  const NOW = Date.now();

  const product = (k, at) => ({
    id: pid('pro', k),
    name: `${['Starter', 'Team', 'Business', 'Enterprise'][k % 4]} plan ${k}`,
    description: k % 3 ? `Everything a ${['small', 'growing', 'large'][k % 3]} team needs (${k})` : null,
    type: k % 9 === 0 ? 'custom' : 'standard',
    tax_category: ['saas', 'standard', 'digital-goods', 'ebooks'][k % 4],
    image_url: k % 2 ? `https://example.com/images/product-${k}.png` : null,
    custom_data: k % 5 === 0 ? { features: { seats: 5 + k } } : null,
    status: k % 13 === 0 ? 'archived' : 'active',
    import_meta: k % 50 === 0 ? { external_id: `classic-${k}`, imported_from: 'paddle_classic' } : null,
    created_at: iso(at),
    updated_at: iso(at + DAY),
  });

  const price = (k) => {
    const recurring = k % 4 !== 3;
    const currency = ['USD', 'EUR', 'GBP'][k % 3];
    return {
      id: pid('pri', k),
      product_id: pid('pro', k % COUNTS.products),
      description: `${recurring ? ['Monthly', 'Yearly'][k % 2] : 'One-time'} price ${k}`,
      type: 'standard',
      name: k % 7 === 0 ? null : `${recurring ? ['Monthly', 'Yearly'][k % 2] : 'Once'} (${currency})`,
      billing_cycle: recurring ? { interval: k % 2 ? 'year' : 'month', frequency: 1 } : null,
      trial_period: recurring && k % 5 === 0 ? { interval: 'day', frequency: 14 } : null,
      tax_mode: ['account_setting', 'external', 'internal'][k % 3],
      unit_price: { amount: String(1000 + k * 100), currency_code: currency },
      unit_price_overrides: k % 6 === 0 ? [{ country_codes: ['IN', 'BR'], unit_price: { amount: String(500 + k * 10), currency_code: currency } }] : [],
      quantity: { minimum: 1, maximum: k % 2 ? 100 : 999 },
      status: k % 17 === 0 ? 'archived' : 'active',
      custom_data: null,
      import_meta: null,
      requires_payment_method: k % 10 !== 0,
      created_at: iso(T0 - 200 * DAY + k * HOUR),
      updated_at: iso(T0 - 100 * DAY + k * HOUR),
    };
  };

  const discount = (k) => ({
    id: pid('dsc', k),
    status: k % 11 === 0 ? 'archived' : 'active',
    description: `Promotion ${k}`,
    enabled_for_checkout: k % 4 !== 0,
    code: k % 3 ? `SAVE${pad(k, 3)}` : null,
    type: ['percentage', 'flat', 'flat_per_seat'][k % 3],
    mode: k % 20 === 0 ? 'custom' : 'standard',
    amount: k % 3 === 0 ? `${5 + (k % 50)}.5` : String(500 + k),
    currency_code: k % 3 === 0 ? null : 'USD',
    recur: k % 2 === 0,
    maximum_recurring_intervals: k % 2 === 0 && k % 4 ? 3 : null,
    usage_limit: k % 5 === 0 ? 100 : null,
    restrict_to: k % 8 === 0 ? [pid('pro', k % COUNTS.products), pid('pri', k)] : null,
    expires_at: k % 6 === 0 ? iso(T0 + 400 * DAY) : null,
    custom_data: null,
    times_used: k % 40,
    discount_group_id: k % 4 === 1 ? pid('dsg', k % COUNTS.groups) : null,
    created_at: iso(T0 - 90 * DAY + k * HOUR),
    updated_at: iso(T0 - 80 * DAY + k * HOUR),
    import_meta: null,
  });

  const group = (k) => ({ id: pid('dsg', k), name: `Campaign ${k}`, status: k % 5 === 4 ? 'archived' : 'active', created_at: iso(T0 - 120 * DAY + k * DAY), updated_at: iso(T0 - 110 * DAY + k * DAY), import_meta: null });

  const customer = (k, at) => ({
    id: pid('ctm', k),
    name: k % 9 === 0 ? null : `Customer ${k}`,
    email: `customer${k}@example.com`,
    marketing_consent: k % 3 === 0,
    status: k % 15 === 0 ? 'archived' : 'active',
    custom_data: k % 10 === 0 ? { crm_id: `crm-${k}` } : null,
    locale: ['en', 'de', 'fr', 'mk'][k % 4],
    created_at: iso(at),
    updated_at: iso(at + HOUR),
    import_meta: null,
  });

  // Every customer has an address; every fourth a second one, archived when
  // the customer's number is a multiple of 8.
  const addressesOf = (k, at) => {
    const one = (j, status) => ({
      id: pid('add', k * 2 + j),
      customer_id: pid('ctm', k),
      description: j ? 'Office' : 'Head office',
      first_line: `${10 + k} Main Street`,
      second_line: j ? 'Floor 2' : null,
      city: ['Skopje', 'Berlin', 'Austin', 'Lyon'][k % 4],
      postal_code: k % 7 === 0 ? null : pad(1000 + k, 5),
      region: k % 4 === 2 ? 'TX' : null,
      country_code: ['MK', 'DE', 'US', 'FR'][k % 4],
      custom_data: null,
      status,
      created_at: iso(at + j * DAY),
      updated_at: iso(at + j * DAY + HOUR),
      import_meta: null,
    });
    const out = [one(0, 'active')];
    if (k % 4 === 0) out.push(one(1, k % 8 === 0 ? 'archived' : 'active'));
    return out;
  };

  // Every fifth customer has a business.
  const businessesOf = (k, at) =>
    k % 5 === 0
      ? [{
        id: pid('biz', k),
        customer_id: pid('ctm', k),
        name: `Company ${k} Ltd`,
        company_number: k % 10 ? `CN${pad(k, 6)}` : null,
        tax_identifier: k % 2 ? null : `MK${pad(k, 9)}`,
        status: 'active',
        contacts: [{ name: `Billing ${k}`, email: `billing${k}@example.com` }],
        created_at: iso(at),
        updated_at: iso(at + HOUR),
        custom_data: null,
        import_meta: null,
      }]
      : [];

  const subscription = (k, status = STATUSES.subscriptions[k % 5]) => {
    const c = k % COUNTS.customers;
    const start = T0 - 60 * DAY + k * 12 * HOUR;
    const priceK = (k * 4) % COUNTS.prices;
    return {
      id: pid('sub', k),
      status,
      customer_id: pid('ctm', c),
      address_id: pid('add', c * 2),
      business_id: c % 5 === 0 ? pid('biz', c) : null,
      currency_code: 'USD',
      created_at: iso(start),
      updated_at: iso(start + DAY),
      started_at: iso(start),
      first_billed_at: status === 'trialing' ? null : iso(start),
      next_billed_at: status === 'canceled' ? null : iso(start + 30 * DAY),
      paused_at: status === 'paused' ? iso(start + 20 * DAY) : null,
      canceled_at: status === 'canceled' ? iso(start + 25 * DAY) : null,
      discount: k % 10 === 0 ? { id: pid('dsc', k % COUNTS.discounts), starts_at: iso(start), ends_at: null, type: 'percentage' } : null,
      collection_mode: k % 12 === 0 ? 'manual' : 'automatic',
      billing_details: k % 12 === 0 ? { enable_checkout: false, purchase_order_number: `PO-${k}`, additional_information: null, payment_terms: { interval: 'day', frequency: 30 } } : null,
      current_billing_period: status === 'canceled' ? null : { starts_at: iso(start), ends_at: iso(start + 30 * DAY) },
      billing_cycle: { interval: 'month', frequency: 1 },
      scheduled_change: k % 9 === 0 && status === 'active' ? { action: 'cancel', effective_at: iso(start + 30 * DAY), resume_at: null } : null,
      items: [{ status: 'active', quantity: 1 + (k % 5), recurring: true, created_at: iso(start), updated_at: iso(start), previously_billed_at: null, next_billed_at: null, trial_dates: null, price: { id: pid('pri', priceK), product_id: pid('pro', priceK % COUNTS.products) } }],
      custom_data: null,
      management_urls: { update_payment_method: `https://buyer-portal.paddle.com/subscriptions/${pid('sub', k)}/update-payment-method`, cancel: `https://buyer-portal.paddle.com/subscriptions/${pid('sub', k)}/cancel`, view_subscription: null },
      import_meta: null,
      consent_requirements: [],
    };
  };

  const transaction = (k, updated, status = STATUSES.transactions[k % 7]) => {
    const c = k % COUNTS.customers;
    const sub = k % 3 ? k % COUNTS.subscriptions : null;
    const subtotal = 1000 + (k % 50) * 100;
    const done = status === 'completed';
    return {
      id: pid('txn', k),
      status,
      customer_id: pid('ctm', c),
      address_id: pid('add', c * 2),
      business_id: c % 5 === 0 ? pid('biz', c) : null,
      custom_data: k % 25 === 0 ? { order_ref: `ord-${k}` } : null,
      currency_code: 'USD',
      origin: sub === null ? 'web' : 'subscription_recurring',
      subscription_id: sub === null ? null : pid('sub', sub),
      invoice_id: null,
      invoice_number: ['billed', 'paid', 'completed', 'past_due'].includes(status) ? `${new Date(updated).getUTCFullYear()}-${pad(k, 5)}` : null,
      collection_mode: k % 20 === 0 ? 'manual' : 'automatic',
      discount_id: null,
      billing_details: k % 20 === 0 ? { enable_checkout: true, purchase_order_number: `PO-${k}`, additional_information: null, payment_terms: { interval: 'day', frequency: 14 } } : null,
      billing_period: sub === null ? null : { starts_at: iso(updated - 30 * DAY), ends_at: iso(updated) },
      items: [{ id: pid('txnitm', k), quantity: 1, proration: null, price: { id: pid('pri', k % COUNTS.prices), product_id: pid('pro', (k % COUNTS.prices) % COUNTS.products) } }],
      details: {
        tax_rates_used: [{ tax_rate: '0.2', totals: { subtotal: String(subtotal), discount: '0', tax: String(Math.round(subtotal * 0.2)), total: String(subtotal + Math.round(subtotal * 0.2)) } }],
        totals: { ...totals(subtotal, 'USD'), ...(['draft', 'ready'].includes(status) ? { fee: null, earnings: null } : {}) },
        adjusted_totals: { subtotal: String(subtotal), tax: String(Math.round(subtotal * 0.2)), total: String(subtotal + Math.round(subtotal * 0.2)), grand_total: String(subtotal + Math.round(subtotal * 0.2)), fee: '0', earnings: '0', currency_code: 'USD' },
        payout_totals: done ? { ...totals(subtotal, 'EUR'), exchange_rate: '0.92' } : null,
        adjusted_payout_totals: null,
        line_items: [{ id: pid('txnitm', k), price_id: pid('pri', k % COUNTS.prices), quantity: 1, totals: { subtotal: String(subtotal), tax: String(Math.round(subtotal * 0.2)), discount: '0', total: String(subtotal + Math.round(subtotal * 0.2)) }, product: { id: pid('pro', (k % COUNTS.prices) % COUNTS.products), name: `Plan ${k % COUNTS.products}` }, tax_rate: '0.2', unit_totals: { subtotal: String(subtotal), discount: '0', tax: String(Math.round(subtotal * 0.2)), total: String(subtotal + Math.round(subtotal * 0.2)) } }],
      },
      payments: ['paid', 'completed', 'past_due'].includes(status)
        ? [{ payment_attempt_id: `0000${pad(k, 4)}-aaaa-4bbb-8ccc-${pad(k, 12)}`, stored_payment_method_id: `0000${pad(k, 4)}-dddd-4eee-8fff-${pad(k, 12)}`, payment_method_id: pid('paymtd', c), amount: String(subtotal + Math.round(subtotal * 0.2)), status: status === 'past_due' ? 'error' : 'captured', error_code: status === 'past_due' ? 'declined' : null, method_details: { type: 'card', card: { type: 'visa', last4: '4242', expiry_month: 1, expiry_year: 2030, cardholder_name: 'Sample Holder' } }, created_at: iso(updated - HOUR), captured_at: status === 'past_due' ? null : iso(updated - HOUR) }]
        : [],
      checkout: { url: `https://example.com/pay?_ptxn=${pid('txn', k)}` },
      created_at: iso(updated - 2 * HOUR),
      updated_at: iso(updated),
      billed_at: ['billed', 'paid', 'completed', 'past_due'].includes(status) ? iso(updated - HOUR) : null,
      revised_at: null,
    };
  };

  const adjustment = (k, at) => {
    const txn = (k * 5) % COUNTS.transactions;
    const total = 1200 + (k % 10) * 120;
    return {
      id: pid('adj', k),
      action: ['refund', 'credit', 'chargeback', 'refund'][k % 4],
      type: k % 3 === 0 ? 'full' : 'partial',
      transaction_id: pid('txn', txn),
      subscription_id: txn % 3 ? pid('sub', txn % COUNTS.subscriptions) : null,
      customer_id: pid('ctm', txn % COUNTS.customers),
      reason: ['Requested by customer', 'Duplicate charge', 'Service issue'][k % 3],
      credit_applied_to_balance: k % 4 === 1 ? true : null,
      currency_code: 'USD',
      status: ['approved', 'pending_approval', 'approved', 'rejected'][k % 4],
      items: [{ id: pid('adjitm', k), item_id: pid('txnitm', txn), type: k % 3 === 0 ? 'full' : 'partial', amount: String(total - 200), proration: null, totals: { subtotal: String(total - 200), tax: '200', total: String(total) } }],
      totals: { subtotal: String(total - 200), tax: '200', total: String(total), fee: '60', earnings: String(total - 260), currency_code: 'USD' },
      payout_totals: { subtotal: String(total - 200), tax: '200', total: String(total), fee: '60', retained_fee: '0', earnings: String(total - 260), currency_code: 'EUR', ...(k % 4 === 2 ? { chargeback_fee: { amount: '1500', original: null } } : {}) },
      tax_rates_used: [{ tax_rate: '0.2', totals: { subtotal: String(total - 200), tax: '200', total: String(total) } }],
      created_at: iso(at),
      updated_at: iso(at + HOUR),
    };
  };

  const EVENT_TYPES = ['transaction.created', 'transaction.completed', 'subscription.updated', 'customer.created'];
  const event = (k, at) => {
    const type = EVENT_TYPES[k % 4];
    const entity = type.startsWith('transaction') ? { id: pid('txn', k % COUNTS.transactions), status: type === 'transaction.completed' ? 'completed' : 'draft' } : type.startsWith('subscription') ? { id: pid('sub', k % COUNTS.subscriptions), status: 'active' } : { id: pid('ctm', k % COUNTS.customers), email: `customer${k % COUNTS.customers}@example.com` };
    return { event_id: pid('evt', k), event_type: type, occurred_at: iso(at), data: entity };
  };

  const setting = (k) => ({
    id: pid('ntfset', k),
    description: ['Production webhooks', 'Finance mailbox', 'Staging webhooks'][k],
    type: k === 1 ? 'email' : 'url',
    destination: k === 1 ? 'finance@example.com' : `https://hooks.example.com/paddle/${k}`,
    active: k !== 2,
    api_version: 1,
    include_sensitive_fields: false,
    subscribed_events: EVENT_TYPES.slice(0, 2 + k).map((name) => ({ name, description: `Occurs for ${name}`, group: name.startsWith('transaction') ? 'Transaction' : 'Subscription', available_versions: [1] })),
    endpoint_secret_key: `pdl_ntfset_01hsample${pad(k, 18)}_samplesecret`,
    traffic_source: k === 2 ? 'all' : 'platform',
  });

  const build = () => {
    const customers = Array.from({ length: COUNTS.customers }, (_, k) => customer(k, T0 - 300 * DAY + k * 12 * HOUR));
    data = {
      products: Array.from({ length: COUNTS.products }, (_, k) => product(k, T0 - 365 * DAY + k * DAY)),
      prices: Array.from({ length: COUNTS.prices }, (_, k) => price(k)),
      discounts: Array.from({ length: COUNTS.discounts }, (_, k) => discount(k)),
      groups: Array.from({ length: COUNTS.groups }, (_, k) => group(k)),
      customers,
      addresses: customers.flatMap((c, k) => addressesOf(k, Date.parse(c.created_at))),
      businesses: customers.flatMap((c, k) => businessesOf(k, Date.parse(c.created_at))),
      subscriptions: Array.from({ length: COUNTS.subscriptions }, (_, k) => subscription(k)),
      // Changed every 12 hours from 20 days before 2025-01-01: 40 before
      // the start date, one at it, the rest after.
      transactions: Array.from({ length: COUNTS.transactions }, (_, k) => transaction(k, T0 + (k - 40) * 12 * HOUR)),
      adjustments: Array.from({ length: COUNTS.adjustments }, (_, k) => adjustment(k, T0 + k * DAY)),
      // One every 2 hours, the newest 30 minutes ago, going back 95 days;
      // Paddle keeps the last 90.
      events: Array.from({ length: COUNTS.events }, (_, k) => event(k, NOW - ((COUNTS.events - 1 - k) * 2 * 60 + 30) * MINUTE)),
      settings: [0, 1, 2].map(setting),
    };
  };
  build();

  const bad = (field, message) => errorOf(400, 'request_error', 'bad_request', 'Invalid request.', [{ field, message }]);

  // A page of a list, as Paddle answers it.
  const list = (req, rows, { max = 200, def = 50, orderBy = ['id'], statusFrom = null, statusDefault = null } = {}) => {
    let found = rows;
    const statuses = req.query.get('status') ? req.query.get('status').split(',') : statusDefault;
    if (statuses) {
      if (statusFrom && statuses.some((s) => !statusFrom.includes(s))) return bad('status', `must be one of ${statusFrom.join(', ')}`);
      found = found.filter((r) => statuses.includes(r.status));
    }
    const order = req.query.get('order_by') || 'id[DESC]';
    const m = /^([a-z_]+)\[(ASC|DESC)\]$/.exec(order);
    if (!m || !orderBy.includes(m[1])) return bad('order_by', `order_by must be one of ${orderBy.map((f) => `${f}[ASC], ${f}[DESC]`).join(', ')}`);
    const [, field, dir] = m;
    found = found.slice().sort((a, b) => {
      const x = field === 'id' ? 0 : String(a[field] ?? '').localeCompare(String(b[field] ?? ''));
      return x || String(a.id ?? a.event_id).localeCompare(String(b.id ?? b.event_id));
    });
    if (dir === 'DESC') found.reverse();
    let perPage = def;
    if (req.query.has('per_page')) {
      perPage = Number(req.query.get('per_page'));
      if (!Number.isInteger(perPage) || perPage < 1) return bad('per_page', 'per_page must be a positive whole number');
      perPage = Math.min(perPage, max);
    }
    let offset = 0;
    if (req.query.get('after')) {
      const at = found.findIndex((r) => (r.id ?? r.event_id) === req.query.get('after'));
      if (at < 0) return bad('after', 'after must be the ID of an entity in this list');
      offset = at + 1;
    }
    const page = found.slice(offset, offset + perPage);
    const last = page.length ? page[page.length - 1] : null;
    const q = new URLSearchParams(req.query);
    q.set('after', last ? last.id ?? last.event_id : req.query.get('after') || '');
    return {
      json: {
        data: page,
        meta: {
          request_id: `req-${calls}`,
          pagination: { per_page: perPage, next: `${origin}${req.path}?${q.toString()}`, has_more: offset + perPage < found.length, estimated_total: found.length },
        },
      },
    };
  };

  // The [GT], [GTE], [LT] and [LTE] filters on a time field.
  const timeFilter = (req, rows, field) => {
    let out = rows;
    for (const [op, test] of [['GT', (a, b) => a > b], ['GTE', (a, b) => a >= b], ['LT', (a, b) => a < b], ['LTE', (a, b) => a <= b]]) {
      const v = req.query.get(`${field}[${op}]`);
      if (v === null) continue; // eslint-disable-line no-continue
      const t = Date.parse(v);
      if (Number.isNaN(t)) return null;
      out = out.filter((r) => test(Date.parse(r[field]), t));
    }
    return out;
  };

  const handler = (req) => {
    const auth = req.headers.authorization;
    if (!auth) return errorOf(403, 'request_error', 'authentication_missing', 'Authentication header missing.');
    if (!/^Bearer \S+$/.test(auth)) return errorOf(403, 'request_error', 'authentication_malformed', 'Authentication header included, but incorrectly formatted.');
    if (auth !== `Bearer ${API_KEY}`) return errorOf(403, 'request_error', 'invalid_token', 'Invalid or revoked API key.');
    if (req.headers['paddle-version'] !== undefined && req.headers['paddle-version'] !== '1') return errorOf(400, 'request_error', 'invalid_field', 'Paddle-Version must be 1.');
    calls += 1;
    if (calls === 7) return { status: 429, headers: { 'retry-after': '1' }, ...errorOf(429, 'api_error', 'too_many_requests', 'IP address exceeded the allowed rate limit. Retry after the number of seconds in the Retry-After header.') };
    if (req.method !== 'GET') return errorOf(405, 'request_error', 'method_not_allowed', 'Method not allowed.');
    const p = req.path;
    const active = ['active'];
    const both = ['active', 'archived'];
    if (p === '/event-types') return { json: { data: EVENT_TYPES.map((name) => ({ name, description: `Occurs for ${name}`, group: 'Transaction', available_versions: [1] })), meta: { request_id: 'req-event-types' } } };
    if (p === '/products') return list(req, data.products, { orderBy: ['id', 'created_at', 'updated_at', 'name', 'status'], statusFrom: both, statusDefault: active });
    if (p === '/prices') return list(req, data.prices, { orderBy: ['id', 'product_id', 'status'], statusFrom: both, statusDefault: active });
    if (p === '/discounts') return list(req, data.discounts, { orderBy: ['id', 'created_at'], statusFrom: both, statusDefault: active });
    if (p === '/discount-groups') return list(req, data.groups, { orderBy: ['id', 'created_at'] });
    if (p === '/customers') return list(req, data.customers, { statusFrom: both, statusDefault: active });
    const child = /^\/customers\/(ctm_[a-z\d]{26})\/(addresses|businesses)$/.exec(p);
    if (child) {
      if (!data.customers.some((c) => c.id === child[1])) return errorOf(404, 'request_error', 'entity_not_found', `Entity ${child[1]} not found`);
      return list(req, data[child[2]].filter((r) => r.customer_id === child[1]), { statusFrom: both, statusDefault: active });
    }
    if (p === '/subscriptions') return list(req, data.subscriptions, { statusFrom: STATUSES.subscriptions });
    if (p === '/transactions') {
      const rows = timeFilter(req, data.transactions, 'updated_at');
      if (rows === null) return bad('updated_at', 'must be an RFC 3339 datetime');
      return list(req, rows, { max: 30, def: 30, orderBy: ['id', 'created_at', 'updated_at', 'billed_at'], statusFrom: STATUSES.transactions });
    }
    if (p === '/adjustments') return list(req, data.adjustments, { max: 50, def: 10 });
    if (p === '/events') {
      const kept = data.events.filter((e) => Date.parse(e.occurred_at) >= Date.now() - 90 * DAY);
      const from = req.query.get('from') ? Date.parse(req.query.get('from')) : -Infinity;
      const to = req.query.get('to') ? Date.parse(req.query.get('to')) : Infinity;
      if (Number.isNaN(from) || Number.isNaN(to)) return bad('from', 'from and to must be RFC 3339 datetimes');
      return list(req, kept.filter((e) => Date.parse(e.occurred_at) >= from && Date.parse(e.occurred_at) <= to), {});
    }
    if (p === '/notification-settings') return list(req, data.settings, { def: 200 });
    return errorOf(404, 'request_error', 'not_found', 'Not found.');
  };

  return {
    apiKey: API_KEY,
    origin,
    handler,
    data: () => data,
    // A new product, a new customer (with an address), a subscription
    // canceled, three new transactions and two changed ones, a new
    // adjustment and four new events.
    advance: () => {
      const now = Date.now();
      data.products.push(product(COUNTS.products, now - HOUR));
      const c = customer(COUNTS.customers + 1, now - HOUR);
      data.customers.push(c);
      data.addresses.push(...addressesOf(COUNTS.customers + 1, now - HOUR));
      data.subscriptions[1] = { ...subscription(1, 'canceled'), updated_at: iso(now - 30 * MINUTE) };
      for (let k = 0; k < 3; k += 1) data.transactions.push(transaction(COUNTS.transactions + k, now - (3 - k) * 10 * MINUTE, 'completed'));
      for (const k of [100, 200]) data.transactions[k] = transaction(k, now - 5 * MINUTE, 'canceled');
      data.adjustments.push(adjustment(COUNTS.adjustments, now - 2 * HOUR));
      for (let k = 0; k < 4; k += 1) data.events.push(event(COUNTS.events + k, now - (4 - k) * 5 * MINUTE));
    },
  };
};

module.exports = { createPaddleApi, LIVE, SANDBOX };
