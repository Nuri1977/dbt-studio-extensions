'use strict';
// End to end against recorded Brex responses (tests/recorded/brexApi.js,
// sample data written by hand in the shape of Brex's API reference, not
// captured from a real account): check, discover, a first sync of every
// stream into a DuckDB warehouse (with one rate limit answer on the way),
// then new and changed data and an incremental sync. Needs
// INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createBrexApi } = require('./recorded/brexApi');
const connector = require('../main');

const api = createBrexApi();
// A token pasted with spaces around it.
const config = { user_token: ` ${api.token} `, start_date: '2025-01-01', lookback_days: 3 };

runRecordedApiSuite({
  name: 'Brex',
  type: 'source-brex',
  connector,
  api: { origins: { [api.origin]: api.handler }, advance: api.advance },
  config,
  badConfig: { ...config, user_token: 'wrong' },
  badMessage: /Brex refused the user token \(Unauthorized\)/,
  streams: ['users', 'departments', 'locations', 'cost_centers', 'cards', 'card_accounts', 'cash_accounts', 'card_statements', 'card_transactions', 'cash_transactions', 'expenses', 'budgets', 'spend_limits', 'vendors', 'transfers'],
  // Every user but the 5 archived ones (Brex leaves them out); every card,
  // account, statement, budget, spend limit, vendor and transfer; card and
  // business account transactions posted since the start date (40 card
  // transactions and 6 Treasury ones are older); every expense (all changed
  // since the start date).
  first: { users: 335, departments: 12, locations: 8, cost_centers: 15, cards: 420, card_accounts: 1, cash_accounts: 3, card_statements: 24, card_transactions: 2600, cash_transactions: 1390, expenses: 640, budgets: 30, spend_limits: 140, vendors: 230, transfers: 310 },
  // Full refresh streams again in full (a new user, card, statement, vendor
  // and transfer); transactions: the last 3 days before the saved cursor read
  // again (16 card, 8 Operating) and the new ones (5 card, 4 business);
  // expenses: 4 within 3 days of the saved cursor, 3 new and 2 changed.
  second: { users: 336, departments: 12, locations: 8, cost_centers: 15, cards: 421, card_accounts: 1, cash_accounts: 3, card_statements: 25, card_transactions: 21, cash_transactions: 12, expenses: 9, budgets: 30, spend_limits: 140, vendors: 231, transfers: 311 },
  after: async ({ n, warehouse, requests }) => {
    assert.ok(requests.every((r) => r.headers.authorization === `Bearer ${api.token}` || r.headers.authorization === 'Bearer wrong'), 'the token, trimmed, on every request');

    const [u] = await warehouse("SELECT first_name, email, status, manager_id, role_name, metadata->>'employee_number' AS emp FROM raw.users WHERE id = 'cuuser_0000000010'");
    assert.deepEqual(u, { first_name: 'First10', email: 'user10@example.com', status: 'ACTIVE', manager_id: 'cuuser_0000000001', role_name: 'Employee', emp: 'E00010' });
    assert.equal(await n("SELECT count(*) AS n FROM raw.users WHERE status = 'ARCHIVED'"), 0);
    assert.equal((await warehouse("SELECT status FROM raw.users WHERE id = 'cuuser_0000000001'"))[0].status, 'DISABLED', 'a changed user is replaced');

    const [c] = await warehouse("SELECT owner_user_id, limit_type, card_type, spend_limit_amount::INTEGER AS lim, spend_limit_currency AS cur, spend_duration, expiration_month::INTEGER AS m, expiration_year::INTEGER AS y, typeof(created_at) AS ty FROM raw.cards WHERE id = 'card_0000000014'");
    assert.deepEqual(c, { owner_user_id: 'cuuser_0000000014', limit_type: 'CARD', card_type: 'VIRTUAL', lim: 51400, cur: 'USD', spend_duration: 'YEARLY', m: 3, y: 2029, ty: 'TIMESTAMP WITH TIME ZONE' });
    assert.equal(await n("SELECT count(*) AS n FROM raw.cards WHERE limit_type = 'USER' AND spend_limit_amount IS NULL"), 360);

    const [ca] = await warehouse('SELECT current_balance_amount::BIGINT AS bal, account_limit_amount::BIGINT AS lim, current_statement_start_date::VARCHAR AS s FROM raw.card_accounts');
    assert.deepEqual(ca, { bal: -1234567n, lim: 50000000n, s: '2026-12-01' });
    const cash = await warehouse('SELECT name, account_type, "primary", account_number_last_four AS last4 FROM raw.cash_accounts ORDER BY name');
    assert.deepEqual(cash.map((r) => [r.name, r.account_type, r.primary, r.last4]), [['Operating', 'CHECKING', true, '0001'], ['Reserve', 'VAULT', false, '0002'], ['Treasury', 'TREASURY', false, '0003']]);
    const cols = (await warehouse("SELECT column_name FROM information_schema.columns WHERE table_schema = 'raw' AND table_name IN ('cash_accounts', 'vendors')")).map((r) => r.column_name);
    assert.ok(!cols.includes('account_number') && !cols.includes('routing_number'), 'no bank numbers are kept');

    const [st] = await warehouse("SELECT period_start_date::VARCHAR AS s, period_end_date::VARCHAR AS e, end_balance_amount::INTEGER AS bal, currency FROM raw.card_statements WHERE id = 'statement_000002'");
    assert.deepEqual(st, { s: '2025-02-01', e: '2025-03-01', bal: -300000, currency: 'USD' });

    assert.equal(await n('SELECT count(*) AS n FROM raw.card_transactions'), 2605);
    const [t] = await warehouse("SELECT card_id, type, amount::INTEGER AS amount, currency, usd_equivalent_amount::INTEGER AS usd, posted_at_date::VARCHAR AS posted, merchant_raw_descriptor AS m, merchant_country AS country, expense_id, typeof(posted_at_date) AS ty FROM raw.card_transactions WHERE id = 'ctx_000000000045'");
    assert.deepEqual(t, { card_id: 'card_0000000045', type: 'PURCHASE', amount: 33395, currency: 'GBP', usd: 1315, posted: '2025-01-02', m: 'MARRIOTT LONDON', country: 'GBR', expense_id: 'expense_0000000045', ty: 'DATE' });
    const [r] = await warehouse("SELECT card_id, merchant_mcc, amount::INTEGER AS amount FROM raw.card_transactions WHERE type = 'REWARDS_CREDIT' ORDER BY id LIMIT 1");
    assert.deepEqual(r, { card_id: null, merchant_mcc: null, amount: -4207 });
    assert.equal(await n('SELECT count(*) AS n FROM raw.cash_transactions'), 1394);
    assert.equal(await n("SELECT count(*) AS n FROM raw.cash_transactions WHERE cash_account_id = 'dpacc_000000000002'"), 20);
    const [x] = await warehouse("SELECT cash_account_id, type, amount::INTEGER AS amount, transfer_id FROM raw.cash_transactions WHERE id = 'cashtx_0_00000007'");
    assert.deepEqual(x, { cash_account_id: 'dpacc_000000000000', type: 'PAYMENT', amount: -16839, transfer_id: 'transfer_0000000007' });

    assert.equal(await n('SELECT count(*) AS n FROM raw.expenses'), 643);
    const [e] = await warehouse("SELECT expense_type, status, payment_status, category, merchant_raw_descriptor AS m, original_amount::INTEGER AS o, original_currency AS oc, billing_amount::INTEGER AS b, receipt_ids->>0 AS receipt, custom_fields->0->>'key' AS cf, typeof(updated_at) AS ty FROM raw.expenses WHERE id = 'expense_0000000003'");
    assert.deepEqual(e, { expense_type: 'CARD', status: 'DRAFT', payment_status: 'NOT_STARTED', category: 'LODGING', m: 'MARRIOTT LONDON', o: 2693, oc: 'GBP', b: 3420, receipt: 'receipt_0000000003', cf: null, ty: 'TIMESTAMP WITH TIME ZONE' });
    assert.equal((await warehouse("SELECT status FROM raw.expenses WHERE id = 'expense_0000000005'"))[0].status, 'SETTLED', 'a changed expense is read again');

    const [b] = await warehouse("SELECT name, amount::INTEGER AS amount, spend_budget_status, owner_user_ids->>0 AS owner, start_date::VARCHAR AS s FROM raw.budgets WHERE budget_id = 'budget_000003'");
    assert.deepEqual(b, { name: 'Finance budget 3', amount: 4000000, spend_budget_status: 'ACTIVE', owner: 'cuuser_0000000003', s: '2025-01-22' });
    const [l] = await warehouse("SELECT authorization_type, base_limit_amount::INTEGER AS base, limit_with_increases_amount::INTEGER AS inc, json_array_length(member_user_ids)::INTEGER AS members, current_period_amount_spent::INTEGER AS spent FROM raw.spend_limits WHERE id = 'spend_limit_000004'");
    assert.deepEqual(l, { authorization_type: 'HARD', base: 504000, inc: 554000, members: 2, spent: 4000 });
    const [v] = await warehouse("SELECT company_name, payment_types::VARCHAR AS types, payment_instrument_ids->>1 AS pi FROM raw.vendors WHERE id = 'vendor_00000005'");
    assert.deepEqual(v, { company_name: 'Supplier 5 Inc.', types: '["DOMESTIC_WIRE","CHEQUE"]', pi: 'pi_00000005_1' });
    const [tr] = await warehouse("SELECT payment_type, status, amount::INTEGER AS amount, counterparty_type, counterparty_id, originating_account_id, process_date::VARCHAR AS d FROM raw.transfers WHERE id = 'transfer_0000000003'");
    assert.deepEqual(tr, { payment_type: 'INTERNATIONAL_WIRE', status: 'PROCESSED', amount: 12931, counterparty_type: 'VENDOR', counterparty_id: 'vendor_00000003', originating_account_id: 'dpacc_000000000000', d: '2025-01-08' });

    const users = requests.filter((r) => r.path === '/v2/users');
    assert.deepEqual(users.slice(0, 4).map((r) => [r.query.get('limit'), r.query.get('cursor') === null]), [['100', true], ['100', false], ['100', false], ['100', false]], 'users paged with the cursor');
    const tx = requests.filter((r) => r.path === '/v2/transactions/card/primary');
    assert.equal(tx[0].query.get('posted_at_start'), '2025-01-01T00:00:00.000Z', 'card transactions from the start date');
    assert.ok(tx.every((r) => r.query.get('limit') === '1000' && r.query.getAll('expand[]').includes('expense_id')));
    assert.equal(tx.filter((r) => r.query.get('cursor')).length >= 2, true, 'card transactions were paged');
    assert.equal(tx[tx.length - 1].query.get('posted_at_start'), '2026-10-09T00:00:00.000Z', 'the incremental sync reads 3 days again');
    const cashTx = requests.filter((r) => r.path.startsWith('/v2/transactions/cash/'));
    assert.deepEqual([...new Set(cashTx.map((r) => r.path))], ['/v2/transactions/cash/dpacc_000000000000', '/v2/transactions/cash/dpacc_000000000001', '/v2/transactions/cash/dpacc_000000000002'], 'each business account');
    assert.ok(cashTx.slice(-3).every((r) => r.query.get('posted_at_start') === '2026-09-14T00:00:00.000Z'));
    const expenses = requests.filter((r) => r.path === '/v1/expenses');
    assert.ok(expenses.every((r) => r.query.get('limit') === '100' && r.query.getAll('expand[]').includes('merchant') && r.query.get('load_custom_fields') === 'true'));
    assert.ok(expenses.length >= 8, 'expenses were paged, 100 at a time');
    assert.equal(expenses[0].query.get('updated_at_start'), '2025-01-01T00:00:00.000Z');
    assert.equal(expenses[expenses.length - 1].query.get('updated_at_start'), '2026-06-14T12:00:00.000Z');
  },
});
