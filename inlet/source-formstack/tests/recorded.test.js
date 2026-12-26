'use strict';
// End to end against recorded Formstack answers (tests/recorded/formstackApi.js,
// sample data written by hand in the shape of Formstack's API reference, not
// captured from a real account): check, discover, a first sync of every stream
// into a DuckDB warehouse (with one rate limit answer on the way), then a new
// submission and a second sync.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createFormstackApi, ORIGIN } = require('./recorded/formstackApi');
const connector = require('../main');

const api = createFormstackApi();

runRecordedApiSuite({
  name: 'Formstack',
  type: 'source-formstack',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config: { access_token: ` ${api.token} ` },
  badConfig: { access_token: 'wrong' },
  badMessage: /Formstack refused the access token \(Invalid access token\)/,
  streams: ['forms', 'submissions'],
  first: { forms: 2, submissions: 170 },
  // Submissions from a day before the newest one read (one cursor for all
  // forms): that one again and the new one; forms whole.
  second: { forms: 2, submissions: 2 },
  after: async ({ n, warehouse, requests }) => {
    assert.ok(requests.some((r) => r.path === '/api/v2/form/5001/submission.json' && r.query.get('page') === '2'));
    assert.equal(await n('SELECT count(*) AS n FROM raw.submissions'), 171);
    const [s] = await warehouse("SELECT form_id::INTEGER AS f, read AS r, json_extract_string(data, '$.7001.value') AS v FROM raw.submissions WHERE id = 9002");
    assert.deepEqual({ ...s }, { f: 5001, r: true, v: 'Name 1' });
  },
});
