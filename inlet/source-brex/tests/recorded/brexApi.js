'use strict';
// Recorded Brex API for the tests, written by hand from Brex's own API
// reference (developer.brex.com: the Team, Transactions, Expenses, Budgets
// and Payments APIs and the pagination guide), in the shape it documents.
// NOT captured from a real Brex account: every record here is sample data
// made up for the tests.
//
// https://api.brex.com, signed in with a user token as a Bearer token; a
// wrong token answers 401 (Brex does not document the error body, so it is
// { message } here). Every list answers { items, next_cursor }, with
// next_cursor null on the last page and passed back as cursor; limit is 100
// by default and at most 1000 (at most 100 for expenses); more answers 400.
// Lists: users (archived users left out unless asked for), departments,
// locations, cost centers, cards (every card when no user_id is given), card
// accounts (GET /v2/accounts/card answers a plain list of accounts), cash
// accounts, primary card statements, primary card transactions and the
// transactions of each cash account (posted_at_start: on or after that time,
// by posted_at_date, a day), expenses (updated_at_start; expand[]=merchant
// adds the merchant), budgets (v2), spend limits (v2), vendors and transfers.
// Money is { amount, currency } with the amount in cents. One 429 on the way.

const ORIGIN = 'https://api.brex.com';
const TOKEN = 'recorded-brex-user-token-000000000000000000000000';
const DAY = 24 * 3600 * 1000;
const HOUR = 3600 * 1000;
const T0 = Date.parse('2025-01-01T00:00:00Z');
const COUNTS = { users: 340, departments: 12, locations: 8, costCenters: 15, cards: 420, statements: 24, cardTx: 2640, expenses: 640, budgets: 30, spendLimits: 140, vendors: 230, transfers: 310 };

const iso = (t) => new Date(t).toISOString();
const day = (t) => iso(t).slice(0, 10);
const pad = (k, n) => String(k).padStart(n, '0');
const money = (amount, currency = 'USD') => ({ amount, currency });
const bad = (message) => ({ status: 400, json: { message } });
const cursorOf = (offset) => Buffer.from(JSON.stringify({ o: offset })).toString('base64url');
const offsetOf = (cursor) => {
  try {
    return JSON.parse(Buffer.from(cursor, 'base64url').toString()).o;
  } catch (e) {
    return null;
  }
};
const DEPARTMENTS = ['Engineering', 'Sales', 'Marketing', 'Finance', 'People', 'Operations', 'Legal', 'Support', 'Design', 'Product', 'Data', 'Security'];
const LOCATIONS = ['New York', 'San Francisco', 'Austin', 'Chicago', 'London', 'Toronto', 'Remote US', 'Remote EU'];
const MERCHANTS = [
  ['AMAZON WEB SERVICES', '7372', 'USA'],
  ['DELTA AIR LINES', '3058', 'USA'],
  ['UBER *TRIP', '4121', 'USA'],
  ['MARRIOTT LONDON', '3509', 'GBR'],
  ['SLACK TECHNOLOGIES', '7372', 'USA'],
  ['BLUE BOTTLE COFFEE', '5814', 'USA'],
  ['WEWORK', '6513', 'USA'],
];
const CATEGORIES = ['SOFTWARE_NON_RECURRING', 'AIRLINE_EXPENSES', 'TAXI_AND_RIDESHARE', 'LODGING', 'SOFTWARE_NON_RECURRING', 'RESTAURANTS', 'RENT'];

const createBrexApi = () => {
  let data;
  let calls = 0;

  const userId = (k) => `cuuser_${pad(k, 10)}`;
  const deptId = (k) => `cd_${pad(k, 8)}`;
  const locId = (k) => `cl_${pad(k, 8)}`;
  const ccId = (k) => `ccc_${pad(k, 8)}`;
  const cashId = (k) => `dpacc_${pad(k, 12)}`;

  const user = (k, status) => ({
    id: userId(k),
    first_name: `First${k}`,
    last_name: `Last${k}`,
    email: `user${k}@example.com`,
    status,
    manager_id: k === 0 ? null : userId(Math.floor((k - 1) / 8)),
    department_id: deptId(k % COUNTS.departments),
    location_id: locId(k % COUNTS.locations),
    title_id: k % 4 ? `ct_${pad(k % 20, 6)}` : null,
    cost_center_id: k % 3 ? ccId(k % COUNTS.costCenters) : null,
    legal_entity_id: 'legal_entity_000001',
    role_name: k === 0 ? 'Account admin' : k % 25 === 0 ? 'Card admin' : 'Employee',
    metadata: k % 10 === 0 ? { employee_number: `E${pad(k, 5)}` } : {},
    remote_display_id: `hr-${pad(k, 5)}`,
  });

  const card = (k, created) => {
    const vendor = k % 7 === 0;
    return {
      id: `card_${pad(k, 10)}`,
      owner: { type: 'USER', user_id: userId(k % 300) },
      status: k % 31 === 0 ? 'TERMINATED' : k % 17 === 0 ? 'LOCKED' : k % 11 === 0 ? 'SHIPPED' : 'ACTIVE',
      last_four: pad((k * 37) % 10000, 4),
      card_name: vendor ? `Vendor card ${MERCHANTS[k % MERCHANTS.length][0]}` : `First${k % 300} Last${k % 300}`,
      card_type: vendor || k % 2 ? 'VIRTUAL' : 'PHYSICAL',
      limit_type: vendor ? 'CARD' : 'USER',
      spend_controls: vendor
        ? { spend_limit: money(50000 + k * 100), spend_available: money(20000 + k * 10), spend_duration: ['MONTHLY', 'QUARTERLY', 'YEARLY', 'ONE_TIME'][k % 4], reason: 'Software subscription', lock_after_date: null, allowed_merchant_details: [{ name: MERCHANTS[k % MERCHANTS.length][0] }], blocked_merchant_details: [] }
        : null,
      billing_address: { line1: '100 Main St', line2: 'Floor 5', city: 'New York', state: 'NY', country: 'US', postal_code: '10001', phone_number: '+12125550100' },
      mailing_address: vendor || k % 2 ? null : { line1: `${k} Market St`, line2: null, city: 'San Francisco', state: 'CA', country: 'US', postal_code: '94105', phone_number: null },
      expiration_date: { month: 1 + (k % 12), year: 2027 + (k % 4) },
      has_been_transferred: k % 50 === 0,
      metadata: k % 9 === 0 ? { project: `p-${k % 5}` } : null,
      budget_id: k % 5 === 0 ? `budget_${pad(k % COUNTS.budgets, 6)}` : null,
      partner: null,
      created_at: iso(created),
    };
  };

  // 40 posted in the last ten days of 2024, then 4 a day for 650 days from
  // 2025-01-01 (to 2026-10-12).
  const cardTx = (k, posted) => {
    const type = k % 53 === 0 ? 'REFUND' : k % 97 === 0 ? 'REWARDS_CREDIT' : k % 211 === 0 ? 'CHARGEBACK' : 'PURCHASE';
    const m = MERCHANTS[k % MERCHANTS.length];
    const foreign = m[2] === 'GBR';
    return {
      id: `ctx_${pad(k, 12)}`,
      card_id: type === 'REWARDS_CREDIT' ? null : `card_${pad(k % COUNTS.cards, 10)}`,
      description: type === 'REWARDS_CREDIT' ? 'Rewards credit' : m[0],
      amount: money(type === 'PURCHASE' ? 500 + ((k * 731) % 90000) : -(500 + ((k * 131) % 9000)), foreign ? 'GBP' : 'USD'),
      initiated_at_date: day(posted - (k % 3) * DAY),
      posted_at_date: day(posted),
      type,
      merchant: type === 'REWARDS_CREDIT' ? null : { raw_descriptor: m[0], mcc: m[1], country: m[2] },
      card_metadata: k % 40 === 0 ? { po: `PO-${k}` } : null,
      expense_id: type === 'PURCHASE' && k % 4 !== 3 ? `expense_${pad(k % COUNTS.expenses, 10)}` : null,
      card_transaction_operation_reference_id: type === 'REWARDS_CREDIT' ? null : `ref_${pad(k, 12)}`,
      usd_equivalent_amount: type === 'REWARDS_CREDIT' ? null : money(foreign ? 1270 + k : 500 + ((k * 731) % 90000), 'USD'),
    };
  };

  const cashTx = (acct, k, posted) => ({
    id: `cashtx_${acct}_${pad(k, 8)}`,
    description: k % 5 === 0 ? 'Interest' : k % 3 === 0 ? 'Card payment' : `Payment to vendor ${k % COUNTS.vendors}`,
    amount: money(k % 5 === 0 ? 1200 + k : -(10000 + ((k * 977) % 500000))),
    initiated_at_date: day(posted - DAY),
    posted_at_date: day(posted),
    type: k % 5 === 0 ? 'INTEREST' : k % 3 === 0 ? 'CARD_COLLECTION' : 'PAYMENT',
    transfer_id: k % 5 && k % 3 ? `transfer_${pad(k % COUNTS.transfers, 10)}` : null,
  });

  const expense = (k, updated, status) => {
    const m = MERCHANTS[k % MERCHANTS.length];
    const type = k % 9 === 0 ? 'REIMBURSEMENT' : k % 23 === 0 ? 'BILLPAY' : 'CARD';
    const amount = 500 + ((k * 731) % 90000);
    return {
      id: `expense_${pad(k, 10)}`,
      memo: k % 4 ? `Team expense ${k}` : null,
      location_id: locId(k % COUNTS.locations),
      department_id: deptId(k % COUNTS.departments),
      cost_center_id: k % 3 ? ccId(k % COUNTS.costCenters) : null,
      category: CATEGORIES[k % CATEGORIES.length],
      merchant_id: type === 'CARD' ? `merchant_${pad(k % MERCHANTS.length, 6)}` : null,
      budget_id: `budget_${pad(k % COUNTS.budgets, 6)}`,
      original_amount: money(amount, m[2] === 'GBR' ? 'GBP' : 'USD'),
      billing_amount: money(m[2] === 'GBR' ? Math.round(amount * 1.27) : amount),
      budget_amount: money(m[2] === 'GBR' ? Math.round(amount * 1.27) : amount),
      purchased_amount: money(amount, m[2] === 'GBR' ? 'GBP' : 'USD'),
      usd_equivalent_amount: money(m[2] === 'GBR' ? Math.round(amount * 1.27) : amount),
      purchased_at: iso(updated - 2 * DAY),
      updated_at: iso(updated),
      submitted_at: status === 'DRAFT' ? null : iso(updated - DAY),
      approved_at: ['APPROVED', 'SETTLED'].includes(status) ? iso(updated - HOUR) : null,
      payment_posted_at: status === 'SETTLED' ? iso(updated) : null,
      exported_at: null,
      status,
      payment_status: status === 'SETTLED' ? 'CLEARED' : status === 'VOID' ? 'CANCELED' : 'NOT_STARTED',
      derived_compliance_status: k % 8 === 0 ? 'DOCUMENTATION_DUE' : 'COMPLETED',
      expense_type: type,
      user_id: userId(k % 300),
      card_transaction_reference_id: type === 'CARD' ? `ref_${pad(k, 12)}` : null,
      spending_entity_id: 'legal_entity_000001',
      billing_entity_id: 'legal_entity_000001',
      trip_id: k % 13 === 0 ? `trip_${pad(k, 6)}` : null,
      dashboard_url: `https://dashboard.brex.com/expenses/expense_${pad(k, 10)}`,
      receipts: k % 8 === 0 ? [] : [{ id: `receipt_${pad(k, 10)}` }],
      custom_fields: k % 6 === 0 ? [{ key: 'project', display_name: 'Project', value: { value_type: 'SINGLE_VALUE', data_type: 'STRING', value: `p-${k % 5}` } }] : [],
      expense_line_items: [],
      review: { compliance_status: k % 8 === 0 ? 'DUE' : 'COMPLETE', approval_steps: [{ status: status === 'SUBMITTED' ? 'PENDING' : 'APPROVED', reviewer: { user_id: userId(0) }, resolved_at: null }] },
      // Only with expand[]=merchant.
      merchant: type === 'CARD' ? { raw_descriptor: m[0], mcc: m[1], country: m[2] } : null,
    };
  };

  const budget = (k) => ({
    budget_id: `budget_${pad(k, 6)}`,
    account_id: 'account_000001',
    name: k === 0 ? 'Company' : `${DEPARTMENTS[k % DEPARTMENTS.length]} budget ${k}`,
    description: k % 2 ? 'Quarterly team spend' : null,
    parent_budget_id: k === 0 ? null : 'budget_000000',
    owner_user_ids: [userId(k % 300)],
    period_recurrence_type: ['MONTHLY', 'QUARTERLY', 'YEARLY', 'ONE_TIME', 'WEEKLY'][k % 5],
    start_date: day(T0 + k * 7 * DAY),
    end_date: k % 5 === 3 ? day(T0 + (k * 7 + 90) * DAY) : null,
    amount: money(1000000 * (1 + (k % 10))),
    spend_budget_status: k % 11 === 10 ? 'ARCHIVED' : 'ACTIVE',
    limit_type: 'SOFT',
  });

  const spendLimit = (k) => ({
    id: `spend_limit_${pad(k, 6)}`,
    account_id: 'account_000001',
    name: `Limit ${k}`,
    description: k % 3 ? `Spend limit ${k}` : null,
    parent_budget_id: `budget_${pad(k % COUNTS.budgets, 6)}`,
    status: k % 19 === 0 ? 'EXPIRED' : 'ACTIVE',
    period_recurrence_type: ['PER_MONTH', 'PER_QUARTER', 'PER_YEAR', 'ONE_TIME', 'PER_WEEK'][k % 5],
    start_date: day(T0 + k * DAY),
    end_date: k % 5 === 3 ? day(T0 + (k + 30) * DAY) : null,
    start_time_utc: iso(T0 + k * DAY),
    end_time_utc: k % 5 === 3 ? iso(T0 + (k + 30) * DAY) : null,
    expense_visibility: k % 2 ? 'SHARED' : 'PRIVATE',
    authorization_visibility: 'PUBLIC',
    limit_increase_setting: k % 4 ? 'ENABLED' : 'DISABLED',
    spend_type: k % 3 ? 'BUDGET_PROVISIONED_CARDS_ONLY' : 'NON_BUDGET_PROVISIONED_CARDS_ALLOWED',
    auto_transfer_cards_setting: 'DISABLED',
    auto_create_limit_cards_setting: k % 2 ? 'ALL_MEMBERS' : 'DISABLED',
    owner_user_ids: [userId(k % 300)],
    member_user_ids: [userId((k + 1) % 300), userId((k + 2) % 300)],
    expense_policy_id: `policy_${pad(k % 4, 4)}`,
    limit_increase_request_policy_id: null,
    limit_approval_policy_id: k % 2 ? `policy_${pad(9, 4)}` : null,
    legal_entity_id: 'legal_entity_000001',
    department_id: deptId(k % COUNTS.departments),
    merchant_category_controls: k % 6 === 0 ? { allowed_merchant_categories: ['RESTAURANTS'], blocked_merchant_categories: [] } : null,
    transaction_limit: k % 4 === 0 ? money(250000) : null,
    authorization_settings: { base_limit: money(500000 + k * 1000), limit_with_increases: money(500000 + k * 1000 + (k % 3) * 50000), limit_buffer_percentage: 10, authorization_type: k % 3 ? 'HARD' : 'SOFT', rollover_refresh_rate: 'OFF' },
    current_period_balance: { start_date: '2026-12-01', end_date: '2027-01-01', start_time: '2026-12-01T00:00:00Z', end_time: '2027-01-01T00:00:00Z', amount_spent: money(1000 * k), rollover_amount: money(0) },
  });

  const vendor = (k) => ({
    id: `vendor_${pad(k, 8)}`,
    company_name: `Supplier ${k} Inc.`,
    email: k % 4 ? `billing@supplier${k}.example.com` : null,
    phone: k % 3 ? `+1212555${pad(k % 10000, 4)}` : null,
    payment_accounts: Array.from({ length: k % 3 }, (_, j) => ({
      details: {
        type: ['ACH', 'DOMESTIC_WIRE', 'CHEQUE', 'INTERNATIONAL_WIRE'][(k + j) % 4],
        payment_instrument_id: `pi_${pad(k, 8)}_${j}`,
        routing_number: '021000021',
        account_number: `9${pad(k, 8)}${j}`,
        address: { line1: `${k} Supply Way`, city: 'Newark', state: 'NJ', country: 'US', postal_code: '07102' },
        account_type: 'CHECKING',
        account_class: 'BUSINESS',
        recipient_name: `Supplier ${k} Inc.`,
        beneficiary_bank_name: 'Example Bank',
      },
    })),
  });

  const transfer = (k, created) => ({
    id: `transfer_${pad(k, 10)}`,
    counterparty: k % 10 === 0 ? { type: 'BOOK_TRANSFER', deposit_account_id: cashId(1) } : { type: 'VENDOR', id: `vendor_${pad(k % COUNTS.vendors, 8)}`, payment_instrument_id: `pi_${pad(k % COUNTS.vendors, 8)}_0`, routing_number: '021000021', account_number: `9${pad(k % COUNTS.vendors, 8)}0` },
    description: `Invoice ${1000 + k}`,
    payment_type: k % 10 === 0 ? 'BOOK_TRANSFER' : ['ACH', 'DOMESTIC_WIRE', 'CHEQUE', 'INTERNATIONAL_WIRE'][k % 4],
    amount: money(10000 + ((k * 977) % 500000)),
    process_date: day(created + DAY),
    originating_account: { type: 'BREX_CASH', id: cashId(0) },
    status: k % 29 === 0 ? 'FAILED' : k % 7 === 0 ? 'SCHEDULED' : 'PROCESSED',
    cancellation_reason: k % 29 === 0 ? 'INSUFFICIENT_FUNDS' : null,
    estimated_delivery_date: day(created + 3 * DAY),
    creator_user_id: userId(k % 25),
    created_at: iso(created),
    display_name: `Supplier ${k % COUNTS.vendors} Inc.`,
    external_memo: k % 2 ? `INV ${1000 + k}` : null,
    is_ppro_enabled: false,
  });

  const build = () => {
    data = {
      users: Array.from({ length: COUNTS.users }, (_, k) => user(k, k % 57 === 56 ? 'ARCHIVED' : k % 23 === 0 ? 'DISABLED' : k % 29 === 0 ? 'INVITED' : 'ACTIVE')),
      departments: DEPARTMENTS.map((name, k) => ({ id: deptId(k), name, description: k % 2 ? `The ${name} team` : null })),
      locations: LOCATIONS.map((name, k) => ({ id: locId(k), name, description: k < 6 ? `${name} office` : null })),
      costCenters: Array.from({ length: COUNTS.costCenters }, (_, k) => ({ id: ccId(k), name: `CC-${pad(100 + k, 4)}` })),
      cards: Array.from({ length: COUNTS.cards }, (_, k) => card(k, T0 - 200 * DAY + k * DAY)),
      cardAccounts: [{ id: 'cardacc_000001', status: 'ACTIVE', current_balance: money(-1234567), available_balance: money(48765433), account_limit: money(50000000), current_statement_period: { start_date: '2026-12-01', end_date: '2027-01-01' } }],
      cashAccounts: [
        { id: cashId(0), name: 'Operating', status: 'ACTIVE', current_balance: money(987654321), available_balance: money(987000000), account_number: '000123450001', routing_number: '121145433', primary: true, account_type: 'CHECKING' },
        { id: cashId(1), name: 'Reserve', status: 'ACTIVE', current_balance: money(250000000), account_number: '000123450002', routing_number: '121145433', primary: false, account_type: 'VAULT' },
        { id: cashId(2), name: 'Treasury', status: 'ACTIVE', current_balance: money(1500000000), account_number: '000123450003', routing_number: '121145433', primary: false, account_type: 'TREASURY' },
      ],
      statements: Array.from({ length: COUNTS.statements }, (_, k) => statement(k)),
      cardTx: Array.from({ length: COUNTS.cardTx }, (_, k) => cardTx(k, T0 + (Math.floor(k / 4) - 10) * DAY)),
      // Operating: 2 a day for 625 days from 2025-01-01 (to 2026-09-17);
      // Reserve: one every 5 days from 2025-01-03 (to 2026-08-21); Treasury:
      // one a month from 2024-07-15 (to 2026-08-15), 6 before 2025.
      cashTx: {
        [cashId(0)]: Array.from({ length: 1250 }, (_, k) => cashTx(0, k, T0 + Math.floor(k / 2) * DAY)),
        [cashId(1)]: Array.from({ length: 120 }, (_, k) => cashTx(1, k, T0 + (2 + 5 * k) * DAY)),
        [cashId(2)]: Array.from({ length: 26 }, (_, k) => cashTx(2, k, Date.UTC(2024, 6 + k, 15))),
      },
      // One changed every 20 hours from 2025-01-01 (the last 2026-06-17 12:00).
      expenses: Array.from({ length: COUNTS.expenses }, (_, k) => expense(k, T0 + k * 20 * HOUR, ['SETTLED', 'APPROVED', 'SUBMITTED', 'DRAFT', 'SETTLED', 'VOID', 'SETTLED'][k % 7])),
      budgets: Array.from({ length: COUNTS.budgets }, (_, k) => budget(k)),
      spendLimits: Array.from({ length: COUNTS.spendLimits }, (_, k) => spendLimit(k)),
      vendors: Array.from({ length: COUNTS.vendors }, (_, k) => vendor(k)),
      transfers: Array.from({ length: COUNTS.transfers }, (_, k) => transfer(k, T0 + k * 2 * DAY)),
    };
  };

  function statement(k) {
    const start = Date.UTC(2024, 11 + k, 1);
    const end = Date.UTC(2024, 12 + k, 1);
    return { id: `statement_${pad(k, 6)}`, start_balance: money(-(100000 * k)), end_balance: money(-(100000 * (k + 1))), period: { start_date: day(start), end_date: day(end) } };
  }

  build();

  // A page of a list: { items, next_cursor }.
  const page = (req, rows, max = 1000) => {
    const limit = req.query.has('limit') ? Number(req.query.get('limit')) : 100;
    if (!Number.isInteger(limit) || limit < 1 || limit > max) return bad(`limit must be between 1 and ${max}`);
    const offset = req.query.get('cursor') ? offsetOf(req.query.get('cursor')) : 0;
    if (!Number.isInteger(offset)) return bad('Invalid cursor');
    const items = rows.slice(offset, offset + limit);
    return { json: { items, next_cursor: offset + limit < rows.length ? cursorOf(offset + limit) : null } };
  };

  const since = (req, name, rows, field) => {
    const v = req.query.get(name);
    if (!v) return rows;
    const t = Date.parse(v);
    if (Number.isNaN(t)) return null;
    return rows.filter((r) => Date.parse(r[field]) >= t);
  };

  const handler = (req) => {
    if (req.headers.authorization !== `Bearer ${TOKEN}`) return { status: 401, json: { message: 'Unauthorized' } };
    calls += 1;
    if (calls === 7) return { status: 429, headers: { 'retry-after': '1' }, json: { message: 'Too many requests' } };
    if (req.method !== 'GET') return { status: 405, json: { message: 'Method not allowed' } };
    const p = req.path;
    if (p === '/v2/users/me') return { json: data.users[0] };
    if (p === '/v2/users') {
      const statuses = req.query.getAll('status[]');
      return page(req, data.users.filter((u) => (statuses.length ? statuses.includes(u.status) : u.status !== 'ARCHIVED')));
    }
    if (p === '/v2/departments') return page(req, data.departments);
    if (p === '/v2/locations') return page(req, data.locations);
    if (p === '/v2/cost_centers') return page(req, data.costCenters);
    if (p === '/v2/cards') return page(req, req.query.get('user_id') ? data.cards.filter((c) => c.owner.user_id === req.query.get('user_id')) : data.cards);
    if (p === '/v2/accounts/card') return { json: data.cardAccounts };
    if (p === '/v2/accounts/cash') return page(req, data.cashAccounts);
    if (p === '/v2/accounts/card/primary/statements') return page(req, data.statements);
    if (p === '/v2/transactions/card/primary') {
      const rows = since(req, 'posted_at_start', data.cardTx, 'posted_at_date');
      if (!rows) return bad('Invalid posted_at_start');
      // expense_id only when asked for with expand[]=expense_id.
      const expand = req.query.getAll('expand[]').includes('expense_id');
      return page(req, expand ? rows : rows.map(({ expense_id, ...t }) => t));
    }
    const cash = /^\/v2\/transactions\/cash\/([^/]+)$/.exec(p);
    if (cash) {
      const all = data.cashTx[decodeURIComponent(cash[1])];
      if (!all) return { status: 404, json: { message: 'Cash account not found' } };
      const rows = since(req, 'posted_at_start', all, 'posted_at_date');
      if (!rows) return bad('Invalid posted_at_start');
      return page(req, rows);
    }
    if (p === '/v1/expenses') {
      const rows = since(req, 'updated_at_start', data.expenses, 'updated_at');
      if (!rows) return bad('Invalid updated_at_start');
      const withMerchant = req.query.getAll('expand[]').includes('merchant');
      return page(req, withMerchant ? rows : rows.map(({ merchant, ...e }) => e), 100);
    }
    if (p === '/v2/budgets') return page(req, data.budgets);
    if (p === '/v2/spend_limits') return page(req, data.spendLimits);
    if (p === '/v1/vendors') return page(req, data.vendors);
    if (p === '/v1/transfers') return page(req, data.transfers);
    return { status: 404, json: { message: 'Not found' } };
  };

  return {
    token: TOKEN,
    origin: ORIGIN,
    handler,
    data: () => data,
    // A new user (and one disabled), card, statement, vendor and transfer;
    // five card transactions and four business account transactions posted
    // today; three new expenses and two changed.
    advance: () => {
      const now = Date.now();
      data.users.push(user(COUNTS.users, 'INVITED'));
      data.users[1] = { ...data.users[1], status: 'DISABLED' };
      data.cards.push(card(COUNTS.cards, now - HOUR));
      data.statements.push(statement(COUNTS.statements));
      data.vendors.push(vendor(COUNTS.vendors));
      data.transfers.push(transfer(COUNTS.transfers, now - HOUR));
      for (let k = 0; k < 5; k += 1) data.cardTx.push(cardTx(COUNTS.cardTx + k, now));
      for (let k = 0; k < 3; k += 1) data.cashTx[cashId(0)].push(cashTx(0, 1250 + k, now));
      data.cashTx[cashId(1)].push(cashTx(1, 120, now));
      for (let k = 0; k < 3; k += 1) data.expenses.push(expense(COUNTS.expenses + k, now - (3 - k) * HOUR, 'SUBMITTED'));
      for (const k of [5, 6]) data.expenses[k] = { ...data.expenses[k], status: 'SETTLED', payment_status: 'CLEARED', updated_at: iso(now - 30 * 60000) };
    },
  };
};

module.exports = { createBrexApi, ORIGIN };
