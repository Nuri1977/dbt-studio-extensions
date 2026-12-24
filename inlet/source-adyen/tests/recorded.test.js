'use strict';
// End to end against recorded Adyen responses (tests/recorded/adyenApi.js,
// sample data written by hand in the shape of Adyen's API reference, not
// captured from a real account): check, discover, a first sync of every
// stream into a DuckDB warehouse (with one rate limit answer on the way),
// then new and changed data and an incremental sync. Needs
// INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createAdyenApi, MANAGEMENT, TRANSFERS } = require('./recorded/adyenApi');
const connector = require('../main');

const api = createAdyenApi();
// The test environment, a company-level credential (key pasted with spaces
// around it), users and API credentials on, and a balance platform with its
// own API key.
const config = {
  environment: 'test',
  api_key: ` ${api.apiKey} `,
  credential_level: 'company',
  include_users: true,
  balance_platform: api.balancePlatform,
  balance_platform_api_key: api.bpKey,
  start_date: '2025-06-01',
  lookback_days: 3,
};

runRecordedApiSuite({
  name: 'Adyen',
  type: 'source-adyen',
  connector,
  api: { origins: { [MANAGEMENT]: api.management, [TRANSFERS]: api.transfers }, advance: api.advance },
  config,
  badConfig: { ...config, api_key: 'wrong' },
  badMessage: /Adyen \(test\) refused the API key \(Not allowed \(error code 00_401\)\)\. Check that it is the key of an API credential in the test Customer Area/,
  streams: ['companies', 'merchant_accounts', 'stores', 'terminals', 'terminal_actions', 'company_webhooks', 'merchant_webhooks', 'payment_methods', 'company_users', 'merchant_users', 'company_api_credentials', 'merchant_api_credentials', 'transactions', 'transfers'],
  // Every list in full: 2 companies, 120 merchant accounts (3 webhooks of 4
  // answer 204 for most of them), 667 payment methods (130 of the first
  // merchant account, on two pages), 154 company users (two pages) and 24
  // merchant users; every transaction (one every 2 hours) and transfer (one
  // every 3 hours) of the last 100 days, in 30-day windows, each once.
  first: { companies: 2, merchant_accounts: 120, stores: 340, terminals: 260, terminal_actions: 150, company_webhooks: 4, merchant_webhooks: 90, payment_methods: 667, company_users: 154, merchant_users: 24, company_api_credentials: 8, merchant_api_credentials: 6, transactions: 1200, transfers: 800 },
  // Full refresh streams again in full (a new merchant account with its
  // parts, a new store, terminal and company user); transactions and
  // transfers: those of the 3 days before the saved cursor, read again, and
  // the new ones.
  second: { companies: 2, merchant_accounts: 121, stores: 341, terminals: 261, terminal_actions: 150, company_webhooks: 4, merchant_webhooks: 92, payment_methods: 670, company_users: 155, merchant_users: 26, company_api_credentials: 8, merchant_api_credentials: 7, transactions: 43, transfers: 29 },
  after: async ({ n, warehouse, requests }) => {
    const mgmt = requests.filter((r) => r.path.startsWith('/v3/'));
    const bp = requests.filter((r) => r.path.startsWith('/btl/v4/'));
    assert.ok(mgmt.every((r) => r.headers['x-api-key'] === api.apiKey || r.headers['x-api-key'] === 'wrong'), 'the Management API key on every Management request, trimmed');
    assert.ok(bp.length > 0 && bp.every((r) => r.headers['x-api-key'] === api.bpKey), 'the balance platform key on every Transfers API request');

    const [m] = await warehouse("SELECT company_id, name, status, capture_delay, primary_settlement_currency, data_centers->0->>'name' AS dc FROM raw.merchant_accounts WHERE id = 'SampleMerchant004'");
    assert.deepEqual(m, { company_id: 'SampleCompanyUS', name: 'Sample Shop 4', status: 'Active', capture_delay: 'immediate', primary_settlement_currency: 'USD', dc: 'US' });
    assert.equal(await n("SELECT count(*) AS n FROM raw.merchant_accounts WHERE company_id = 'SampleCompanyUS'"), 24);
    const [s] = await warehouse("SELECT merchant_id, status, city, country, state_or_province, address_line2 FROM raw.stores WHERE reference = 'store-0004'");
    assert.deepEqual(s, { merchant_id: 'SampleMerchant004', status: 'active', city: 'New York', country: 'US', state_or_province: 'NY', address_line2: 'Unit 4' });
    assert.equal((await warehouse("SELECT status FROM raw.stores WHERE reference = 'store-0005'"))[0].status, 'closed', 'a changed store, read again');
    const [t] = await warehouse("SELECT model, assignment_status, merchant_id, store_id, connectivity->'cellular'->>'status' AS sim, typeof(last_activity_at) AS ty FROM raw.terminals WHERE id = 'V400m-324688000'");
    assert.deepEqual(t, { model: 'V400m', assignment_status: 'deployed', merchant_id: 'SampleMerchant000', store_id: 'ST3224Z2232200000', sim: 'activated', ty: 'TIMESTAMP WITH TIME ZONE' });
    assert.equal(await n("SELECT count(*) AS n FROM raw.terminals WHERE assignment_status = 'inventory' AND merchant_id IS NULL"), 26);
    assert.equal(await n("SELECT count(*) AS n FROM raw.terminal_actions WHERE company_id = 'SampleCompanyUS'"), 20);
    const [w] = await warehouse("SELECT company_id, type, communication_format, filter_merchant_account_type, has_error FROM raw.company_webhooks WHERE id = 'S2-CyEU0001'");
    assert.deepEqual(w, { company_id: 'SampleCompanyEU', type: 'report-notification', communication_format: 'json', filter_merchant_account_type: 'includeAccounts', has_error: true });
    assert.equal(await n("SELECT count(DISTINCT merchant_id) AS n FROM raw.merchant_webhooks"), 61, 'merchant accounts without webhooks (204) give none');
    const [pm] = await warehouse("SELECT merchant_id, type, enabled, verification_status, countries->>0 AS country, currencies->>0 AS currency FROM raw.payment_methods WHERE id = 'PM3227C22320000003'");
    assert.deepEqual(pm, { merchant_id: 'SampleMerchant000', type: 'ideal', enabled: true, verification_status: 'valid', country: 'NL', currency: 'EUR' });
    assert.equal(await n("SELECT count(*) AS n FROM raw.payment_methods WHERE merchant_id = 'SampleMerchant000'"), 130);
    const [u] = await warehouse("SELECT company_id, first_name, last_name, active, roles->>0 AS role, associated_merchant_accounts->>0 AS ma, time_zone_code FROM raw.company_users WHERE username = 'user12_samplecompanyeu'");
    assert.deepEqual(u, { company_id: 'SampleCompanyEU', first_name: 'First12', last_name: 'Last12', active: false, role: 'Merchant admin', ma: 'SampleMerchant012', time_zone_code: 'Europe/Amsterdam' });
    const [c] = await warehouse("SELECT company_id, username, active, allowed_origins->>0 AS origin, client_key FROM raw.company_api_credentials WHERE id = 'S2-7CyEU0000'");
    assert.deepEqual(c, { company_id: 'SampleCompanyEU', username: 'ws@Company.SampleCompanyEU', active: true, origin: 'https://checkout0.example.com', client_key: 'test_SAMPLECLIENTKEY0000YEU' });

    assert.equal(await n('SELECT count(*) AS n FROM raw.transactions'), 1206);
    const [tx] = await warehouse("SELECT status, amount_value::INTEGER AS amount, amount_currency, balance_account_id, transfer_id, typeof(creation_date) AS ty FROM raw.transactions WHERE id = 'EVJN42272224222B5JB8001198EUR'");
    assert.deepEqual(tx, { status: 'booked', amount: 3698, amount_currency: 'EUR', balance_account_id: 'BA3227C223222B500038', transfer_id: '3JNC3O5ZVF001198', ty: 'TIMESTAMP WITH TIME ZONE' });
    assert.equal(await n("SELECT count(*) AS n FROM raw.transactions WHERE status = 'pending'"), 13, 'a pending transaction booked since, read again in the look-back');
    assert.equal(await n('SELECT count(*) AS n FROM raw.transfers'), 804);
    const [tr] = await warehouse("SELECT category, type, status, reason, direction, counterparty->'bankAccount'->'accountHolder'->>'fullName' AS holder FROM raw.transfers WHERE id = '48POO45ZVG000796'");
    assert.deepEqual(tr, { category: 'bank', type: 'bankTransfer', status: 'booked', reason: 'approved', direction: 'incoming', holder: 'Seller 36' });
    assert.equal((await warehouse("SELECT status FROM raw.transfers WHERE id = '48POO45ZVG000797'"))[0].status, 'refused', 'a changed transfer, read again in the look-back');

    const merchants = requests.filter((r) => r.path === '/v3/merchants');
    assert.deepEqual(merchants.slice(0, 2).map((r) => [r.query.get('pageNumber'), r.query.get('pageSize')]), [['1', '100'], ['2', '100']], 'pages from 1, 100 a page');
    const methods = requests.filter((r) => r.path === '/v3/merchants/SampleMerchant000/paymentMethodSettings');
    assert.deepEqual(methods.slice(0, 2).map((r) => r.query.get('pageNumber')), ['1', '2'], 'payment methods paged');
    const companies = requests.filter((r) => r.path === '/v3/companies');
    assert.equal(companies.filter((r) => r.query.get('pageNumber') === '2').length, 0, 'one page of companies: the short page stops');
    const tx0 = bp.filter((r) => r.path === '/btl/v4/transactions');
    assert.equal(tx0[0].query.get('createdSince'), '2025-06-01T00:00:00.000Z', 'transactions from the start date');
    assert.ok(tx0.every((r) => r.query.get('balancePlatform') === api.balancePlatform && r.query.get('limit') === '100' && r.query.get('sortOrder') === 'asc'));
    assert.ok(tx0.filter((r) => r.query.get('cursor')).length >= 9, 'transactions paged with the next link');
    const windows = bp.filter((r) => r.path === '/btl/v4/transfers' && !r.query.get('cursor'));
    assert.ok(windows.every((r) => Date.parse(r.query.get('createdUntil')) - Date.parse(r.query.get('createdSince')) <= 30 * 86400000), 'transfers asked for in windows of 30 days at most');
  },
});
