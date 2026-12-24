'use strict';
// End to end against recorded Ramp responses (tests/recorded/rampApi.js,
// sample data written by hand in the shape of Ramp's developer docs, not
// captured from a real Ramp business): check, discover, a first sync of every
// stream into a DuckDB warehouse (with one rate limit answer on the way), then
// new and changed data and an incremental sync. Needs INLET_DUCKDB_NODE_API
// (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createRampApi } = require('./recorded/rampApi');
const connector = require('../main');

const api = createRampApi();
// Credentials pasted with spaces around them, scopes separated by commas.
const config = { environment: 'production', client_id: ` ${api.clientId}`, client_secret: `${api.clientSecret} `, scopes: api.granted.join(', '), start_date: '2025-01-01' };

runRecordedApiSuite({
  name: 'Ramp',
  type: 'source-ramp',
  connector,
  api: { origins: { [api.origin]: api.handler }, advance: api.advance },
  config,
  badConfig: { ...config, client_secret: 'wrong' },
  badMessage: /Ramp \(production\) refused the client ID and secret or the scopes \(Client authentication failed\)/,
  streams: ['business', 'users', 'departments', 'locations', 'cards', 'funds', 'spend_programs', 'transactions', 'reimbursements', 'bills', 'vendors', 'receipts', 'statements', 'transfers'],
  // Every record of the full refresh streams; card transactions and
  // reimbursements changed since the start date (100 transactions and 20
  // reimbursements last changed in 2024 are not read).
  first: { business: 1, users: 260, departments: 12, locations: 6, cards: 340, funds: 150, spend_programs: 9, transactions: 2300, reimbursements: 400, bills: 230, vendors: 180, receipts: 1300, statements: 24, transfers: 36 },
  // Full refresh streams again in full (a new user, card, bill, vendor,
  // transfer and five receipts); transactions: five new and three changed;
  // reimbursements: two new and one changed.
  second: { business: 1, users: 261, departments: 12, locations: 6, cards: 341, funds: 150, spend_programs: 9, transactions: 8, reimbursements: 3, bills: 231, vendors: 181, receipts: 1305, statements: 24, transfers: 37 },
  after: async ({ n, warehouse, requests }) => {
    const tokenRequests = requests.filter((r) => r.path === '/developer/v1/token');
    assert.ok(tokenRequests.length >= 1);
    const ok = tokenRequests.filter((r) => r.headers.authorization === `Basic ${Buffer.from(`${api.clientId}:${api.clientSecret}`).toString('base64')}`);
    assert.ok(ok.length >= 1, 'the trimmed client ID and secret as HTTP Basic');
    assert.ok(ok.every((r) => r.body.grant_type === 'client_credentials' && r.body.scope === api.granted.join(' ') && r.body.client_secret === undefined), 'the scopes space-separated, the secret only in the header');
    const reads = requests.filter((r) => r.path !== '/developer/v1/token');
    assert.ok(reads.every((r) => /^Bearer recorded-ramp-access-\d+$/.test(r.headers.authorization || '')), 'a bearer token on every read');

    const [b] = await warehouse('SELECT business_name_legal, active, enforce_sso, billing_address->>\'city\' AS city, created_time::VARCHAR AS created FROM raw.business');
    assert.deepEqual(b, { business_name_legal: 'Example Robotics, Inc.', active: true, enforce_sso: true, city: 'New York', created: '2021-03-15 14:00:00+00' });
    const [u] = await warehouse("SELECT role, status, manager_id, is_manager, custom_fields->0->>'value' AS cc FROM raw.users WHERE email = 'user25@example.com'");
    assert.deepEqual(u, { role: 'BUSINESS_USER', status: 'USER_ACTIVE', manager_id: 'a5e10005-5e2a-4c1f-9b7d-000000000005', is_manager: false, cc: 'CC-4' });
    assert.equal(await n("SELECT count(*) AS n FROM raw.users WHERE status = 'INVITE_PENDING'"), 7, 'six invited, and the new one');
    assert.equal(await n("SELECT count(*) AS n FROM raw.cards WHERE state = 'SUSPENDED'"), 19, 'fourteen suspended, and five more since');
    const [c] = await warehouse("SELECT last_four, cardholder_id, is_physical, fund_id, spending_restrictions->>'interval' AS iv FROM raw.cards WHERE display_name = 'Card 4'");
    assert.deepEqual(c, { last_four: '1676', cardholder_id: 'a5e10004-5e2a-4c1f-9b7d-000000000004', is_physical: true, fund_id: 'f0d00004-5e2a-4c1f-9b7d-000000000004', iv: 'MONTHLY' });
    const [f] = await warehouse("SELECT state, json_array_length(user_ids)::INTEGER AS users, card_ids->>0 AS card, balance->'total'->>'amount' AS total FROM raw.funds WHERE display_name = 'Fund 3'");
    assert.deepEqual(f, { state: 'ACTIVE', users: 2, card: 'ca4d0003-5e2a-4c1f-9b7d-000000000003', total: '3870' });

    assert.equal(await n('SELECT count(*) AS n FROM raw.transactions'), 2305);
    const [t] = await warehouse("SELECT amount, currency_code, state, user_id, department_name, location_name, merchant_name, sk_category_id::INTEGER AS sk, fund_id, original_transaction_amount->>'currency_code' AS cur, typeof(user_transaction_time) AS ty, receipts->>0 AS receipt FROM raw.transactions WHERE id = '7a000150-5e2a-4c1f-9b7d-000000000150'");
    assert.deepEqual(t, { amount: 79.5, currency_code: 'USD', state: 'CLEARED', user_id: 'a5e10150-5e2a-4c1f-9b7d-000000000150', department_name: 'People', location_name: 'New York', merchant_name: 'GitHub', sk: 22, fund_id: 'f0d00000-5e2a-4c1f-9b7d-000000000000', cur: 'EUR', ty: 'TIMESTAMP WITH TIME ZONE', receipt: '4ec00050-5e2a-4c1f-9b7d-000000000050' });
    assert.equal(await n("SELECT count(*) AS n FROM raw.transactions WHERE id IN ('7a000503-5e2a-4c1f-9b7d-000000000503', '7a000903-5e2a-4c1f-9b7d-000000000903', '7a001503-5e2a-4c1f-9b7d-000000001503') AND state = 'CLEARED'"), 3, 'the changed transactions replaced');
    assert.equal(await n('SELECT count(*) AS n FROM raw.transactions WHERE fund_id IS NULL'), 0, 'limit_id when there is no fund_id');
    assert.equal(await n('SELECT count(*) AS n FROM raw.reimbursements'), 402);
    const [r] = await warehouse("SELECT type, state, distance, merchant, transaction_date::VARCHAR AS d, line_items->0->'amount'->>'amount' AS minor FROM raw.reimbursements WHERE id = '4e1b0070-5e2a-4c1f-9b7d-000000000070'");
    assert.deepEqual(r, { type: 'MILEAGE', state: 'REIMBURSED', distance: 42.5, merchant: null, d: r.d, minor: String(1500 + ((70 * 2711) % 40000)) });
    const [bill] = await warehouse("SELECT status, approval_status, amount::INTEGER AS amount, currency_code, vendor_name, issued_at::DATE::VARCHAR IS NOT NULL AS issued, payment->>'payment_method' AS method FROM raw.bills WHERE invoice_number = 'INV-00025'");
    assert.deepEqual(bill, { status: 'PAID', approval_status: 'APPROVED', amount: 25000 + ((25 * 7907) % 900000), currency_code: 'EUR', vendor_name: 'Vendor 25 LLC', issued: true, method: 'ACH' });
    assert.equal(await n('SELECT count(*) AS n FROM raw.vendors WHERE updated_at IS NULL'), 19, 'vendors from before Ramp added updated_at, and the new one');
    const [tr] = await warehouse("SELECT amount::INTEGER AS amount, currency_code, status FROM raw.transfers WHERE payment_id = 'PMT-00011'");
    assert.deepEqual(tr, { amount: 527500, currency_code: 'USD', status: 'PROCESSING' });

    const txn = requests.filter((r) => r.path === '/developer/v1/transactions');
    assert.equal(txn[0].query.get('updated_after'), '2025-01-01T00:00:00.000Z', 'transactions changed since the start date');
    assert.equal(txn[0].query.get('page_size'), '100');
    assert.ok(txn.filter((r) => r.query.get('start')).length >= 22, 'transactions paged with the next address');
    assert.ok(txn.every((r) => r.query.get('updated_after')), 'the filter kept on every page');
    const second = txn.filter((r) => !r.query.get('start')).pop();
    assert.ok(Date.parse(second.query.get('updated_after')) > Date.now() - 30 * 86400000, 'the incremental sync asks from the saved cursor, not the start date');
    const users = requests.filter((r) => r.path === '/developer/v1/users');
    assert.deepEqual(users.slice(0, 3).map((r) => r.query.get('page_size')), ['100', '100', '100']);
    assert.ok(users[1].query.get('start'), 'the second page by its start cursor');
    const biz = requests.filter((r) => r.path === '/developer/v1/business');
    assert.ok(biz.every((r) => !r.query.has('page_size')), 'the business is one object, not a list');
  },
});
