'use strict';
// End to end against recorded Float answers (tests/recorded/floatApi.js,
// sample data written by hand in the shape of Float's API reference, not
// captured from a real team): check, discover, a first sync of every stream
// into a DuckDB warehouse (with one rate limit answer on the way), then a new
// client and a second sync, which reads every stream whole again.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createFloatApi, ORIGIN } = require('./recorded/floatApi');
const connector = require('../main');

const api = createFloatApi();

runRecordedApiSuite({
  name: 'Float',
  type: 'source-float',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config: { api_key: ` ${api.token} ` },
  badConfig: { api_key: 'wrong' },
  badMessage: /Float refused the API key \(Your request was made with invalid credentials\.\)/,
  streams: ['people', 'projects', 'clients', 'tasks', 'departments', 'time_off', 'accounts'],
  first: { people: 230, projects: 12, clients: 3, tasks: 40, departments: 2, time_off: 1, accounts: 1 },
  second: { people: 230, projects: 12, clients: 4, tasks: 40, departments: 2, time_off: 1, accounts: 1 },
  after: async ({ n, warehouse, requests }) => {
    assert.ok(requests.some((r) => r.path === '/v3/people' && r.query.get('page') === '2'));
    assert.equal(await n('SELECT count(*) AS n FROM raw.clients'), 4);
    const [p] = await warehouse('SELECT department_id::INTEGER AS d, default_hourly_rate::DOUBLE AS r FROM raw.people WHERE people_id = 1001');
    assert.deepEqual({ ...p }, { d: 2, r: 80 });
  },
});
