'use strict';
// End to end against recorded SurveySparrow answers (tests/recorded/surveysparrowApi.js,
// sample data written by hand in the shape of SurveySparrow's API v3 documentation,
// not captured from a real account): check, discover, a first sync of every
// stream into a DuckDB warehouse (with one rate limit answer on the way), then
// a new response and a second sync.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createSurveySparrowApi, ORIGIN } = require('./recorded/surveysparrowApi');
const connector = require('../main');

const api = createSurveySparrowApi();

runRecordedApiSuite({
  name: 'SurveySparrow',
  type: 'source-surveysparrow',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config: { access_token: ' ss_recorded_token ' },
  badConfig: { access_token: 'wrong' },
  badMessage: /SurveySparrow refused the access token \(Invalid access token\)/,
  streams: ['surveys', 'responses', 'contacts'],
  first: { surveys: 2, responses: 231, contacts: 1 },
  // No changed-since filter, so every stream is read whole again.
  second: { surveys: 2, responses: 232, contacts: 1 },
  after: async ({ n, warehouse, requests }) => {
    assert.ok(requests.some((r) => r.path === '/v3/responses' && r.query.get('survey_id') === '11' && r.query.get('page') === '3'));
    assert.equal(await n('SELECT count(*) AS n FROM raw.responses'), 232);
    const [r] = await warehouse("SELECT survey_id AS s, state AS st, json_extract_string(answers, '$[0].answer') AS a FROM raw.responses WHERE id = 110005");
    assert.deepEqual({ ...r }, { s: 11n, st: 'COMPLETED', a: '5' });
  },
});
