'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { fakeApi } = require('../../core/tests/support/studio');
const { startApi, redirect } = require('../../core/tests/support/apiServer');
const core = require('../../core/main');
const { validateDefinition, loadConfigSource } = require('../../core/lib/declarative');
const expr = require('../../core/lib/expr');
const connector = require('../main');
const definition = require('../connector.json');
const { createBrexApi, ORIGIN } = require('./recorded/brexApi');

const source = () => loadConfigSource(path.join(__dirname, '..', 'connector.json'));
const config = { user_token: 't', start_date: '2025-01-01', lookback_days: 3 };
const STREAMS = ['users', 'departments', 'locations', 'cost_centers', 'cards', 'card_accounts', 'cash_accounts', 'card_statements', 'card_transactions', 'cash_transactions', 'expenses', 'budgets', 'spend_limits', 'vendors', 'transfers'];

// The connector's vars for a config, worked out in order as the engine does.
const varsOf = (cfg) => {
  const scope = { config: cfg, vars: {}, now: '2026-12-23T10:00:00.000Z' };
  for (const [name, template] of Object.entries(definition.vars)) scope.vars[name] = expr.render(template, scope);
  return scope.vars;
};

const withApi = async (fn) => {
  const api = createBrexApi();
  const server = await startApi(api.handler);
  redirect({ [ORIGIN]: server });
  try {
    await fn(api, server);
  } finally {
    await server.close();
    delete process.env.INLET_HTTP_REDIRECT;
  }
};

test('the connector config has no problems', () => {
  assert.deepEqual(validateDefinition(definition), []);
});

test('sign-in: the user token as a Bearer token, trimmed, a secret; api.brex.com', () => {
  assert.equal(definition.requester.base, 'https://api.brex.com');
  assert.deepEqual(definition.requester.auth, { type: 'bearer', token: '{{ vars.token }}' });
  assert.equal(varsOf({ user_token: '  abc \n' }).token, 'abc');
  assert.equal(varsOf({ user_token: 'Bearer abc' }).token, 'abc', 'a pasted "Bearer " is dropped');
  assert.equal(definition.spec.properties.user_token.secret, true);
  assert.deepEqual(definition.spec.required, ['user_token']);
  for (const scope of ['users.readonly', 'transactions.card.readonly', 'transactions.cash.readonly', 'expenses.card.readonly', 'budgets.readonly', 'vendors.readonly', 'transfers.readonly']) {
    assert.ok(definition.spec.properties.user_token.description.includes(scope), scope);
  }
});

test('error text: Brex\'s message, else the usual places', () => {
  assert.equal(definition.requester.error, undefined, 'the core\'s usual places, response.message among them');
  const rule = definition.check.errors.find((e) => e.status === 401);
  assert.match(expr.render(rule.message, { error: 'Unauthorized' }), /^Brex refused the user token \(Unauthorized\)\. A token stops working when it is revoked, after 90 days without an API call/);
  assert.match(expr.render(definition.check.errors.find((e) => e.status === 403).message, {}), /\(forbidden\)\. Give the token the users\.readonly scope/);
});

test('vars: days to read again, 3 by default', () => {
  assert.equal(varsOf({ user_token: 't' }).lookback, '3d');
  assert.equal(varsOf({ user_token: 't', lookback_days: 0 }).lookback, '0d');
  assert.equal(varsOf({ user_token: 't', lookback_days: 7 }).lookback, '7d');
});

test('streams: transactions and expenses incremental, from the start date or all history', async () => {
  const streams = await source().streams(config);
  assert.deepEqual(streams.map((s) => s.name), STREAMS);
  const inc = streams.filter((s) => s.def.incremental);
  assert.deepEqual(inc.map((s) => [s.name, s.def.incremental.cursor]), [['card_transactions', 'posted_at_date'], ['cash_transactions', 'posted_at_date'], ['expenses', 'updated_at']]);
  for (const s of inc) {
    assert.equal(expr.render(s.def.incremental.start, { config }), '2025-01-01');
    assert.equal(expr.render(s.def.incremental.start, { config: { start_date: '' } }), null);
    assert.equal(expr.render(s.def.incremental.lookback, { vars: varsOf(config) }), '3d');
    assert.equal(s.def.dedupe, true, 'overlapping reads keep one row per ID');
  }
  const by = Object.fromEntries(streams.map((s) => [s.name, s.def]));
  assert.equal(expr.render(by.card_transactions.request.query.posted_at_start, { start: '2025-01-01' }), '2025-01-01T00:00:00.000Z');
  assert.equal(expr.render(by.card_transactions.request.query.posted_at_start, { start: null }), null, 'no start date: all history');
  assert.equal(by.card_transactions.request.query['expand[]'], 'expense_id');
  assert.equal(expr.render(by.expenses.request.query.updated_at_start, { start: '2026-06-14T12:00:00.000Z' }), '2026-06-14T12:00:00.000Z');
  assert.deepEqual(by.expenses.request.query['expand[]'], ['merchant']);
  assert.deepEqual(by.cash_transactions.slices, { type: 'parent', stream: 'cash_accounts' });
  assert.equal(expr.render(by.cash_transactions.request.path, { slice: { parent: { id: 'dpacc_1' } } }), '/v2/transactions/cash/dpacc_1');
  assert.equal(by.budgets.primaryKey, 'budget_id');
});

test('paging: next_cursor back as cursor; 100 a page, 1,000 for transactions; card accounts as a plain list', async () => {
  const by = Object.fromEntries((await source().streams(config)).map((s) => [s.name, s.def]));
  for (const name of STREAMS) {
    assert.deepEqual(by[name].paginate, { type: 'token', token: '{{ response.next_cursor }}' }, name);
    assert.equal(by[name].request.query.cursor, '{{ page.token }}', name);
    assert.equal(by[name].request.query.limit, ['card_transactions', 'cash_transactions'].includes(name) ? 1000 : 100, name);
  }
  assert.equal(by.users.records, 'items');
  const records = by.card_accounts.records;
  assert.deepEqual(expr.render(records, { response: [{ id: 'a' }] }), [{ id: 'a' }]);
  assert.deepEqual(expr.render(records, { response: { items: [{ id: 'b' }], next_cursor: null } }), [{ id: 'b' }]);
});

test('rows: money in cents with its currency, nested IDs, no bank numbers', async () => {
  const by = Object.fromEntries((await source().streams(config)).map((s) => [s.name, s]));
  const t = by.card_transactions.toRow({ id: 'ctx1', card_id: 'c1', amount: { amount: -700, currency: 'EUR' }, usd_equivalent_amount: { amount: -760, currency: 'USD' }, posted_at_date: '2025-03-04', initiated_at_date: '2025-03-02', type: 'REFUND', merchant: { raw_descriptor: 'SHOP', mcc: '5999', country: 'DEU' } }, {});
  assert.deepEqual([t.amount, t.currency, t.usd_equivalent_amount, t.posted_at_date, t.merchant_mcc, t.merchant_country], [-700, 'EUR', -760, '2025-03-04', '5999', 'DEU']);
  const r = by.card_transactions.toRow({ id: 'ctx2', card_id: null, amount: { amount: -100 }, type: 'REWARDS_CREDIT', posted_at_date: '2025-03-04' }, {});
  assert.deepEqual([r.card_id, r.merchant_raw_descriptor, r.currency], [null, null, null]);
  const ct = by.cash_transactions.toRow({ id: 'x1', amount: { amount: 5, currency: 'USD' }, posted_at_date: '2025-01-01', transfer_id: 'tr1' }, { slice: { parent: { id: 'dpacc_9' } } });
  assert.deepEqual([ct.cash_account_id, ct.transfer_id], ['dpacc_9', 'tr1']);
  const acct = by.cash_accounts.toRow({ id: 'a', name: 'Ops', current_balance: { amount: 10, currency: 'USD' }, account_number: '000123459876', routing_number: '121145433', primary: true }, {});
  assert.deepEqual([acct.account_number_last_four, acct.current_balance_amount, acct.primary], ['9876', 10, true]);
  assert.ok(!('account_number' in acct) && !('routing_number' in acct));
  const v = by.vendors.toRow({ id: 'v', payment_accounts: [{ details: { type: 'ACH', payment_instrument_id: 'pi1', account_number: '1', routing_number: '2' } }] }, {});
  assert.deepEqual([v.payment_types, v.payment_instrument_ids], [['ACH'], ['pi1']]);
  assert.deepEqual(by.vendors.toRow({ id: 'w' }, {}).payment_types, []);
  const card = by.cards.toRow({ id: 'c', owner: { type: 'USER', user_id: 'u1' }, limit_type: 'CARD', spend_controls: { spend_limit: { amount: 9900, currency: 'USD' }, spend_duration: 'MONTHLY' }, expiration_date: { month: 4, year: 2028 }, created_at: '2025-01-01T00:00:00Z' }, {});
  assert.deepEqual([card.owner_user_id, card.spend_limit_amount, card.spend_duration, card.expiration_month, card.expiration_year, card.created_at], ['u1', 9900, 'MONTHLY', 4, 2028, '2025-01-01T00:00:00.000Z']);
  const e = by.expenses.toRow({ id: 'e', updated_at: '2025-01-01T00:00:00Z', original_amount: { amount: 1200, currency: 'GBP' }, billing_amount: { amount: 1524, currency: 'USD' }, receipts: [{ id: 'r1' }, { id: 'r2' }], merchant: { raw_descriptor: 'X' } }, {});
  assert.deepEqual([e.original_amount, e.original_currency, e.billing_amount, e.receipt_ids, e.merchant_raw_descriptor], [1200, 'GBP', 1524, ['r1', 'r2'], 'X']);
  assert.deepEqual(by.expenses.toRow({ id: 'f', updated_at: '2025-01-01T00:00:00Z' }, {}).receipt_ids, []);
  const s = by.card_statements.toRow({ id: 's', start_balance: { amount: -1, currency: 'USD' }, end_balance: { amount: -2, currency: 'USD' }, period: { start_date: '2025-01-01', end_date: '2025-02-01' } }, {});
  assert.deepEqual([s.period_start_date, s.period_end_date, s.end_balance_amount, s.currency], ['2025-01-01', '2025-02-01', -2, 'USD']);
  const l = by.spend_limits.toRow({ id: 'l', authorization_settings: { authorization_type: 'HARD', base_limit: { amount: 100, currency: 'USD' }, limit_with_increases: { amount: 150, currency: 'USD' } } }, {});
  assert.deepEqual([l.authorization_type, l.base_limit_amount, l.limit_with_increases_amount, l.limit_currency], ['HARD', 100, 150, 'USD']);
  const tr = by.transfers.toRow({ id: 't', amount: { amount: 700, currency: 'USD' }, counterparty: { type: 'VENDOR', id: 'v1', payment_instrument_id: 'pi1', account_number: '123' }, originating_account: { type: 'BREX_CASH', id: 'dpacc_1' } }, {});
  assert.deepEqual([tr.counterparty_type, tr.counterparty_id, tr.counterparty_payment_instrument_id, tr.originating_account_id], ['VENDOR', 'v1', 'pi1', 'dpacc_1']);
});

test('Test source: signed in, refused token and no token', async () => {
  await withApi(async (api, server) => {
    const ok = await source().check({ user_token: api.token });
    assert.equal(ok.connectionStatus.status, 'SUCCEEDED', ok.connectionStatus.message);
    assert.equal(ok.connectionStatus.message, 'Signed in to Brex as user0@example.com.');
    assert.equal(server.requests[0].path, '/v2/users/me');
    assert.equal(server.requests[0].headers.authorization, `Bearer ${api.token}`);
    const refused = await source().check({ user_token: 'nope' });
    assert.equal(refused.connectionStatus.status, 'FAILED');
    assert.match(refused.connectionStatus.message, /^Brex refused the user token \(Unauthorized\)\./);
    const none = await source().check({ user_token: '  ' });
    assert.equal(none.connectionStatus.status, 'FAILED');
    assert.match(none.connectionStatus.message, /Paste a Brex user token/);
  });
});

test('the recorded API answers like Brex: the token, limits, cursors, filters, expand', () => {
  const api = createBrexApi();
  const req = (p, q = {}, auth = `Bearer ${api.token}`) => ({ method: 'GET', path: p, query: new URLSearchParams(q), headers: { authorization: auth } });
  assert.equal(api.handler(req('/v2/users', {}, 'Bearer x')).status, 401);
  const first = api.handler(req('/v2/users'));
  assert.equal(first.json.items.length, 100, '100 by default');
  assert.ok(first.json.next_cursor);
  assert.equal(api.handler(req('/v2/users', { limit: '1001' })).status, 400, 'limit at most 1000');
  assert.equal(api.handler(req('/v1/expenses', { limit: '200' })).status, 400, 'expenses at most 100');
  assert.equal(api.handler(req('/v2/users', { limit: '1000' })).json.items.length, 335, 'archived users are left out');
  assert.equal(api.handler(req('/v2/users', { limit: '1000', 'status[]': 'ARCHIVED' })).json.items.length, 5);
  assert.ok(Array.isArray(api.handler(req('/v2/accounts/card')).json), 'card accounts: a plain list');
  assert.equal(api.handler(req('/v1/expenses')).status, 429, 'the seventh request is rate limited');
  const tx = api.handler(req('/v2/transactions/card/primary', { limit: '1000', posted_at_start: '2026-10-09T00:00:00.000Z' })).json;
  assert.deepEqual([tx.items.length, tx.next_cursor], [16, null]);
  assert.ok(!('expense_id' in tx.items[0]), 'expense_id only with expand[]=expense_id');
  assert.equal(api.handler(req('/v2/transactions/cash/nope')).status, 404);
  assert.equal(api.handler(req('/v1/expenses', { 'expand[]': 'merchant' })).json.items[1].merchant.mcc, '3058');
});

test('the connector registers with the core and lists its streams', async () => {
  const coreApi = fakeApi();
  const inlet = core.activate(coreApi);
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', inlet);
  connector.activate(api);
  assert.ok(inlet.listConnectors().some((c) => c.type === 'source-brex'));
  const catalog = await coreApi.invoke('inlet:discover', 'source-brex', config);
  assert.deepEqual(catalog.streams.map((s) => s.name), STREAMS);
  assert.deepEqual(catalog.streams.filter((s) => s.sourceDefinedCursor).map((s) => s.name), ['card_transactions', 'cash_transactions', 'expenses']);
  api.dispose();
  coreApi.dispose();
});

test('without core 0.2.0 the connector says what to install', () => {
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', { apiVersion: 1, registerSource() {} });
  assert.throws(() => connector.activate(api), /0\.2\.0 or later/);
});
