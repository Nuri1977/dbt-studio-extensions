'use strict';
// End to end against recorded Moneybird answers (tests/recorded/moneybirdApi.js,
// sample data written by hand in the shape of Moneybird's API reference, not
// captured from a real administration): check, discover, a first sync of every
// stream into a DuckDB warehouse (with one rate limit answer on the way), then
// a new sales invoice and a second sync.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createMoneybirdApi, ORIGIN } = require('./recorded/moneybirdApi');
const connector = require('../main');

const api = createMoneybirdApi();

runRecordedApiSuite({
  name: 'Moneybird',
  type: 'source-moneybird',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config: { api_token: ` ${api.token} `, administration_id: `https://moneybird.com/${api.admin}/` },
  badConfig: { api_token: 'wrong', administration_id: api.admin },
  badMessage: /Moneybird refused the API token \(Token is invalid\)/,
  streams: ['contacts', 'sales_invoices', 'estimates', 'purchase_invoices', 'products', 'ledger_accounts', 'tax_rates'],
  first: { contacts: 120, sales_invoices: 30, estimates: 1, purchase_invoices: 1, products: 1, ledger_accounts: 1, tax_rates: 1 },
  // No changed-since filter on these lists, so every stream is read whole again.
  second: { contacts: 120, sales_invoices: 31, estimates: 1, purchase_invoices: 1, products: 1, ledger_accounts: 1, tax_rates: 1 },
  after: async ({ n, warehouse, requests }) => {
    assert.ok(requests.some((r) => r.path === `/api/v2/${api.admin}/contacts.json` && r.query.get('page') === '2'));
    assert.equal(await n('SELECT count(*) AS n FROM raw.sales_invoices'), 31);
    const [i] = await warehouse("SELECT contact_id AS c, total_price_incl_tax::DOUBLE AS t, state FROM raw.sales_invoices WHERE id = '4100000000000001004'");
    assert.deepEqual(i, { c: '4000000000000001004', t: 121, state: 'open' });
  },
});
