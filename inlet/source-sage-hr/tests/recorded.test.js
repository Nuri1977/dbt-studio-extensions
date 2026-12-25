'use strict';
// End to end against recorded Sage HR responses
// (tests/recorded/sageHrApi.js, sample data written by hand in the shape of
// Sage HR's API reference, not captured from a real company): check,
// discover, a first sync of every stream into a DuckDB warehouse (with one
// rate limit answer on the way), then a new hire and a second sync.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createSageHrApi, ORIGIN } = require('./recorded/sageHrApi');
const connector = require('../main');

const DAY = 86400000;
const api = createSageHrApi();
const TODAY = Math.floor(Date.now() / DAY) * DAY;
const config = { subdomain: 'https://ACME.sage.hr/', api_key: ` ${api.key} `, start_date: new Date(TODAY - 200 * DAY).toISOString().slice(0, 10) };

runRecordedApiSuite({
  name: 'Sage HR',
  type: 'source-sage-hr',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config,
  badConfig: { ...config, api_key: 'wrong' },
  badMessage: /Sage HR refused the API key \(Unauthorized\)/,
  streams: ['employees', 'terminated_employees', 'teams', 'positions', 'leave_policies', 'leave_requests'],
  // Leave requests that end on or after the start date (200 days ago): the
  // last 75 of 150, two pages.
  first: { employees: 57, terminated_employees: 3, teams: 3, positions: 3, leave_policies: 2, leave_requests: 75 },
  second: { employees: 58, terminated_employees: 3, teams: 3, positions: 3, leave_policies: 2, leave_requests: 75 },
  after: async ({ n, warehouse, requests }) => {
    const l = requests.filter((r) => r.path === '/api/leave-management/requests');
    assert.equal(l[0].query.get('from'), config.start_date);
    assert.ok(l.some((r) => r.query.get('page') === '2'));
    assert.equal(await n("SELECT count(*) AS n FROM raw.leave_requests WHERE status = 'Cancelled'"), 1);
    const [r] = await warehouse('SELECT team AS t, reports_to_employee_id::INTEGER AS m FROM raw.employees WHERE id = 205');
    assert.deepEqual(r, { t: 'Finance', m: 200 });
  },
});
