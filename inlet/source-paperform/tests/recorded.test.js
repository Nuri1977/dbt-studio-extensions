'use strict';
// End to end against recorded Paperform answers (tests/recorded/paperformApi.js,
// sample data written by hand in the shape of Paperform's API reference, not
// captured from a real account): check, discover, a first sync of every stream
// into a DuckDB warehouse (with one rate limit answer on the way), then a new
// submission and a second sync.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createPaperformApi, ORIGIN } = require('./recorded/paperformApi');
const connector = require('../main');

const api = createPaperformApi();

runRecordedApiSuite({
  name: 'Paperform',
  type: 'source-paperform',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config: { api_key: ' paperform_recorded_key ' },
  badConfig: { api_key: 'wrong' },
  badMessage: /Paperform refused the API key \(Unauthenticated\.\)/,
  streams: ['forms', 'submissions', 'spaces'],
  first: { forms: 2, submissions: 213, spaces: 1 },
  // No changed-since filter, so every stream is read whole again.
  second: { forms: 2, submissions: 214, spaces: 1 },
  after: async ({ n, warehouse, requests }) => {
    assert.ok(requests.some((r) => r.path === '/v1/forms/5f1a0001/submissions' && r.query.get('skip') === '200'));
    assert.equal(await n('SELECT count(*) AS n FROM raw.submissions'), 214);
    const [s] = await warehouse("SELECT form_id AS f, json_extract_string(data, '$.email') AS e, json_extract_string(charge, '$.currency') AS c FROM raw.submissions WHERE id = '5f1a0001-s10'");
    assert.deepEqual({ ...s }, { f: '5f1a0001', e: 'visitor10@mail.example', c: 'usd' });
  },
});
