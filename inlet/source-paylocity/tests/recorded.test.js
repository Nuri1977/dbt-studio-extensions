'use strict';
// End to end against recorded Paylocity responses
// (tests/recorded/paylocityApi.js, sample data written by hand in the shape of
// Paylocity's Web Link API reference, not captured from a real company):
// check, discover, a first sync of every stream into a DuckDB warehouse (with
// one rate limit answer on the way), then a new hire and a second sync.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createPaylocityApi, ORIGIN } = require('./recorded/paylocityApi');
const connector = require('../main');

const api = createPaylocityApi();
const config = { environment: 'production', client_id: api.clientId, client_secret: api.clientSecret, company_id: ` ${api.company} `, code_types: 'costcenter1, deductions,earnings' };

runRecordedApiSuite({
  name: 'Paylocity',
  type: 'source-paylocity',
  connector,
  api: { origins: { [ORIGIN]: api.api }, advance: api.advance },
  config,
  badConfig: { ...config, client_secret: 'wrong' },
  badMessage: /Paylocity refused the client ID and secret \(invalid_client\)/,
  streams: ['employees', 'employee_details', 'earnings', 'company_codes'],
  first: { employees: 23, employee_details: 23, earnings: 28, company_codes: 8 },
  second: { employees: 24, employee_details: 24, earnings: 29, company_codes: 8 },
  after: async ({ n, warehouse, requests }) => {
    assert.ok(requests.some((r) => r.path.endsWith('/employees') && r.query.get('pagenumber') === '0' && r.query.get('pagesize') === '500'));
    assert.equal(await n("SELECT count(*) AS n FROM raw.employee_details WHERE employee_status = 'T'"), 2);
    const [r] = await warehouse("SELECT job_title AS j, base_rate::DOUBLE AS s, hire_date::VARCHAR AS h FROM raw.employee_details WHERE employee_id = '1004'");
    assert.deepEqual(r, { j: 'Lead Engineer', s: 25.4, h: '2019-03-01' });
    assert.equal(await n("SELECT count(*) AS n FROM raw.company_codes WHERE code_type = 'earnings'"), 3);
  },
});
