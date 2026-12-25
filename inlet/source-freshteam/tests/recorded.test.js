'use strict';
// End to end against recorded Freshteam answers (tests/recorded/freshteamApi.js,
// sample data written by hand in the shape of Freshteam's API reference, not
// captured from a real account): check, discover, a first sync of every stream
// into a DuckDB warehouse (with one rate limit answer on the way), then a new
// employee and a second sync.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createFreshteamApi, ORIGIN } = require('./recorded/freshteamApi');
const connector = require('../main');

const api = createFreshteamApi();

runRecordedApiSuite({
  name: 'Freshteam',
  type: 'source-freshteam',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config: { domain: ' https://Acme.freshteam.com ', api_key: ` ${api.key} ` },
  badConfig: { domain: 'acme', api_key: 'wrong' },
  badMessage: /Freshteam refused the API key \(Invalid API key\)/,
  streams: ['employees', 'departments', 'branches', 'teams', 'job_postings', 'time_offs'],
  first: { employees: 120, departments: 2, branches: 1, teams: 1, job_postings: 1, time_offs: 7 },
  // No changed-since filter, so every stream is read whole again.
  second: { employees: 121, departments: 2, branches: 1, teams: 1, job_postings: 1, time_offs: 7 },
  after: async ({ n, warehouse, requests }) => {
    assert.ok(requests.some((r) => r.path === '/api/employees' && r.query.get('page') === '3'));
    assert.equal(await n('SELECT count(*) AS n FROM raw.employees'), 121);
    const [e] = await warehouse('SELECT status, terminated, department_id::INTEGER AS d FROM raw.employees WHERE id = 1025');
    assert.deepEqual(e, { status: 'inactive', terminated: true, d: 2 });
    const [j] = await warehouse('SELECT department_id::INTEGER AS d, remote FROM raw.job_postings WHERE id = 70');
    assert.deepEqual(j, { d: 1, remote: true });
  },
});
