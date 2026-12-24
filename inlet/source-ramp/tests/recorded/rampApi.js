'use strict';
// Recorded Ramp Developer API (v1) for the tests, written by hand from Ramp's
// own developer docs (docs.ramp.com: the Quickstart, Pagination, Rate limits,
// Errors, Monetary values and ERP guides, the plain-text API reference and
// the changelog), in the shape they document. NOT captured from a real Ramp
// business: every record here is sample data made up for the tests.
//
// https://api.ramp.com/developer/v1. An access token comes from
// POST /developer/v1/token (grant_type=client_credentials, the client ID and
// secret as HTTP Basic, scope required: the read scopes, each of which the app
// must have; tokens last 10 days, no refresh token). Then a bearer token on
// every request; a missing or wrong token answers 401, a token without the
// endpoint's scope 403, both in Ramp's error shape ({ error_v2: { error_code,
// message, additional_info } } with the legacy { error } beside it). Lists
// answer { data, page: { next } }, where next is the whole address of the
// next page (with an opaque start cursor) and null on the last page;
// page_size from 2 to 100 (default 20; anything else is a 422). Card
// transactions and reimbursements take updated_after (records changed after
// that time). The business (GET /business) is one object. One 429 on the way,
// with Retry-After.

const ORIGIN = 'https://api.ramp.com';
const CLIENT_ID = 'recorded-ramp-client-id';
const CLIENT_SECRET = 'recorded-ramp-client-secret';
const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const T_OLD = Date.parse('2024-06-01T00:00:00Z');
const GRANTED = ['business:read', 'users:read', 'departments:read', 'locations:read', 'cards:read', 'funds:read', 'spend_programs:read', 'transactions:read', 'reimbursements:read', 'bills:read', 'vendors:read', 'receipts:read', 'statements:read', 'transfers:read'];
const COUNTS = { users: 260, departments: 12, locations: 6, cards: 340, funds: 150, programs: 9, transactions: 2400, oldTransactions: 100, reimbursements: 420, oldReimbursements: 20, bills: 230, vendors: 180, receipts: 1300, statements: 24, transfers: 36 };
const PATHS = {
  '/developer/v1/users': ['users:read', 'users'],
  '/developer/v1/departments': ['departments:read', 'departments'],
  '/developer/v1/locations': ['locations:read', 'locations'],
  '/developer/v1/cards': ['cards:read', 'cards'],
  '/developer/v1/funds': ['funds:read', 'funds'],
  '/developer/v1/spend-programs': ['spend_programs:read', 'programs'],
  '/developer/v1/transactions': ['transactions:read', 'transactions'],
  '/developer/v1/reimbursements': ['reimbursements:read', 'reimbursements'],
  '/developer/v1/bills': ['bills:read', 'bills'],
  '/developer/v1/vendors': ['vendors:read', 'vendors'],
  '/developer/v1/receipts': ['receipts:read', 'receipts'],
  '/developer/v1/statements': ['statements:read', 'statements'],
  '/developer/v1/transfers': ['transfers:read', 'transfers'],
};

const pad = (k, n) => String(k).padStart(n, '0');
const iso = (t) => new Date(t).toISOString();
// Ramp's times as the docs show them, with an offset.
const ramp = (t) => new Date(t).toISOString().replace(/\.\d{3}Z$/, '+00:00');
const day = (t) => new Date(t).toISOString().slice(0, 10);
const uuid = (kind, k) => `${kind}${pad(k, 4)}-5e2a-4c1f-9b7d-${pad(k, 12)}`;
const money = (minor, currency = 'USD') => ({ amount: minor, currency_code: currency, minor_unit_conversion_rate: currency === 'JPY' ? 1 : 100 });
const err = (status, code, message, field) => ({
  status,
  json: { error_v2: { error_code: code, message, additional_info: field ? { [field]: [message] } : {} }, error: field ? { [field]: [message] } : { message } },
});
const cursorOf = (offset) => Buffer.from(JSON.stringify({ o: offset })).toString('base64url');
const offsetOf = (cursor) => {
  try {
    return JSON.parse(Buffer.from(cursor, 'base64url').toString()).o;
  } catch (e) {
    return null;
  }
};

const createRampApi = () => {
  const NOW = Date.now();
  const BASE = Math.floor(NOW / DAY) * DAY - 120 * DAY;
  const tokens = new Map();
  let calls = 0;
  let issued = 0;

  const department = (k) => ({ id: uuid('d0e1', k), name: ['Engineering', 'Sales', 'Marketing', 'Finance', 'Operations', 'Support', 'People', 'Legal', 'Design', 'Product', 'Data', 'Security'][k] });
  const location = (k) => ({ id: uuid('10c0', k), name: ['New York', 'San Francisco', 'Austin', 'Chicago', 'London', 'Toronto'][k], entity_id: uuid('e0e0', k < 4 ? 0 : 1) });
  const user = (k, status) => ({
    id: uuid('a5e1', k),
    first_name: `First${k}`,
    last_name: `Last${k}`,
    email: `user${k}@example.com`,
    phone: k % 3 ? `+1555010${pad(k % 1000, 4)}` : null,
    role: k === 0 ? 'BUSINESS_OWNER' : k % 25 === 1 ? 'BUSINESS_ADMIN' : k % 40 === 2 ? 'BUSINESS_BOOKKEEPER' : 'BUSINESS_USER',
    status: status || (k % 30 === 7 ? 'USER_INACTIVE' : k % 45 === 8 ? 'INVITE_PENDING' : 'USER_ACTIVE'),
    department_id: uuid('d0e1', k % COUNTS.departments),
    location_id: uuid('10c0', k % COUNTS.locations),
    manager_id: k < 10 ? null : uuid('a5e1', k % 10),
    employee_id: k % 8 ? `E${pad(k, 5)}` : null,
    entity_id: uuid('e0e0', k % COUNTS.locations < 4 ? 0 : 1),
    is_manager: k < 10,
    custom_fields: k % 5 === 0 ? [{ name: 'Cost center', value: `CC-${k % 7}` }] : [],
  });
  const program = (k) => ({
    id: uuid('5b00', k),
    display_name: ['Travel', 'Software', 'Meals', 'Office supplies', 'Marketing events', 'Hardware', 'Education', 'Wellness', 'Recruiting'][k],
    description: `Spend program ${k}`,
    icon: ['TravelIcon', 'SoftwareIcon', 'FoodIcon', 'SuppliesIcon', 'EventsIcon', 'HardwareIcon', 'EducationIcon', 'WellnessIcon', 'RecruitingIcon'][k],
    is_shareable: k % 3 === 0,
    issue_physical_card_if_needed: k % 2 === 0,
    permitted_spend_types: { primary_card_enabled: true, reimbursements_enabled: k % 2 === 1 },
    spending_restrictions: { limit: { amount: 100000 * (k + 1), currency_code: 'USD' }, interval: k % 2 ? 'MONTHLY' : 'ANNUAL', allowed_categories: [] },
  });
  const card = (k, state) => ({
    id: uuid('ca4d', k),
    display_name: `Card ${k}`,
    last_four: pad((k * 7919) % 10000, 4),
    cardholder_id: uuid('a5e1', k % COUNTS.users),
    cardholder_name: `First${k % COUNTS.users} Last${k % COUNTS.users}`,
    card_program_id: k % 4 ? uuid('5b00', k % COUNTS.programs) : null,
    state: state || (k % 17 === 0 ? 'TERMINATED' : k % 23 === 0 ? 'SUSPENDED' : k % 11 === 0 ? 'UNACTIVATED' : 'ACTIVE'),
    is_physical: k % 4 === 0,
    has_program_overridden: k % 9 === 0,
    entity_id: uuid('e0e0', k % 2),
    fund_id: uuid('f0d0', k % COUNTS.funds),
    spend_limit_id: uuid('f0d0', k % COUNTS.funds),
    expiration: `${pad(1 + (k % 12), 2)}${28 + (k % 4)}`,
    spending_restrictions: { amount: 500 + (k % 10) * 250, interval: ['MONTHLY', 'DAILY', 'TOTAL', 'ANNUAL'][k % 4], lock_date: null, categories: [], blocked_categories: k % 6 === 0 ? [7] : [], transaction_amount_limit: k % 5 === 0 ? 1000 : null },
    fulfillment: k % 4 === 0 ? { fulfillment_status: 'DELIVERED', shipping: null } : null,
    created_at: ramp(BASE - 200 * DAY + k * 6 * HOUR),
  });
  const fund = (k) => ({
    id: uuid('f0d0', k),
    display_name: `Fund ${k}`,
    spend_program_id: k % 5 ? uuid('5b00', k % COUNTS.programs) : null,
    entity_id: uuid('e0e0', k % 2),
    state: k % 19 === 0 ? 'TERMINATED' : k % 13 === 0 ? 'SUSPENDED' : 'ACTIVE',
    is_shareable: k % 3 === 0,
    permitted_spend_types: { physical_card: k % 4 === 0, virtual_card: true, reimbursements: k % 2 === 0 },
    spending_restrictions: { limit: { amount: 200000 + k * 1000, currency_code: 'USD' }, interval: 'MONTHLY', next_interval_resets_at: ramp(BASE + 130 * DAY) },
    balance: { cleared: money(k * 1234), pending: money(k * 56), total: money(k * 1290) },
    users: [{ id: uuid('a5e1', k % COUNTS.users) }, ...(k % 3 === 0 ? [{ id: uuid('a5e1', (k + 1) % COUNTS.users) }] : [])],
    cards: [{ id: uuid('ca4d', k % COUNTS.cards) }],
    created_at: ramp(BASE - 150 * DAY + k * DAY),
  });
  const MERCHANTS = ['Delta Air Lines', 'Amazon Web Services', 'Uber', 'Slack', 'Staples', 'Marriott', 'GitHub', 'Starbucks'];
  const transaction = (k, utt, updated, state) => {
    const holder = k % 200;
    return {
      id: uuid('7a00', k),
      amount: Math.round(((k * 3719) % 50000) + 100) / 100,
      currency_code: 'USD',
      original_transaction_amount: k % 15 === 0 ? { amount: Math.round(((k * 3719) % 50000) * 0.92 + 92), currency_code: 'EUR' } : { amount: Math.round(((k * 3719) % 50000) + 100), currency_code: 'USD' },
      state: state || (k % 29 === 0 ? 'DECLINED' : k % 50 === 3 ? 'PENDING' : 'CLEARED'),
      user_transaction_time: ramp(utt),
      settlement_date: k % 50 === 3 || k % 29 === 0 ? null : ramp(utt + DAY),
      updated_at: ramp(updated),
      synced_at: k % 4 === 0 ? ramp(updated) : null,
      sync_status: k % 4 === 0 ? 'SYNCED' : k % 4 === 1 ? 'SYNC_READY' : 'NOT_SYNC_READY',
      card_id: uuid('ca4d', holder),
      card_present: k % 3 === 0,
      card_holder: { user_id: uuid('a5e1', holder), first_name: `First${holder}`, last_name: `Last${holder}`, department_id: uuid('d0e1', holder % COUNTS.departments), department_name: department(holder % COUNTS.departments).name, location_id: uuid('10c0', holder % COUNTS.locations), location_name: location(holder % COUNTS.locations).name },
      merchant_id: uuid('3e40', k % MERCHANTS.length),
      merchant_name: MERCHANTS[k % MERCHANTS.length],
      merchant_descriptor: `${MERCHANTS[k % MERCHANTS.length].toUpperCase().slice(0, 18)} *${pad(k, 6)}`,
      merchant_category_code: ['3058', '7372', '4121', '7372', '5943', '3509', '7372', '5814'][k % 8],
      merchant_category_code_description: ['Airlines', 'Computer services', 'Taxicabs and rideshares', 'Computer services', 'Office supplies', 'Hotels', 'Computer services', 'Fast food restaurants'][k % 8],
      network_merchant_id: `NM${pad(k % MERCHANTS.length, 9)}`,
      sk_category_id: [3, 22, 30, 22, 25, 19, 22, 15][k % 8],
      sk_category_name: ['Airlines', 'Software', 'Taxi & Rideshare', 'Software', 'Office', 'Lodging', 'Software', 'Restaurants'][k % 8],
      // Before June 2026 only limit_id; both now, the same value.
      fund_id: k % 10 === 0 ? undefined : uuid('f0d0', k % COUNTS.funds),
      limit_id: uuid('f0d0', k % COUNTS.funds),
      spend_program_id: k % 3 ? uuid('5b00', k % COUNTS.programs) : null,
      entity_id: uuid('e0e0', holder % 2),
      memo: k % 6 === 0 ? `Client dinner ${k}` : null,
      trip_id: k % 40 === 0 ? uuid('7419', k / 40) : null,
      trip_name: k % 40 === 0 ? `Trip ${k / 40}` : null,
      receipts: k >= COUNTS.oldTransactions && k < COUNTS.oldTransactions + COUNTS.receipts ? [uuid('4ec0', k - COUNTS.oldTransactions)] : [],
      line_items: [{ amount: { amount: Math.round(((k * 3719) % 50000) + 100), currency_code: 'USD' }, accounting_field_selections: [] }],
      accounting_field_selections: k % 2 ? [{ id: uuid('acc0', k % 9), name: `GL 6${pad(k % 9, 3)}`, type: 'GL_ACCOUNT', external_id: `6${pad(k % 9, 3)}`, category_info: { id: 'gl', name: 'GL account', type: 'GL_ACCOUNT', external_id: 'gl' } }] : [],
      policy_violations: k % 33 === 0 ? [{ id: uuid('901c', k), type: 'MISSING_RECEIPT', memo: null, created_at: ramp(utt + HOUR) }] : [],
      disputes: [],
      merchant_location: { city: ['Atlanta', 'Seattle', 'Austin', 'San Francisco'][k % 4], state: ['GA', 'WA', 'TX', 'CA'][k % 4], country: 'US', postal_code: null },
    };
  };
  // Transactions: the first 100 last changed in 2024 (before the tests' start
  // date); the rest one an hour from BASE, changed when they settled a day
  // later (and every 13th five days after that).
  const transactionTimes = (k) => {
    if (k < COUNTS.oldTransactions) return [T_OLD + k * HOUR - DAY, T_OLD + k * HOUR];
    const utt = BASE + k * HOUR;
    return [utt, utt + DAY + (k % 13 === 0 ? 5 * DAY : 0)];
  };
  const reimbursement = (k, created, updated, state) => {
    const type = k % 5 === 0 ? 'MILEAGE' : k % 17 === 0 ? 'PER_DIEM' : 'OUT_OF_POCKET';
    const minor = 1500 + ((k * 2711) % 40000);
    const holder = k % 120;
    return {
      id: uuid('4e1b', k),
      type,
      state: state || (k % 9 === 0 ? 'PENDING' : k % 7 === 0 ? 'APPROVED' : k % 31 === 0 ? 'REJECTED' : 'REIMBURSED'),
      direction: k % 37 === 0 ? 'USER_TO_BUSINESS' : 'BUSINESS_TO_USER',
      user_id: uuid('a5e1', holder),
      user_full_name: `First${holder} Last${holder}`,
      user_email: `user${holder}@example.com`,
      amount: minor / 100,
      currency: 'USD',
      original_reimbursement_amount: { amount: minor, currency_code: 'USD' },
      merchant: type === 'MILEAGE' ? null : MERCHANTS[k % MERCHANTS.length],
      memo: k % 4 === 0 ? `Expense ${k}` : null,
      transaction_date: day(created - 2 * DAY),
      accounting_date: ramp(created),
      created_at: ramp(created),
      submitted_at: ramp(created + HOUR),
      approved_at: k % 9 === 0 ? null : ramp(created + 6 * HOUR),
      updated_at: ramp(updated),
      synced_at: k % 3 === 0 ? ramp(updated) : null,
      sync_status: k % 3 === 0 ? 'SYNCED' : 'SYNC_READY',
      entity_id: uuid('e0e0', holder % 2),
      fund_id: k % 4 ? uuid('f0d0', k % COUNTS.funds) : undefined,
      spend_limit_id: uuid('f0d0', k % COUNTS.funds),
      trip_id: null,
      distance: type === 'MILEAGE' ? 12.5 + (k % 40) : null,
      start_location: type === 'MILEAGE' ? '1 Main St, New York, NY' : null,
      end_location: type === 'MILEAGE' ? '200 Park Ave, New York, NY' : null,
      receipts: type === 'MILEAGE' ? [] : [uuid('4ec1', k)],
      line_items: [{ amount: money(minor), merchant_amount: money(minor), accounting_field_selections: [] }],
      accounting_field_selections: [],
    };
  };
  const reimbursementTimes = (k) => {
    if (k < COUNTS.oldReimbursements) return [T_OLD + k * DAY, T_OLD + k * DAY + 2 * DAY];
    const created = BASE + k * 5 * HOUR;
    return [created, created + 2 * DAY];
  };
  const vendor = (k, created) => ({
    id: uuid('7e4d', k),
    name: `Vendor ${k} LLC`,
    is_active: k % 12 !== 0,
    country: k % 10 === 9 ? 'CA' : 'US',
    state: k % 10 === 9 ? null : ['NY', 'CA', 'TX', 'VA'][k % 4],
    vendor_owner_id: uuid('a5e1', k % 20),
    parent_vendor_id: k % 30 === 29 ? uuid('7e4d', k - 1) : null,
    accounting_vendor_remote_id: k % 2 ? `V-${pad(k, 4)}` : null,
    address: { address_line_1: `${k} Market St`, city: 'Springfield', state: ['NY', 'CA', 'TX', 'VA'][k % 4], postal_code: pad(10000 + k, 5), country: 'US' },
    addresses: [{ id: uuid('add0', k), is_default: true, address_line_1: `${k} Market St`, city: 'Springfield', country: 'US' }],
    created_at: ramp(created),
    // Ramp added updated_at in October 2026; older vendors may have none.
    updated_at: k % 10 === 0 ? null : ramp(created + 3 * DAY),
  });
  const bill = (k, created) => {
    const minor = 25000 + ((k * 7907) % 900000);
    const paid = k % 3 !== 0;
    return {
      id: uuid('b111', k),
      invoice_number: `INV-${pad(k, 5)}`,
      status: paid ? 'PAID' : 'OPEN',
      status_summary: paid ? 'PAID' : k % 2 ? 'APPROVAL_PENDING' : 'AWAITING_PAYMENT',
      approval_status: paid ? 'APPROVED' : k % 2 ? 'PENDING' : 'APPROVED',
      sync_status: paid && k % 2 ? 'BILL_AND_PAYMENT_SYNCED' : paid ? 'BILL_SYNCED' : 'NOT_SYNCED',
      is_payment_sync_ready: paid && k % 2 === 0,
      amount: money(minor, k % 25 === 0 ? 'EUR' : 'USD'),
      fx_conversion_rate: k % 25 === 0 ? '1.08' : '1',
      vendor: { id: uuid('7e4d', k % COUNTS.vendors), name: `Vendor ${k % COUNTS.vendors} LLC`, type: 'BUSINESS' },
      vendor_contact_id: null,
      bill_owner: { id: uuid('a5e1', k % 20), first_name: `First${k % 20}`, last_name: `Last${k % 20}` },
      entity_id: uuid('e0e0', k % 2),
      purchase_order_id: k % 8 === 0 ? uuid('9000', k) : undefined,
      memo: k % 5 === 0 ? `Quarterly service ${k}` : undefined,
      vendor_memo: undefined,
      issued_at: day(created - 5 * DAY),
      due_at: day(created + 25 * DAY),
      paid_at: paid ? ramp(created + 20 * DAY) : undefined,
      accounting_date: day(created - 5 * DAY),
      posting_date: day(created),
      created_at: ramp(created),
      archived_at: null,
      draft_bill_id: null,
      draft_bill_created_at: null,
      payment: paid ? { amount: money(minor), payment_date: day(created + 20 * DAY), payment_method: k % 2 ? 'ACH' : 'CHECK', trace_id: null, details: {} } : null,
      line_items: [{ amount: money(minor), memo: null, accounting_field_selections: [] }],
      inventory_line_items: [],
      accounting_field_selections: [],
      attachments: [{ id: uuid('a77a', k), attachment_type: 'INVOICE', url: `https://example.com/invoices/${k}.pdf` }],
      invoice_urls: [`https://example.com/invoices/${k}.pdf`],
      item_receipt_ids: [],
      applied_vendor_credits: [],
      related_bills: [],
      deep_link_url: `https://app.ramp.com/bill-pay/bills/${uuid('b111', k)}`,
    };
  };
  const receipt = (k, created) => ({ id: uuid('4ec0', k), transaction_id: uuid('7a00', k + COUNTS.oldTransactions), user_id: uuid('a5e1', (k + COUNTS.oldTransactions) % 200), receipt_url: `https://receipts.example.com/${k}.jpg`, created_at: ramp(created) });
  const statement = (k) => {
    const start = Date.UTC(2024, k, 1);
    const end = Date.UTC(2024, k + 1, 1) - 1000;
    return { id: uuid('57a7', k), start_date: ramp(start), end_date: ramp(end), opening_balance: { amount: k * 100000, currency_code: 'USD' }, ending_balance: { amount: (k + 1) * 100000, currency_code: 'USD' }, charges: { amount: 450000 + k * 1000, count: 300 + k }, payments: { amount: 350000, count: 2 }, credits: { amount: 1000, count: 1 }, statement_url: `https://app.ramp.com/statements/${uuid('57a7', k)}`, created_at: ramp(end + DAY) };
  };
  const transfer = (k, created) => ({ id: uuid('7f00', k), status: k % 12 === 11 ? 'PROCESSING' : 'COMPLETED', amount: { amount: 500000 + k * 2500, currency_code: 'USD' }, payment_id: `PMT-${pad(k, 5)}`, entity_id: uuid('e0e0', k % 2), sync_status: k % 3 === 0 ? 'SYNCED' : 'SYNC_READY', created_at: ramp(created) });

  const data = {
    departments: Array.from({ length: COUNTS.departments }, (_, k) => department(k)),
    locations: Array.from({ length: COUNTS.locations }, (_, k) => location(k)),
    users: Array.from({ length: COUNTS.users }, (_, k) => user(k)),
    programs: Array.from({ length: COUNTS.programs }, (_, k) => program(k)),
    cards: Array.from({ length: COUNTS.cards }, (_, k) => card(k)),
    funds: Array.from({ length: COUNTS.funds }, (_, k) => fund(k)),
    transactions: Array.from({ length: COUNTS.transactions }, (_, k) => transaction(k, ...transactionTimes(k))),
    reimbursements: Array.from({ length: COUNTS.reimbursements }, (_, k) => reimbursement(k, ...reimbursementTimes(k))),
    bills: Array.from({ length: COUNTS.bills }, (_, k) => bill(k, BASE + k * 10 * HOUR)),
    vendors: Array.from({ length: COUNTS.vendors }, (_, k) => vendor(k, BASE - 300 * DAY + k * DAY)),
    receipts: Array.from({ length: COUNTS.receipts }, (_, k) => receipt(k, BASE + (k + COUNTS.oldTransactions) * HOUR + 2 * HOUR)),
    statements: Array.from({ length: COUNTS.statements }, (_, k) => statement(k)),
    transfers: Array.from({ length: COUNTS.transfers }, (_, k) => transfer(k, BASE - 200 * DAY + k * 9 * DAY)),
  };
  const business = { id: uuid('b05e', 1), business_name_legal: 'Example Robotics, Inc.', business_name_on_card: 'EXAMPLE ROBOTICS', business_memo: null, phone: '+15550100000', website: 'https://example.com', active: true, enforce_sso: true, is_integrated_with_slack: false, is_reimbursements_enabled: true, limit_locked: false, billing_address: { address1: '1 Main St', address2: null, city: 'New York', state: 'NY', postal_code: '10001', country: 'US' }, created_time: ramp(Date.parse('2021-03-15T14:00:00Z')) };

  const token = (req) => {
    if (req.method !== 'POST') return { status: 405, json: { error: 'method_not_allowed' } };
    if (req.headers.authorization !== `Basic ${Buffer.from(`${CLIENT_ID}:${CLIENT_SECRET}`).toString('base64')}`) return { status: 401, json: { error: 'invalid_client', error_description: 'Client authentication failed' } };
    const body = req.body || {};
    if (body.grant_type !== 'client_credentials') return { status: 400, json: { error: 'unsupported_grant_type', error_description: 'Unsupported grant type' } };
    const asked = String(body.scope || '').split(' ').filter(Boolean);
    if (!asked.length) return { status: 400, json: { error: 'invalid_scope', error_description: 'A scope is required' } };
    const bad = asked.find((s) => !GRANTED.includes(s));
    if (bad) return { status: 400, json: { error: 'invalid_scope', error_description: `The app does not have the scope ${bad}` } };
    issued += 1;
    const access = `recorded-ramp-access-${issued}`;
    tokens.set(access, asked);
    return { json: { access_token: access, token_type: 'Bearer', expires_in: 864000, scope: asked.join(' ') } };
  };

  // A page of a list: page_size 2 to 100 (default 20), an opaque start, and
  // the whole next page address (the same query, a new start) while more
  // follow.
  const list = (req, rows) => {
    const size = req.query.has('page_size') ? Number(req.query.get('page_size')) : 20;
    if (!Number.isInteger(size) || size < 2 || size > 100) return err(422, 'DEVELOPER_7001', 'Value must be between 2 and 100', 'page_size');
    const offset = req.query.has('start') ? offsetOf(req.query.get('start')) : 0;
    if (!Number.isInteger(offset)) return err(422, 'DEVELOPER_7001', 'Invalid start cursor', 'start');
    let next = null;
    if (offset + size < rows.length) {
      const q = new URLSearchParams(req.query);
      q.set('start', cursorOf(offset + size));
      next = `${ORIGIN}${req.path}?${q}`;
    }
    return { json: { data: rows.slice(offset, offset + size), page: { next } } };
  };

  // Records changed after updated_after; newest first, as Ramp lists them.
  const changed = (req, rows, newest) => {
    let found = rows;
    if (req.query.has('updated_after')) {
      const after = Date.parse(req.query.get('updated_after'));
      if (Number.isNaN(after)) return { bad: err(422, 'DEVELOPER_7001', 'Not a valid datetime.', 'updated_after') };
      found = rows.filter((r) => Date.parse(r.updated_at) > after);
    }
    return { rows: found.slice().sort((a, b) => Date.parse(b[newest]) - Date.parse(a[newest]) || (a.id < b.id ? -1 : 1)) };
  };

  const handler = (req) => {
    if (req.path === '/developer/v1/token') return token(req);
    const bearer = String(req.headers.authorization || '').replace(/^Bearer /, '');
    const scopes = tokens.get(bearer);
    if (!scopes) return err(401, 'DEVELOPER_401', 'Invalid or missing API token');
    calls += 1;
    if (calls === 6) return { status: 429, headers: { 'retry-after': '1' }, json: { error_v2: { error_code: 'RATE_LIMITED', message: 'Too many requests', additional_info: {} } } };
    if (req.method !== 'GET') return err(405, 'DEVELOPER_405', 'Method not allowed');
    if (req.path === '/developer/v1/business') {
      if (!scopes.includes('business:read')) return err(403, 'DEVELOPER_403', 'Missing scope business:read');
      return { json: business };
    }
    const known = PATHS[req.path];
    if (!known) return err(404, 'DEVELOPER_404', 'Not found');
    const [scope, name] = known;
    if (!scopes.includes(scope)) return err(403, 'DEVELOPER_403', `Missing scope ${scope}`);
    if (name === 'transactions' || name === 'reimbursements') {
      const out = changed(req, data[name], name === 'transactions' ? 'user_transaction_time' : 'created_at');
      return out.bad || list(req, out.rows);
    }
    return list(req, data[name]);
  };

  return {
    clientId: CLIENT_ID,
    clientSecret: CLIENT_SECRET,
    origin: ORIGIN,
    granted: GRANTED,
    handler,
    data: () => data,
    tokensIssued: () => issued,
    // A new user, card, bill, vendor, transfer and five receipts; five card
    // states changed; five new card transactions and three changed (pending to
    // cleared); two new reimbursements and one changed (approved to
    // reimbursed).
    advance: () => {
      const now = Date.now();
      data.users.push(user(COUNTS.users, 'INVITE_PENDING'));
      for (const k of [1, 2, 3, 5, 7]) data.cards[k] = card(k, 'SUSPENDED');
      data.cards.push(card(COUNTS.cards, 'UNACTIVATED'));
      for (let i = 0; i < 5; i += 1) {
        const k = COUNTS.transactions + i;
        const utt = now - (5 - i) * 10 * MINUTE;
        data.transactions.push(transaction(k, utt, utt, 'PENDING'));
      }
      for (const k of [503, 903, 1503]) {
        const [utt] = transactionTimes(k);
        data.transactions[k] = transaction(k, utt, now - 30 * MINUTE, 'CLEARED');
      }
      for (let i = 0; i < 2; i += 1) data.reimbursements.push(reimbursement(COUNTS.reimbursements + i, now - (2 - i) * HOUR, now - (2 - i) * HOUR + MINUTE, 'PENDING'));
      const [created] = reimbursementTimes(70);
      data.reimbursements[70] = reimbursement(70, created, now - 20 * MINUTE, 'REIMBURSED');
      data.bills.push(bill(COUNTS.bills, now - 2 * HOUR));
      data.vendors.push(vendor(COUNTS.vendors, now - 3 * HOUR));
      data.transfers.push(transfer(COUNTS.transfers, now - HOUR));
      for (let i = 0; i < 5; i += 1) data.receipts.push(receipt(COUNTS.receipts + i, now - i * MINUTE));
    },
  };
};

module.exports = { createRampApi, ORIGIN };
