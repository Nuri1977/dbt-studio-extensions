'use strict';
// End to end against recorded Dialpad responses
// (tests/recorded/dialpadApi.js, sample data written by hand in the shape of
// Dialpad's API documentation, not captured from a real company): check,
// discover, a first sync of every stream into a DuckDB warehouse (with one
// rate limit answer on the way), then new data and an incremental sync.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createDialpadApi, ORIGIN } = require('./recorded/dialpadApi');
const connector = require('../main');

const DAY = 86400000;
const api = createDialpadApi();
const day = (t) => new Date(t).toISOString().slice(0, 10);
const config = { api_key: ` ${api.key} `, start_date: day(Date.now() - 30 * DAY) };

runRecordedApiSuite({
  name: 'Dialpad',
  type: 'source-dialpad',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config,
  badConfig: { api_key: 'wrong' },
  badMessage: /Dialpad refused the API key \(Invalid API key\)/,
  streams: ['calls', 'users', 'offices', 'departments', 'call_centers', 'numbers', 'contacts'],
  // 600 calls since the start date (not the 30 older ones), 50 to a page;
  // the rest 100 to a page.
  first: { calls: 600, users: 140, offices: 2, departments: 4, call_centers: 3, numbers: 160, contacts: 80 },
  // Calls after an hour before the newest one read: that one and the two
  // new ones. The rest whole.
  second: { calls: 3, users: 140, offices: 2, departments: 4, call_centers: 3, numbers: 160, contacts: 81 },
  after: async ({ n, warehouse, requests }) => {
    const c = requests.filter((r) => r.path === '/api/v2/call');
    assert.equal(c[0].query.get('started_after'), String(Date.parse(config.start_date)), 'milliseconds from the start date');
    assert.ok(c.every((r) => r.query.get('limit') === '50'));
    assert.ok(c.some((r) => r.query.get('cursor')), 'a next page by cursor');
    assert.equal(await n('SELECT count(*) AS n FROM raw.calls'), 602);
    const [r] = await warehouse("SELECT state, date_connected, target_id, duration, typeof(date_started) AS ty FROM raw.calls WHERE call_id = '6000000007'");
    assert.deepEqual(r, { state: 'missed', date_connected: null, target_id: '5107', duration: 13000, ty: 'TIMESTAMP WITH TIME ZONE' });
  },
});
