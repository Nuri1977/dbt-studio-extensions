'use strict';
// End to end against recorded Culture Amp responses (tests/recorded/cultureAmpApi.js,
// sample data written by hand in the shape of Culture Amp's API reference,
// not captured from a real account): check, discover, a first sync of every
// stream into a DuckDB warehouse (with one rate limit answer on the way), then
// a changed and a new employee and an incremental sync.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createCultureAmpApi, ORIGIN } = require('./recorded/cultureAmpApi');
const connector = require('../main');

const api = createCultureAmpApi();
const config = { account_id: api.account, client_id: api.clientId, client_secret: ` ${api.clientSecret} ` };

runRecordedApiSuite({
  name: 'Culture Amp',
  type: 'source-culture-amp',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config,
  badConfig: { ...config, client_secret: 'wrong' },
  badMessage: /Culture Amp refused the API credentials \(Client authentication failed\)/,
  streams: ['employees', 'employee_demographics', 'performance_cycles', 'performance_evaluations'],
  first: { employees: 130, employee_demographics: 260, performance_cycles: 2, performance_evaluations: 180 },
  // Employees changed since a day before the newest change read: the two
  // newest, the one changed today and the new one.
  second: { employees: 4, employee_demographics: 260, performance_cycles: 2, performance_evaluations: 180 },
  after: async ({ n, warehouse, requests }) => {
    assert.ok(requests.some((r) => r.path === '/v1/employees' && r.query.get('cursor') === '100'));
    assert.equal(await n('SELECT count(*) AS n FROM raw.employees'), 131);
    const [r] = await warehouse("SELECT performance_cycle_id AS c, performance_rating AS p FROM raw.performance_evaluations WHERE id = 'pc-1-ev-4'");
    assert.deepEqual(r, { c: 'pc-1', p: 'meets' });
  },
});
