'use strict';
// End to end against recorded Avalara AvaTax responses
// (tests/recorded/avataxApi.js, sample data written by hand in the shape of
// Avalara's API reference, not captured from a real account): check,
// discover, a first sync of every stream into a DuckDB warehouse (with one
// rate limit answer on the way), then changed transactions and an incremental
// sync.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createAvataxApi, ORIGIN } = require('./recorded/avataxApi');
const connector = require('../main');

const DAY = 86400000;
const api = createAvataxApi();
const day = (t) => new Date(t).toISOString().slice(0, 10);
const config = { account_id: api.account, license_key: ` ${api.key} `, start_date: day(Date.now() - 90 * DAY) };

runRecordedApiSuite({
  name: 'AvaTax',
  type: 'source-avalara',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config,
  badConfig: { ...config, license_key: 'wrong' },
  badMessage: /AvaTax \(rest\.avatax\.com\) did not accept the account ID and license key/,
  streams: ['companies', 'transactions', 'customers', 'items', 'nexus'],
  // Acme's 1,500 over two pages; Acme Europe's from the last 90 days.
  first: { companies: 2, transactions: 1680, customers: 100, items: 40, nexus: 10 },
  // Each company from a minute before its newest one read: that one again,
  // and the changed and new ones.
  second: { companies: 2, transactions: 5, customers: 100, items: 40, nexus: 10 },
  after: async ({ n, warehouse, requests }) => {
    const t = requests.filter((r) => r.path === '/api/v2/companies/ACME%20EU/transactions' || r.path === '/api/v2/companies/ACME EU/transactions');
    assert.equal(t[0].query.get('$filter'), `modifiedDate ge '${config.start_date}T00:00:00Z'`);
    assert.equal(await n('SELECT count(*) AS n FROM raw.transactions'), 1681);
    const [r] = await warehouse('SELECT status, company_id::INTEGER AS c, customer_code AS cc FROM raw.transactions WHERE id = 1100100');
    assert.deepEqual(r, { status: 'Cancelled', c: 11, cc: 'CUST-0' });
  },
});
