'use strict';
// End to end against recorded Aircall responses
// (tests/recorded/aircallApi.js, sample data written by hand in the shape of
// Aircall's API documentation, not captured from a real account): check,
// discover, a first sync of every stream into a DuckDB warehouse (with one
// rate limit answer on the way), then new data and an incremental sync.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createAircallApi, ORIGIN } = require('./recorded/aircallApi');
const connector = require('../main');

const DAY = 86400000;
const api = createAircallApi();
const day = (t) => new Date(t).toISOString().slice(0, 10);
const config = { api_id: ` ${api.id} `, api_token: api.token, start_date: day(Date.now() - 90 * DAY) };

runRecordedApiSuite({
  name: 'Aircall',
  type: 'source-aircall',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config,
  badConfig: { ...config, api_token: 'wrong' },
  badMessage: /Aircall refused the API ID or token \(Wrong api_id or api_token\)/,
  streams: ['calls', 'users', 'numbers', 'teams', 'contacts', 'tags'],
  // 720 calls, read a week at a time, 50 to a page.
  first: { calls: 720, users: 8, numbers: 3, teams: 2, contacts: 120, tags: 2 },
  // Calls from an hour before the newest one read: that one and the two
  // new ones. The rest whole.
  second: { calls: 3, users: 8, numbers: 3, teams: 2, contacts: 121, tags: 2 },
  after: async ({ n, warehouse, requests }) => {
    const c = requests.filter((r) => r.path === '/v1/calls' && r.query.get('page') === null);
    assert.equal(c[0].query.get('from'), String(Date.parse(config.start_date) / 1000), 'from the start date');
    assert.equal(Number(c[0].query.get('to')) - Number(c[0].query.get('from')), 7 * 86400, 'a week at a time');
    assert.ok(requests.filter((r) => r.path === '/v1/calls').every((r) => r.query.get('per_page') === '50'));
    assert.equal(await n('SELECT count(*) AS n FROM raw.calls'), 722);
    const [r] = await warehouse('SELECT direction, missed_call_reason, user_id, duration::INTEGER AS d, tags::VARCHAR AS tags, typeof(started_at) AS ty FROM raw.calls WHERE id = 800000');
    assert.deepEqual(r, { direction: 'outbound', missed_call_reason: 'no_available_agent', user_id: null, d: 8, tags: '["sales"]', ty: 'TIMESTAMP WITH TIME ZONE' });
  },
});
