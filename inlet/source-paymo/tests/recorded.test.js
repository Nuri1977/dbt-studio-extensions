'use strict';
// End to end against recorded Paymo answers (tests/recorded/paymoApi.js,
// sample data written by hand in the shape of Paymo's API reference, not
// captured from a real company): check, discover, a first sync of every stream
// into a DuckDB warehouse (with one rate limit answer on the way), then a new
// time entry and an incremental sync.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createPaymoApi, ORIGIN } = require('./recorded/paymoApi');
const connector = require('../main');

const api = createPaymoApi();

runRecordedApiSuite({
  name: 'Paymo',
  type: 'source-paymo',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config: { api_key: ` ${api.key} ` },
  badConfig: { api_key: 'wrong' },
  badMessage: /Paymo refused the API key \(Unauthorized\)/,
  streams: ['clients', 'projects', 'tasks', 'entries', 'users'],
  first: { clients: 1, projects: 1, tasks: 6, entries: 150, users: 2 },
  // Tasks and entries changed after an hour before the last one read (the
  // last one of each again, and the new entry); the rest whole.
  second: { clients: 1, projects: 1, tasks: 1, entries: 2, users: 2 },
  after: async ({ n, warehouse, requests }) => {
    assert.ok(requests.some((r) => r.path === '/api/entries' && /^updated_on>"2010-01-01T00:00:00/.test(r.query.get('where'))));
    assert.equal(await n('SELECT count(*) AS n FROM raw.entries'), 151);
    const [e] = await warehouse('SELECT task_id::INTEGER AS t, user_id::INTEGER AS u, duration::INTEGER AS d FROM raw.entries WHERE id = 5007');
    assert.deepEqual(e, { t: 301, u: 2, d: 3600 });
  },
});
