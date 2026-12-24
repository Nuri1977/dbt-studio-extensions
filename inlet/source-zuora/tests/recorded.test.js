'use strict';
// End to end against recorded Zuora responses (tests/recorded/zuoraApi.js,
// sample data written by hand in the shape of Zuora's developer
// documentation, not captured from a real tenant): check, discover, a first
// sync of every stream into a DuckDB warehouse (with one rate limit answer
// on the way), then new and changed data and an incremental sync. Needs
// INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createZuoraApi } = require('./recorded/zuoraApi');
const connector = require('../main');

const api = createZuoraApi();
// A Multi-entity tenant: every query must name the entity.
api.needEntity();
// The client ID pasted with spaces around it, on the EU Production tenant.
const config = { endpoint: 'rest.eu.zuora.com', client_id: ` ${api.clientId} `, client_secret: api.clientSecret, start_date: '2025-01-01', entity_ids: api.entity };

const STREAMS = ['accounts', 'contacts', 'subscriptions', 'rate_plans', 'rate_plan_charges', 'products', 'product_rate_plans', 'product_rate_plan_charges', 'invoices', 'invoice_items', 'credit_memos', 'payments', 'refunds', 'usages'];

runRecordedApiSuite({
  name: 'Zuora',
  type: 'source-zuora',
  connector,
  api: { origins: { [api.origin]: api.handler }, advance: api.advance },
  config,
  badConfig: { ...config, client_secret: 'wrong' },
  badMessage: /Zuora \(rest\.eu\.zuora\.com\) refused the client ID and secret \(Bad client credentials\)/,
  streams: STREAMS,
  // Customers, subscriptions, rate plans, charges and the catalog whole
  // (some last changed before the start date); invoices, invoice items,
  // credit memos, payments, refunds and usage updated since the start date.
  first: { accounts: 260, contacts: 400, subscriptions: 320, rate_plans: 360, rate_plan_charges: 450, products: 30, product_rate_plans: 90, product_rate_plan_charges: 180, invoices: 1100, invoice_items: 2200, credit_memos: 110, payments: 920, refunds: 54, usages: 2700 },
  // What changed or is new, and the record at the saved cursor, read again
  // (updatedDate on or after it).
  second: { accounts: 3, contacts: 2, subscriptions: 3, rate_plans: 2, rate_plan_charges: 3, products: 1, product_rate_plans: 1, product_rate_plan_charges: 2, invoices: 5, invoice_items: 7, credit_memos: 2, payments: 5, refunds: 1, usages: 11 },
  after: async ({ n, warehouse, requests }) => {
    const tokenCalls = requests.filter((r) => r.path === '/oauth/token');
    assert.ok(tokenCalls.length >= 1);
    assert.ok(tokenCalls.every((r) => r.method === 'POST' && r.body.grant_type === 'client_credentials' && !r.headers.authorization), 'client credentials in the form body, no Authorization header');
    assert.ok(tokenCalls.some((r) => r.body.client_id === api.clientId), 'the client ID trimmed');
    const queries = requests.filter((r) => r.path.startsWith('/object-query/'));
    assert.ok(queries.every((r) => /^Bearer recorded-zuora-token-\d+$/.test(r.headers.authorization)), 'the token on every query');
    assert.ok(queries.every((r) => r.headers['zuora-entity-ids'] === api.entity), 'the entity on every query');

    for (const name of STREAMS) assert.equal(await n(`SELECT count(*) - count(DISTINCT id) AS n FROM raw.${name}`), 0, `${name}: one row per ID`);
    assert.equal(await n('SELECT count(*) AS n FROM raw.accounts'), 261);
    const [a] = await warehouse("SELECT account_number, name, status, currency, balance, bill_cycle_day::INTEGER AS bcd, auto_pay, crm_id, last_invoice_date::VARCHAR AS lid, typeof(updated_date) AS ty FROM raw.accounts WHERE id = '8ad001a1000000000000000000000005'");
    assert.deepEqual(a, { account_number: 'A00000006', name: 'Customer 6 GmbH', status: 'Active', currency: 'GBP', balance: 0, bcd: 6, auto_pay: false, crm_id: '0015g0000000000005', lid: '2025-01-06', ty: 'TIMESTAMP WITH TIME ZONE' });
    assert.equal(await n('SELECT count(*) AS n FROM raw.accounts WHERE crm_id IS NULL'), 87, 'a field Zuora leaves out is null');
    const [c] = await warehouse("SELECT first_name, work_email, city, country, as_bill_to FROM raw.contacts WHERE id = '8ad002a1000000000000000000000003'");
    assert.deepEqual(c, { first_name: 'First3', work_email: 'contact3@example.com', city: 'Paris', country: 'France', as_bill_to: true });

    assert.equal(await n("SELECT count(*) AS n FROM raw.subscriptions WHERE name = 'A-S00000013'"), 2, 'both versions of a subscription');
    const [s] = await warehouse("SELECT version::INTEGER AS version, is_latest_version, previous_subscription_id, cmrr, term_type, term_end_date::VARCHAR AS ted FROM raw.subscriptions WHERE name = 'A-S00000013' AND is_latest_version");
    assert.deepEqual(s, { version: 2, is_latest_version: true, previous_subscription_id: '8ad003a1000000000000000000000012', cmrr: 499, term_type: 'TERMED', ted: '2025-06-27' });
    assert.equal(await n("SELECT count(*) AS n FROM raw.subscriptions WHERE term_type = 'EVERGREEN' AND term_end_date IS NULL"), 64);
    const [rpc] = await warehouse("SELECT charge_number, charge_type, uom, mrr, tcv, quantity, sales_price FROM raw.rate_plan_charges WHERE id = '8ad005a1000000000000000000000002'");
    assert.deepEqual(rpc, { charge_number: 'C-00000003', charge_type: 'Usage', uom: 'Calls', mrr: 199, tcv: 2388, quantity: null, sales_price: null });
    const [p] = await warehouse("SELECT sku, product_number, effective_end_date::VARCHAR AS eed FROM raw.products WHERE name = 'Product 8'");
    assert.deepEqual(p, { sku: 'SKU-00000008', product_number: 'PC-00000008', eed: '2025-06-30' });
    assert.equal(await n("SELECT count(*) AS n FROM raw.product_rate_plan_charges WHERE description = 'Now with a description'"), 1);

    assert.equal(await n('SELECT count(*) AS n FROM raw.invoices'), 1103);
    const [inv] = await warehouse("SELECT invoice_number, status, amount, balance, payment_amount, due_date::VARCHAR AS due, posted_date IS NOT NULL AS posted FROM raw.invoices WHERE id = '8ad009a1000000000000000000000400'");
    assert.deepEqual(inv, { invoice_number: 'INV00000401', status: 'Posted', amount: 357, balance: 0, payment_amount: 357, due: '2025-02-12', posted: true });
    assert.equal(await n("SELECT count(*) AS n FROM raw.invoices WHERE status = 'Draft' AND posted_date IS NULL"), 22);
    const [ii] = await warehouse("SELECT invoice_id, charge_name, quantity, unit_price, processing_type, service_start_date::VARCHAR AS ssd, sku FROM raw.invoice_items WHERE id = '8ad010a1000000000000000000000201'");
    assert.deepEqual(ii, { invoice_id: '8ad009a1000000000000000000000100', charge_name: 'API calls', quantity: 1201, unit_price: 0.01, processing_type: '0', ssd: '2025-09-28', sku: 'SKU-00000022' });
    const [pay] = await warehouse("SELECT payment_number, status, gateway_state, effective_date::VARCHAR AS eff, typeof(effective_date) AS ty FROM raw.payments WHERE id = '8ad012a1000000000000000000000089'");
    assert.deepEqual(pay, { payment_number: 'P-00000090', status: 'Error', gateway_state: 'FailedToSettle', eff: '2025-01-01', ty: 'DATE' });
    const [rf] = await warehouse("SELECT refund_number, reference_id, refund_date::VARCHAR AS rd FROM raw.refunds WHERE id = '8ad013a1000000000000000000000007'");
    assert.deepEqual(rf, { refund_number: 'R-00000008', reference_id: 're_00000000000000000007', rd: '2025-01-01' });
    const [u] = await warehouse("SELECT account_number, quantity, uom, rbe_status, start_date_time::VARCHAR AS sdt FROM raw.usages WHERE id = '8ad014a1000000000000000000000300'");
    assert.deepEqual(u, { account_number: 'A00000041', quantity: 400, uom: 'Calls', rbe_status: 'Pending', sdt: '2024-12-31 00:00:00+00' });
    assert.equal(await n('SELECT count(*) AS n FROM raw.usages'), 2710);

    const invoices = queries.filter((r) => r.path === '/object-query/invoices');
    assert.equal(invoices[0].query.get('filter[]'), 'updateddate.GE:2025-01-01T00:00:00Z', 'invoices from the start date');
    assert.ok(invoices.every((r) => r.query.get('pageSize') === '99' && r.query.get('sort[]') === 'updateddate.ASC'));
    assert.ok(invoices.filter((r) => r.query.get('cursor')).length >= 10, 'invoices were paged with the cursor');
    const accounts = queries.filter((r) => r.path === '/object-query/accounts' && r.query.get('filter[]'));
    assert.equal(accounts[0].query.get('filter[]'), 'updateddate.GE:2000-01-01T00:00:00Z', 'accounts read whole the first time');
    const last = accounts[accounts.length - 1].query.get('filter[]');
    assert.match(last, /^updateddate\.GE:\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/, 'the saved cursor in Zuora\'s time format');
    assert.ok(Date.parse(last.slice('updateddate.GE:'.length)) > Date.parse('2025-01-01'), 'accounts from the saved cursor on the second sync');
    assert.ok(queries.some((r) => r.path === '/object-query/invoice-items' && r.query.get('filter[]')), 'invoice items always with a filter, as Zuora requires');
  },
});
