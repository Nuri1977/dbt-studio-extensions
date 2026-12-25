'use strict';
// End to end against recorded Survicate answers (tests/recorded/survicateApi.js,
// sample data written by hand in the shape of Survicate's Data Export API
// reference, not captured from a real workspace): check, discover, a first
// sync of every stream into a DuckDB warehouse (with one rate limit answer on
// the way), then a new response and a second sync.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createSurvicateApi, ORIGIN } = require('./recorded/survicateApi');
const connector = require('../main');

const api = createSurvicateApi();

runRecordedApiSuite({
  name: 'Survicate',
  type: 'source-survicate',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config: { api_key: ` ${api.key} ` },
  badConfig: { api_key: 'wrong' },
  badMessage: /Survicate refused the API key \(Invalid API key\)/,
  streams: ['surveys', 'questions', 'responses'],
  first: { surveys: 2, questions: 3, responses: 160 },
  // Surveys and questions whole; responses from an hour before the last one of
  // each survey, to the second (the last of each survey, and the new one).
  second: { surveys: 2, questions: 3, responses: 3 },
  after: async ({ n, warehouse, requests }) => {
    assert.ok(requests.some((r) => r.path === '/v2/surveys/a1b2c3d4e5f60718/responses' && r.query.get('offset') === '100'));
    assert.equal(await n('SELECT count(*) AS n FROM raw.responses'), 161);
    const [r] = await warehouse("SELECT survey_id AS s, respondent_uuid AS u, answers AS a FROM raw.responses WHERE uuid = 'a1b2-r-7'");
    assert.deepEqual({ s: r.s, u: r.u, a: JSON.parse(r.a)[0].answer.content }, { s: 'a1b2c3d4e5f60718', u: 'resp-7', a: 'Search' });
    const [q] = await warehouse("SELECT fields AS f FROM raw.questions WHERE survey_id = 'a1b2c3d4e5f60718' AND id = 372626");
    assert.equal(JSON.parse(q.f)[0].type, 'email');
  },
});
