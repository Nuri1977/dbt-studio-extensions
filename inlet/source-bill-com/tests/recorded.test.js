'use strict';
// End to end against recorded BILL (Bill.com) responses
// (tests/recorded/billApi.js, sample data written by hand in the shape of
// BILL's API v3 documentation, not captured from a real organization): the
// session sign-in, check, discover, a first sync of every stream into a
// DuckDB warehouse (with one rate limit answer on the way), then new data and
// an incremental sync.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createBillApi, ORIGIN } = require('./recorded/billApi');
const connector = require('../main');
const hooks = require('../hooks');

const DAY = 86400000;
const api = createBillApi();
hooks.forgetSessions();
const day = (t) => new Date(t).toISOString().slice(0, 10);
const config = { ...api.config, start_date: day(Date.now() - 90 * DAY) };

runRecordedApiSuite({
  name: 'BILL',
  type: 'source-bill-com',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config,
  badConfig: { ...config, password: 'wrong' },
  badMessage: /BILL refused the sign-in \(BDC_1102: Incorrect user name or password\)/,
  streams: ['vendors', 'customers', 'bills', 'invoices', 'payments', 'chart_of_accounts'],
  // Bills changed in the last 90 days (of 100), over eleven pages of 100.
  first: { vendors: 120, customers: 80, bills: 1080, invoices: 500, payments: 400, chart_of_accounts: 5 },
  second: { vendors: 2, customers: 1, bills: 2, invoices: 2, payments: 2, chart_of_accounts: 5 },
  after: async ({ n, warehouse, requests }) => {
    const b = requests.filter((r) => r.path === '/connect/v3/bills');
    assert.equal(b[0].query.get('filters'), `updatedTime:gte:"${config.start_date}T00:00:00.000+0000"`);
    assert.ok(b.every((r) => r.query.get('max') === '100' && r.headers.devkey === config.dev_key));
    const [r] = await warehouse("SELECT payment_status AS s, due_amount::DOUBLE AS due, invoice_number AS i FROM raw.bills WHERE id = '00n010000001197'");
    assert.deepEqual(r, { s: 'PAID', due: 0, i: 'VB-1197' });
    assert.equal(await n("SELECT count(*) AS n FROM raw.payments WHERE json_extract_string(bill_ids, '$[0]') = '00n010000000007'"), 1);
  },
});
