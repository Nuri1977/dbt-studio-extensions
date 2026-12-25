'use strict';
// End to end against recorded Tally responses (tests/recorded/tallyApi.js,
// sample data written by hand in the shape of Tally's API reference, not
// captured from a real account): check, discover, a first sync of every stream
// into a DuckDB warehouse (with one rate limit answer on the way), then new
// data and a second sync. Needs INLET_DUCKDB_NODE_API (see
// ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createTallyApi, ORIGIN } = require('./recorded/tallyApi');
const connector = require('../main');

const api = createTallyApi();

runRecordedApiSuite({
  name: 'Tally',
  type: 'source-tally',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config: { api_key: ` ${api.key} `, start_date: '2024-12-01' },
  badConfig: { api_key: 'tly-wrong' },
  badMessage: /Tally refused the API key \(Unauthorized\)/,
  streams: ['forms', 'submissions', 'workspaces'],
  first: { forms: 3, submissions: 290, workspaces: 2 },
  second: { forms: 3, submissions: 6, workspaces: 2 },
  after: async ({ n, warehouse, requests }) => {
    const [s] = await warehouse("SELECT form_id AS f, respondent_id AS r, is_completed AS c, strftime(submitted_at, '%Y-%m-%d %H:%M') AS t, responses->>'$[1].answer' AS score FROM raw.submissions WHERE id = 'wMx1abs13'");
    assert.deepEqual(s, { f: 'wMx1ab', r: 'r13', c: true, t: '2025-01-02 15:00', score: '3' });
    assert.equal(await n("SELECT count(*) AS n FROM raw.submissions WHERE NOT is_completed"), 28 + 5 + 1);
    assert.equal(await n("SELECT count(*) AS n FROM raw.forms WHERE is_closed"), 1);
    const subs = requests.filter((r) => r.path === '/forms/wMx1ab/submissions');
    assert.ok(subs.some((r) => r.query.get('page') === '3'), 'reads every page');
  },
});
