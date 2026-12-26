'use strict';
// End to end against recorded Fillout answers (tests/recorded/filloutApi.js,
// sample data written by hand in the shape of Fillout's API documentation, not
// captured from a real account): check, discover, a first sync of every stream
// into a DuckDB warehouse (with one rate limit answer on the way), then new
// submissions and a second sync.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createFilloutApi, ORIGIN } = require('./recorded/filloutApi');
const connector = require('../main');

const api = createFilloutApi();

runRecordedApiSuite({
  name: 'Fillout',
  type: 'source-fillout',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config: { api_key: ' fillout_recorded_key ' },
  badConfig: { api_key: 'wrong' },
  badMessage: /Fillout refused the API key \(Invalid API key\)/,
  streams: ['forms', 'submissions'],
  first: { forms: 2, submissions: 321 },
  // From an hour before the newest saved submission: the last one of the first
  // sync again, and the two new ones.
  second: { forms: 2, submissions: 3 },
  after: async ({ n, warehouse, requests }) => {
    assert.ok(requests.some((r) => r.path === '/v1/api/forms/fb1x/submissions' && r.query.get('offset') === '300'));
    assert.equal(await n('SELECT count(*) AS n FROM raw.submissions'), 323);
    const [s] = await warehouse("SELECT form_id AS f, json_extract_string(questions, '$[0].value') AS e, json_extract_string(url_parameters, '$[0].value') AS r FROM raw.submissions WHERE submission_id = 'fb1x-7'");
    assert.deepEqual({ ...s }, { f: 'fb1x', e: 'person7@mail.example', r: 'ad' });
  },
});
