'use strict';
// End to end against recorded Rippling responses (tests/recorded/ripplingApi.js,
// sample data written by hand in the shape of Rippling's API reference, not
// captured from a real company): check, discover, a first sync of every
// stream into a DuckDB warehouse (with one rate limit answer on the way), then
// a changed and a new leave request and an incremental sync.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createRipplingApi, ORIGIN } = require('./recorded/ripplingApi');
const connector = require('../main');

const api = createRipplingApi();
const config = { api_token: ` ${api.token} ` };

runRecordedApiSuite({
  name: 'Rippling',
  type: 'source-rippling',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config,
  badConfig: { ...config, api_token: 'wrong' },
  badMessage: /Rippling refused the API token \(Invalid token\.\)/,
  streams: ['employees', 'departments', 'teams', 'levels', 'work_locations', 'leave_requests'],
  // Terminated employees too, read 100 to a page.
  first: { employees: 230, departments: 5, teams: 7, levels: 4, work_locations: 2, leave_requests: 90 },
  // Leave requests changed since a day before the newest change read: the two
  // newest (one changed again today) and the new one.
  second: { employees: 230, departments: 5, teams: 7, levels: 4, work_locations: 2, leave_requests: 3 },
  after: async ({ n, warehouse, requests }) => {
    assert.ok(requests.some((r) => r.path.endsWith('/employees/include_terminated') && r.query.get('offset') === '200'));
    assert.equal(await n("SELECT count(*) AS n FROM raw.employees WHERE role_state = 'TERMINATED'"), 10);
    assert.equal(await n('SELECT count(*) AS n FROM raw.leave_requests'), 91);
    const [r] = await warehouse("SELECT status AS s FROM raw.leave_requests WHERE id = 'lr89'");
    assert.deepEqual(r, { s: 'APPROVED' });
  },
});
