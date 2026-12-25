'use strict';
// End to end against recorded Factorial responses
// (tests/recorded/factorialApi.js, sample data written by hand in the shape of
// Factorial's API reference, not captured from a real company): check,
// discover, a first sync of every stream into a DuckDB warehouse (with one
// rate limit answer on the way), then a new hire and a second sync.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createFactorialApi, ORIGIN } = require('./recorded/factorialApi');
const connector = require('../main');

const api = createFactorialApi();
const config = { api_key: ` ${api.key} ` };

runRecordedApiSuite({
  name: 'Factorial',
  type: 'source-factorial',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config,
  badConfig: { ...config, api_key: 'wrong' },
  badMessage: /Factorial refused the API key \(Invalid API key\)/,
  streams: ['employees', 'teams', 'locations', 'leave_types', 'leaves', 'shifts'],
  first: { employees: 130, teams: 3, locations: 2, leave_types: 2, leaves: 60, shifts: 210 },
  second: { employees: 131, teams: 3, locations: 2, leave_types: 2, leaves: 60, shifts: 210 },
  after: async ({ n, warehouse, requests }) => {
    const e = requests.filter((r) => r.path === '/api/2025-01-01/resources/employees/employees');
    assert.ok(!e[0].query.has('after') && e.some((r) => r.query.has('after')));
    assert.equal(await n('SELECT count(*) AS n FROM raw.employees WHERE NOT active'), 2);
    assert.equal(await n('SELECT count(*) AS n FROM raw.employees WHERE full_name IS NULL OR manager_id IS NULL'), 1);
    const [r] = await warehouse('SELECT leave_type_id::INTEGER AS t, status AS s, duration_attributes->>\'days\' AS d FROM raw.leaves WHERE id = 80003');
    assert.deepEqual(r, { t: 71, s: 'pending', d: '2' });
  },
});
