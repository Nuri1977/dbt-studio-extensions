'use strict';
// End to end against recorded Invoice Ninja responses
// (tests/recorded/invoiceNinjaApi.js, sample data written by hand in the shape
// of Invoice Ninja's API reference, not captured from a real company): check,
// discover, a first sync of every stream into a DuckDB warehouse (with one rate
// limit answer on the way), then changes and an incremental sync.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createInvoiceNinjaApi, ORIGIN } = require('./recorded/invoiceNinjaApi');
const connector = require('../main');

const DAY = 86400000;
const api = createInvoiceNinjaApi();
const config = { url: 'https://invoicing.co/api/v1/', api_token: ` ${api.token} `, start_date: new Date(Date.now() - 30 * DAY).toISOString().slice(0, 10) };

runRecordedApiSuite({
  name: 'Invoice Ninja',
  type: 'source-invoice-ninja',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config,
  badConfig: { ...config, api_token: 'wrong' },
  badMessage: /Invoice Ninja refused the API token \(Invalid token\)/,
  streams: ['clients', 'invoices', 'quotes', 'payments', 'products', 'expenses'],
  // Records changed since the start date (30 days ago); products all changed together ten days ago, so they come again.
  first: { clients: 80, invoices: 360, quotes: 40, payments: 180, products: 12, expenses: 60 },
  // From a minute before the newest one read: that one again and the new and changed ones.
  second: { clients: 2, invoices: 2, quotes: 2, payments: 2, products: 12, expenses: 2 },
  after: async ({ n, warehouse, requests }) => {
    const inv = requests.filter((r) => r.path === '/api/v1/invoices');
    assert.equal(Number(inv[0].query.get('updated_at')), Date.parse(config.start_date) / 1000);
    assert.ok(inv.some((r) => r.query.get('page') === '4'));
    assert.equal(await n('SELECT count(*) AS n FROM raw.invoices'), 360);
    const [r] = await warehouse("SELECT status_id AS s, balance::INTEGER AS b, line_items->>'$[0].product_key' AS p FROM raw.invoices WHERE number = 'INV-00449'");
    assert.deepEqual(r, { s: '4', b: 0, p: 'Hours' });
  },
});
