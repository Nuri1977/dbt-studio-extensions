'use strict';
// End to end against recorded Teachable responses
// (tests/recorded/teachableApi.js, sample data written by hand in the shape of
// Teachable's Public API reference, not captured from a real school): check,
// discover, a first sync of every stream into a DuckDB warehouse (with one
// rate limit answer on the way), then a new sale and an incremental sync.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createTeachableApi, ORIGIN } = require('./recorded/teachableApi');
const connector = require('../main');

const DAY = 86400000;
const api = createTeachableApi();
const config = { api_key: ` ${api.key} `, start_date: new Date(Date.now() - 120 * DAY).toISOString().slice(0, 10) };

runRecordedApiSuite({
  name: 'Teachable',
  type: 'source-teachable',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config,
  badConfig: { ...config, api_key: 'wrong' },
  badMessage: /Teachable refused the API key \(Invalid API key\)/,
  streams: ['courses', 'users', 'transactions', 'pricing_plans'],
  first: { courses: 3, users: 140, transactions: 110, pricing_plans: 3 },
  // Sales from a day before the newest one read, and the new one.
  second: { courses: 3, users: 141, transactions: 3, pricing_plans: 3 },
  after: async ({ n, warehouse, requests }) => {
    const t = requests.filter((r) => r.path === '/v1/transactions');
    assert.ok(t[0].query.get('start').startsWith(config.start_date));
    assert.ok(t.some((r) => r.query.get('page') === '2'));
    assert.equal(await n('SELECT count(*) AS n FROM raw.transactions'), 111);
    const [r] = await warehouse('SELECT status AS s, refunded_at IS NOT NULL AS r, course_id::INTEGER AS c FROM raw.transactions WHERE id = 70007');
    assert.deepEqual(r, { s: 'refunded', r: true, c: 101 });
  },
});
