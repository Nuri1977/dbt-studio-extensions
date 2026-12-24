'use strict';
// End to end against recorded 15Five responses (tests/recorded/fifteenFiveApi.js,
// sample data written by hand in the shape of 15Five's API reference, not
// captured from a real company): check, discover, a first sync of every
// stream into a DuckDB warehouse (with one rate limit answer on the way), then
// a new check-in and an incremental sync.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createFifteenFiveApi, ORIGIN, day } = require('./recorded/fifteenFiveApi');
const connector = require('../main');

const DAY = 86400000;
const api = createFifteenFiveApi();
const config = { api_key: ` ${api.key} `, start_date: day(Date.now() - 30 * DAY) };

runRecordedApiSuite({
  name: '15Five',
  type: 'source-15five',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config,
  badConfig: { ...config, api_key: 'wrong' },
  badMessage: /15Five refused the API key \(Invalid token\.\)/,
  streams: ['users', 'groups', 'reports', 'high_fives', 'objectives'],
  // Check-ins created from the start date on (three a day over 31 days).
  first: { users: 140, groups: 5, reports: 93, high_fives: 35, objectives: 25 },
  // Created from the day a week before the newest one read, and the new one.
  second: { users: 140, groups: 5, reports: 25, high_fives: 35, objectives: 25 },
  after: async ({ n, warehouse, requests }) => {
    const r0 = requests.filter((r) => r.path === '/api/public/report/');
    assert.equal(r0[0].query.get('created_on_start'), config.start_date);
    assert.ok(requests.some((r) => r.path === '/api/public/user/' && r.query.get('page') === '2'));
    assert.equal(await n('SELECT count(*) AS n FROM raw.reports'), 94);
    const [r] = await warehouse('SELECT reviewer_id::INTEGER AS m, is_active AS a FROM raw.users WHERE id = 114');
    assert.deepEqual(r, { m: 100, a: false });
  },
});
