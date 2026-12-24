'use strict';
// End to end against recorded Remote responses (tests/recorded/remoteApi.js,
// sample data written by hand in the shape of Remote's API reference, not
// captured from a real company): check, discover, a first sync of every
// stream into a DuckDB warehouse (with one rate limit answer on the way), then
// a new expense and an incremental sync.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createRemoteApi, ORIGIN } = require('./recorded/remoteApi');
const connector = require('../main');

const api = createRemoteApi();
const config = { api_token: ` ${api.token} ` };

runRecordedApiSuite({
  name: 'Remote',
  type: 'source-remote',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config,
  badConfig: { ...config, api_token: 'wrong' },
  badMessage: /Remote \(gateway\.remote\.com\) refused the API token \(Unauthorized\)/,
  streams: ['employments', 'timeoff', 'expenses', 'incentives'],
  first: { employments: 210, timeoff: 40, expenses: 180, incentives: 15 },
  // Expenses dated in the 30 days before the newest one read, and the new one.
  second: { employments: 210, timeoff: 40, expenses: 32, incentives: 15 },
  after: async ({ n, warehouse, requests }) => {
    assert.ok(requests.some((r) => r.path === '/v1/employments' && r.query.get('page') === '3'));
    assert.equal(await n('SELECT count(*) AS n FROM raw.expenses'), 181);
    const [r] = await warehouse("SELECT country_code AS c, department AS d FROM raw.employments WHERE id = 'emp-5'");
    assert.deepEqual(r, { c: 'IND', d: 'Dept 1' });
  },
});
