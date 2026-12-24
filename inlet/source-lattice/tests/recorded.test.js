'use strict';
// End to end against recorded Lattice responses (tests/recorded/latticeApi.js,
// sample data written by hand in the shape of Lattice's API reference, not
// captured from a real company): check, discover, a first sync of every
// stream into a DuckDB warehouse (with one rate limit answer on the way), then
// a new check-in update and an incremental sync.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createLatticeApi, ORIGIN } = require('./recorded/latticeApi');
const connector = require('../main');

const api = createLatticeApi();
const config = { api_key: ` ${api.key} ` };

runRecordedApiSuite({
  name: 'Lattice',
  type: 'source-lattice',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config,
  badConfig: { ...config, api_key: 'wrong' },
  badMessage: /Lattice refused the API key \(Invalid API key\)/,
  streams: ['users', 'departments', 'goals', 'review_cycles', 'feedbacks', 'updates'],
  first: { users: 150, departments: 6, goals: 30, review_cycles: 2, feedbacks: 45, updates: 300 },
  // The last week of updates again, and the new one.
  second: { users: 150, departments: 6, goals: 30, review_cycles: 2, feedbacks: 45, updates: 17 },
  after: async ({ n, warehouse, requests }) => {
    assert.ok(requests.filter((r) => r.path === '/v1/users').some((r) => r.query.get('startingAfter') === 'u99'));
    assert.equal(await n('SELECT count(*) AS n FROM raw.updates'), 301);
    const [r] = await warehouse("SELECT department_id AS d, manager_id AS m, is_admin AS a FROM raw.users WHERE id = 'u23'");
    assert.deepEqual(r, { d: 'd5', m: 'u20', a: false });
  },
});
