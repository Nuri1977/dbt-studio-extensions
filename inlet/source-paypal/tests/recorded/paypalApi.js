'use strict';
// Recorded PayPal REST APIs for the tests, in the shape of PayPal's API
// reference: an OAuth 2.0 token from /v1/oauth2/token (client ID and secret
// as Basic, grant_type=client_credentials), then a bearer token on
// api-m.paypal.com. Transaction Search (/v1/reporting/transactions):
// start_date and end_date required and at most 31 days apart (both ends
// inclusive here, so a transaction on a window's edge comes twice), fields,
// balance_affecting_records_only, page and page_size (at most 500),
// total_items and total_pages, at most 10,000 results per search, dates as
// 2025-01-01T10:00:00+0000, and transactions newer than
// last_refreshed_datetime (three hours ago) not shown yet. Balances
// (/v1/reporting/balances). Disputes (/v1/customer/disputes): update_time_after
// and update_time_before within the last 180 days, page and page_size (at most
// 50 each). Invoices (page_size at most 100, total_required), catalog products,
// billing plans (Prefer: return=representation for whole plans) and
// subscriptions (page_size at most 20). Errors as { name, message, debug_id,
// details }, refused client credentials as { error, error_description }, and
// one 429 RATE_LIMIT_REACHED. Not captured from a real account.

const CLIENT_ID = 'recorded-paypal-client';
const CLIENT_SECRET = 'recorded-paypal-secret';
const ACCESS = 'recorded-paypal-access-token';
const ACCOUNT = 'RECORDEDACCT1';
const HOUR = 3600000;
const DAY = 24 * HOUR;
const T0 = Date.parse('2025-01-01T00:00:00Z');
// PayPal's own date format: no fraction, +0000.
const pp = (ms) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, '+0000');
const isoZ = (ms) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z');
const money = (value, currency = 'USD') => ({ currency_code: currency, value: Number(value).toFixed(2) });
const RFC3339 = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:?\d{2})$/;

const error = (status, name, message, details) => ({ status, json: { name, message, debug_id: 'f0c2recorded1', ...(details ? { details } : {}), links: [{ href: `https://developer.paypal.com/api/rest/reference/orders/v2/errors/#${name}`, rel: 'information_link' }] } });

const createPaypalApi = () => {
  const NOW = Date.now();
  let transactions;
  let disputes;
  let invoices;
  let products;
  let plans;
  let subscriptions;
  let calls = 0;
  let tokens = 0;

  const transaction = (k, at, { code = null, balanceAffecting = true } = {}) => {
    const event = code || (k % 25 === 0 ? 'T1107' : k % 50 === 7 ? 'T0400' : 'T0006');
    const refund = event === 'T1107';
    const gross = (refund ? -1 : event === 'T0400' ? -10 : 1) * (12 + (k % 40) * 2.5);
    const currency = k % 9 === 0 ? 'EUR' : 'USD';
    return {
      balanceAffecting,
      transaction_info: {
        paypal_account_id: `PAYER${String(k % 300).padStart(8, '0')}`,
        transaction_id: `RX${String(k).padStart(15, '0')}`,
        ...(refund ? { paypal_reference_id: `RX${String(k - 1).padStart(15, '0')}`, paypal_reference_id_type: 'TXN' } : {}),
        transaction_event_code: event,
        transaction_initiation_date: pp(at),
        transaction_updated_date: pp(at + (k % 3) * 60000),
        transaction_amount: money(gross, currency),
        fee_amount: money(event === 'T0006' ? -(0.49 + Math.abs(gross) * 0.0349) : 0, currency),
        ...(event === 'T0006' ? { shipping_amount: money(k % 4 ? 4.99 : 0, currency), sales_tax_amount: money(Math.abs(gross) * 0.08, currency) } : {}),
        insurance_amount: money(0, currency),
        transaction_status: k % 97 === 0 ? 'V' : k % 40 === 0 ? 'P' : 'S',
        transaction_subject: event === 'T0006' ? `Order ${10000 + k}` : undefined,
        transaction_note: k % 11 === 0 ? 'Please gift wrap.' : undefined,
        invoice_id: event === 'T0006' ? `INV-${10000 + k}` : undefined,
        custom_field: k % 5 === 0 ? `cart-${k}` : undefined,
        protection_eligibility: event === 'T0006' ? '01' : '02',
        instrument_type: event === 'T0006' ? (k % 3 ? 'PAYPAL' : 'CREDIT_CARD') : undefined,
        instrument_sub_type: event === 'T0006' && !(k % 3) ? 'VISA' : undefined,
        ending_balance: money(5000 + k, currency),
        available_balance: money(4800 + k, currency),
      },
      payer_info: event === 'T0400' ? {} : {
        account_id: `PAYER${String(k % 300).padStart(8, '0')}`,
        email_address: `buyer${k % 300}@example.com`,
        address_status: 'Y',
        payer_status: k % 6 ? 'Y' : 'N',
        payer_name: { given_name: 'Buyer', surname: String(k % 300), alternate_full_name: `Buyer ${k % 300}` },
        country_code: ['US', 'MK', 'DE'][k % 3],
      },
      shipping_info: event === 'T0006' ? { name: `Buyer ${k % 300}`, address: { line1: `${k} Main St`, city: 'Skopje', country_code: 'MK', postal_code: '1000' } } : {},
      cart_info: event === 'T0006' ? { item_details: [{ item_code: `SKU-${k % 30}`, item_name: `Product ${k % 30}`, item_quantity: String(1 + (k % 3)), item_unit_price: money(12 + (k % 40) * 2.5, currency), total_item_amount: money(gross, currency) }] } : {},
      store_info: k % 10 === 0 ? { store_id: 'STORE-1', terminal_id: 'TERM-1' } : {},
      auction_info: {},
      incentive_info: k % 30 === 0 ? { incentive_details: [{ incentive_type: 'Coupon', incentive_code: 'WELCOME10', incentive_amount: money(-1, currency), incentive_program_code: 'PROMO' }] } : {},
    };
  };

  const dispute = (k, updated, status = null) => ({
    dispute_id: `PP-R-REC-${String(10000 + k)}`,
    create_time: isoZ(updated - 3 * DAY),
    update_time: isoZ(updated),
    reason: ['MERCHANDISE_OR_SERVICE_NOT_RECEIVED', 'MERCHANDISE_OR_SERVICE_NOT_AS_DESCRIBED', 'UNAUTHORISED'][k % 3],
    status: status || ['OPEN', 'WAITING_FOR_SELLER_RESPONSE', 'UNDER_REVIEW', 'RESOLVED'][k % 4],
    dispute_state: ['OPEN_INQUIRIES', 'REQUIRED_ACTION', 'UNDER_PAYPAL_REVIEW', 'RESOLVED'][k % 4],
    dispute_amount: money(15 + k, 'USD'),
    dispute_life_cycle_stage: k % 5 ? 'INQUIRY' : 'CHARGEBACK',
    dispute_channel: k % 5 ? 'INTERNAL' : 'EXTERNAL',
    ...(k % 4 === 1 ? { seller_response_due_date: isoZ(updated + 10 * DAY) } : {}),
    links: [{ href: `https://api-m.paypal.com/v1/customer/disputes/PP-R-REC-${10000 + k}`, rel: 'self', method: 'GET' }],
  });

  const invoice = (k) => {
    const created = T0 + k * 3 * HOUR;
    return {
      id: `INV2-REC0-${String(k).padStart(4, '0')}-0000-0000`,
      status: ['DRAFT', 'SENT', 'PAID', 'MARKED_AS_PAID', 'CANCELLED', 'PARTIALLY_PAID'][k % 6],
      detail: {
        reference: `PO-${k}`,
        currency_code: 'USD',
        note: 'Thank you for your business.',
        invoice_number: String(1000 + k),
        invoice_date: isoZ(created).slice(0, 10),
        payment_term: { term_type: 'NET_30', due_date: isoZ(created + 30 * DAY).slice(0, 10) },
        metadata: { create_time: isoZ(created), last_update_time: isoZ(created + DAY), recipient_view_url: `https://www.paypal.com/invoice/p/#REC${k}` },
      },
      invoicer: { name: { business_name: 'Rosetta Test Shop' }, email_address: 'merchant@example.com' },
      primary_recipients: [{ billing_info: { name: { given_name: 'Client', surname: String(k % 50) }, email_address: `client${k % 50}@example.com` } }],
      amount: money(100 + k * 3),
      due_amount: money(k % 6 === 2 || k % 6 === 3 ? 0 : 100 + k * 3),
      links: [{ href: `https://api-m.paypal.com/v2/invoicing/invoices/INV2-REC0-${String(k).padStart(4, '0')}-0000-0000`, rel: 'self', method: 'GET' }],
    };
  };

  const subscription = (k, created) => ({
    id: `I-REC${String(k).padStart(9, '0')}`,
    plan_id: plans[k % plans.length].id,
    status: ['ACTIVE', 'ACTIVE', 'ACTIVE', 'SUSPENDED', 'CANCELLED', 'APPROVAL_PENDING'][k % 6],
    status_update_time: isoZ(created + DAY),
    start_time: isoZ(created),
    quantity: String(1 + (k % 3)),
    custom_id: k % 2 ? `customer-${k}` : undefined,
    plan_overridden: false,
    subscriber: { name: { given_name: 'Member', surname: String(k) }, email_address: `member${k}@example.com`, payer_id: `PAYER${String(k).padStart(8, '0')}` },
    billing_info: { outstanding_balance: money(0), cycle_executions: [{ tenure_type: 'REGULAR', sequence: 1, cycles_completed: k % 12, cycles_remaining: 0, total_cycles: 0 }], last_payment: { amount: money(9.99), time: isoZ(created + 20 * DAY) }, next_billing_time: isoZ(NOW + (k % 28) * DAY), failed_payments_count: k % 7 === 0 ? 1 : 0 },
    create_time: isoZ(created),
    update_time: isoZ(created + DAY),
    links: [{ href: `https://api-m.paypal.com/v1/billing/subscriptions/I-REC${String(k).padStart(9, '0')}`, rel: 'self', method: 'GET' }],
  });

  const build = () => {
    // 1,080 transactions every four hours in the first half of 2025, a sale
    // of 1,320 (every ten minutes) from 10 March, and 30 that do not affect
    // the balance.
    transactions = [];
    for (let k = 0; k < 1080; k += 1) transactions.push(transaction(k, T0 + k * 4 * HOUR));
    const sale = Date.parse('2025-03-10T00:05:00Z');
    for (let k = 0; k < 1320; k += 1) transactions.push(transaction(2000 + k, sale + k * 10 * 60000));
    for (let k = 0; k < 30; k += 1) transactions.push(transaction(5000 + k, T0 + k * DAY + HOUR, { code: 'T1105', balanceAffecting: false }));
    // 60 disputes updated 170 to 31 days ago, 70 in the last 29 days.
    disputes = [];
    for (let k = 0; k < 60; k += 1) disputes.push(dispute(k, NOW - (170 - k * (139 / 59)) * DAY));
    for (let k = 0; k < 70; k += 1) disputes.push(dispute(60 + k, NOW - (29 - k * (28 / 69)) * DAY));
    invoices = Array.from({ length: 230 }, (_, k) => invoice(k));
    products = Array.from({ length: 45 }, (_, k) => ({ id: `PROD-REC${String(k).padStart(5, '0')}`, name: `Plan product ${k}`, description: k % 3 ? `Service tier ${k}` : undefined, type: k % 2 ? 'SERVICE' : 'DIGITAL', category: 'SOFTWARE', create_time: isoZ(T0 + k * DAY), update_time: isoZ(T0 + k * DAY + HOUR), links: [{ href: `https://api-m.paypal.com/v1/catalogs/products/PROD-REC${String(k).padStart(5, '0')}`, rel: 'self', method: 'GET' }] }));
    plans = Array.from({ length: 12 }, (_, k) => ({ id: `P-REC${String(k).padStart(8, '0')}`, product_id: products[k].id, name: `Monthly ${k}`, description: `Monthly plan ${k}`, status: k % 4 === 3 ? 'INACTIVE' : 'ACTIVE', usage_type: 'LICENSED', quantity_supported: k % 2 === 0, billing_cycles: [{ frequency: { interval_unit: 'MONTH', interval_count: 1 }, tenure_type: 'REGULAR', sequence: 1, total_cycles: 0, pricing_scheme: { fixed_price: money(9.99 + k) } }], payment_preferences: { auto_bill_outstanding: true, setup_fee_failure_action: 'CONTINUE', payment_failure_threshold: 3 }, taxes: { percentage: '10', inclusive: false }, create_time: isoZ(T0 + k * DAY), update_time: isoZ(T0 + k * DAY + HOUR), links: [] }));
    subscriptions = Array.from({ length: 64 }, (_, k) => subscription(k, T0 + k * 5 * DAY));
  };
  build();

  const page = (req, maxSize, defSize = 10, maxPage = 2147483647) => {
    const size = Number(req.query.get('page_size') || defSize);
    const number = Number(req.query.get('page') || 1);
    if (!(size >= 1 && size <= maxSize)) return { bad: error(400, 'INVALID_REQUEST', 'Request is not well-formed, syntactically incorrect, or violates schema.', [{ field: 'page_size', value: String(size), location: 'query', issue: 'INVALID_PARAMETER_VALUE', description: `page_size must be between 1 and ${maxSize}.` }]) };
    if (!(number >= 1 && number <= maxPage)) return { bad: error(400, 'INVALID_REQUEST', 'Request is not well-formed, syntactically incorrect, or violates schema.', [{ field: 'page', value: String(number), location: 'query', issue: 'INVALID_PARAMETER_VALUE', description: `page must be between 1 and ${maxPage}.` }]) };
    return { size, number };
  };
  const list = (req, rows, key, maxSize, maxPage, totals = true) => {
    const p = page(req, maxSize, 10, maxPage);
    if (p.bad) return p.bad;
    const out = { [key]: rows.slice((p.number - 1) * p.size, p.number * p.size) };
    if (totals && req.query.get('total_required') === 'true') Object.assign(out, { total_items: rows.length, total_pages: Math.ceil(rows.length / p.size) });
    out.links = [{ href: `https://api-m.paypal.com${req.path}?page=${p.number}&page_size=${p.size}`, rel: 'self', method: 'GET' }];
    return { json: out };
  };

  const token = (req) => {
    if (req.method !== 'POST') return { status: 405, json: { name: 'METHOD_NOT_SUPPORTED' } };
    if (req.headers.authorization !== `Basic ${Buffer.from(`${CLIENT_ID}:${CLIENT_SECRET}`).toString('base64')}`) return { status: 401, json: { error: 'invalid_client', error_description: 'Client Authentication failed' } };
    if (req.body.grant_type !== 'client_credentials') return { status: 400, json: { error: 'unsupported_grant_type', error_description: 'Grant Type is NULL' } };
    tokens += 1;
    return { json: { scope: 'https://uri.paypal.com/services/invoicing https://uri.paypal.com/services/disputes/read-seller https://uri.paypal.com/services/subscriptions https://uri.paypal.com/services/reporting/search/read', access_token: ACCESS, token_type: 'Bearer', app_id: 'APP-80W284485P519543T', expires_in: 32400, nonce: '2025-01-01T00:00:00ZrecordedNonce' } };
  };

  const searchTransactions = (req) => {
    const s = req.query.get('start_date');
    const e = req.query.get('end_date');
    if (!s || !e || !RFC3339.test(s) || !RFC3339.test(e)) return error(400, 'INVALID_REQUEST', 'Request is not well-formed, syntactically incorrect, or violates schema.', [{ field: s ? 'end_date' : 'start_date', location: 'query', issue: 'MISSING_REQUIRED_PARAMETER', description: 'start_date and end_date are required, in RFC 3339 format with seconds.' }]);
    const from = Date.parse(s);
    const to = Date.parse(e);
    if (to - from > 31 * DAY) return error(400, 'INVALID_REQUEST', 'Request is not well-formed, syntactically incorrect, or violates schema.', [{ field: 'end_date', location: 'query', issue: 'INVALID_DATE_RANGE', description: 'Date range is greater than 31 days' }]);
    if (to < from) return error(400, 'INVALID_REQUEST', 'Request is not well-formed, syntactically incorrect, or violates schema.', [{ field: 'start_date', location: 'query', issue: 'INVALID_DATE_RANGE', description: 'Start date is after end date.' }]);
    if (from < NOW - 3 * 366 * DAY) return error(400, 'INVALID_REQUEST', 'Request is not well-formed, syntactically incorrect, or violates schema.', [{ field: 'start_date', location: 'query', issue: 'INVALID_START_DATE', description: 'Data for the given start date is not available.' }]);
    const p = page(req, 500, 100);
    if (p.bad) return p.bad;
    const refreshed = NOW - 3 * HOUR;
    const all = (req.query.get('balance_affecting_records_only') || 'Y') === 'N';
    const rows = transactions.filter((t) => {
      const at = Date.parse(t.transaction_info.transaction_initiation_date);
      return at >= from && at <= to && at <= refreshed && (all || t.balanceAffecting);
    });
    if (rows.length > 10000) return error(400, 'RESULTSET_TOO_LARGE', 'Result set size is greater than the maximum limit. Change the filter criteria and try again.');
    const fields = (req.query.get('fields') || 'transaction_info').split(',');
    const keep = (t) => Object.fromEntries(Object.entries(t).filter(([k]) => k !== 'balanceAffecting' && (fields.includes('all') || fields.includes(k))));
    const pages = Math.ceil(rows.length / p.size);
    return {
      json: {
        transaction_details: rows.slice((p.number - 1) * p.size, p.number * p.size).map(keep),
        account_number: ACCOUNT,
        start_date: pp(from),
        end_date: pp(Math.min(to, refreshed)),
        last_refreshed_datetime: pp(refreshed),
        page: p.number,
        total_items: rows.length,
        total_pages: pages,
        links: [{ href: `https://api-m.paypal.com/v1/reporting/transactions?page=${p.number}`, rel: 'self', method: 'GET' }, ...(p.number < pages ? [{ href: `https://api-m.paypal.com/v1/reporting/transactions?page=${p.number + 1}`, rel: 'next', method: 'GET' }] : [])],
      },
    };
  };

  const listDisputes = (req) => {
    const after = req.query.get('update_time_after');
    const before = req.query.get('update_time_before');
    for (const [name, v] of [['update_time_after', after], ['update_time_before', before]]) {
      if (v && (!RFC3339.test(v) || Date.parse(v) < NOW - 180 * DAY)) return error(400, 'INVALID_REQUEST', 'Request is not well-formed, syntactically incorrect, or violates schema.', [{ field: name, value: v, location: 'query', issue: 'INVALID_PARAMETER_VALUE', description: 'The time must be within the last 180 days, in RFC 3339 format.' }]);
    }
    const from = after ? Date.parse(after) : NOW - 180 * DAY;
    const to = before ? Date.parse(before) : Date.now();
    const rows = disputes.filter((d) => Date.parse(d.update_time) > from && Date.parse(d.update_time) <= to).sort((a, b) => Date.parse(b.update_time) - Date.parse(a.update_time));
    const p = page(req, 50, 10, 50);
    if (p.bad) return p.bad;
    const items = rows.slice((p.number - 1) * p.size, p.number * p.size);
    return { json: { items, links: [{ href: 'https://api-m.paypal.com/v1/customer/disputes', rel: 'self', method: 'GET' }, ...(p.number * p.size < rows.length ? [{ href: `https://api-m.paypal.com/v1/customer/disputes?page=${p.number + 1}&page_size=${p.size}`, rel: 'next', method: 'GET' }] : [])] } };
  };

  const handler = (req) => {
    if (req.path === '/v1/oauth2/token') return token(req);
    if (req.headers.authorization !== `Bearer ${ACCESS}`) return { status: 401, json: { name: 'AUTHENTICATION_FAILURE', message: 'Authentication failed due to invalid authentication credentials or a missing Authorization header.', links: [{ href: 'https://developer.paypal.com/docs/api/overview/#error', rel: 'information_link' }] } };
    calls += 1;
    if (calls === 7) return { status: 429, json: { name: 'RATE_LIMIT_REACHED', message: 'Too many requests. Blocked due to rate limiting.', debug_id: 'f0c2recorded2' } };
    if (req.method !== 'GET') return error(405, 'METHOD_NOT_SUPPORTED', 'The server does not implement the requested HTTP method.');
    switch (req.path) {
      case '/v1/reporting/transactions':
        return searchTransactions(req);
      case '/v1/reporting/balances':
        return { json: { balances: [{ currency: 'USD', primary: true, total_balance: money(15230.55), available_balance: money(14980.05), withheld_balance: money(250.5) }, { currency: 'EUR', primary: false, total_balance: money(2210.4, 'EUR'), available_balance: money(2210.4, 'EUR'), withheld_balance: money(0, 'EUR') }, { currency: 'GBP', primary: false, total_balance: money(0, 'GBP'), available_balance: money(0, 'GBP'), withheld_balance: money(0, 'GBP') }], account_id: ACCOUNT, as_of_time: isoZ(NOW - 3 * HOUR), last_refresh_time: isoZ(NOW - 3 * HOUR) } };
      case '/v1/customer/disputes':
        return listDisputes(req);
      case '/v2/invoicing/invoices':
        return list(req, invoices, 'items', 100, 1000);
      case '/v1/catalogs/products':
        return list(req, products.map(({ id, name, description, create_time, links }) => ({ id, name, description, create_time, links })), 'products', 20, 100000);
      case '/v1/billing/plans':
        return list(req, req.headers.prefer === 'return=representation' ? plans : plans.map(({ id, product_id, name, status, description, usage_type, create_time, links }) => ({ id, product_id, name, status, description, usage_type, create_time, links })), 'plans', 20, 10000000);
      case '/v1/billing/subscriptions':
        return list(req, subscriptions, 'subscriptions', 20, 10000000, false);
      default:
        return error(404, 'RESOURCE_NOT_FOUND', 'The specified resource does not exist.');
    }
  };

  return {
    clientId: CLIENT_ID,
    clientSecret: CLIENT_SECRET,
    handler,
    reset: build,
    tokens: () => tokens,
    // Six new transactions (six to 26 hours ago) and two from the last hour
    // that PayPal does not show yet; one dispute
    // changed and one new; two new invoices; one new subscription.
    advance: () => {
      const now = Date.now();
      for (let k = 0; k < 6; k += 1) transactions.push(transaction(8000 + k, now - (26 - k * 4) * HOUR));
      for (let k = 0; k < 2; k += 1) transactions.push(transaction(8100 + k, now - (50 - k * 10) * 60000));
      const changed = disputes.find((d) => d.dispute_id === 'PP-R-REC-10005');
      Object.assign(changed, { status: 'RESOLVED', dispute_state: 'RESOLVED', update_time: isoZ(now - 60000) });
      disputes.push(dispute(500, now - 120000, 'OPEN'));
      invoices.push(invoice(230), invoice(231));
      subscriptions.push(subscription(64, now - DAY));
    },
  };
};

module.exports = { createPaypalApi };
