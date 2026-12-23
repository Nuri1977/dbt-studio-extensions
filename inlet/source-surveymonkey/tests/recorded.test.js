'use strict';
// End to end against recorded SurveyMonkey responses
// (tests/recorded/surveymonkeyApi.js, sample data written from SurveyMonkey's
// API reference, not captured from a real account): check, discover, a first
// sync of every stream into a DuckDB warehouse (with one rate limit answer on
// the way), then new and changed data and a second sync, incremental for
// survey responses. Needs INLET_DUCKDB_NODE_API (see
// ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createSurveyMonkeyApi } = require('./recorded/surveymonkeyApi');
const connector = require('../main');

const api = createSurveyMonkeyApi();
const config = { access_token: api.token, api_host: 'api.surveymonkey.com', start_date: '2025-01-01', lookback_minutes: 10 };

runRecordedApiSuite({
  name: 'SurveyMonkey',
  type: 'source-surveymonkey',
  connector,
  api: { origins: { 'https://api.surveymonkey.com': api.handler }, advance: api.advance },
  config,
  badConfig: { ...config, access_token: 'wrong' },
  badMessage: /SurveyMonkey refused the access token: The authorization token provided was invalid\./,
  streams: ['current_user', 'survey_folders', 'surveys', 'survey_questions', 'collectors', 'survey_responses', 'contact_lists', 'contacts'],
  // Responses: 730 changed since the start date in the ten surveys that have
  // any (survey 0's 20 from 2024 are not asked for; surveys 4 and 9 have
  // none and are not asked); 1,250 contacts on two pages of 1,000.
  first: { current_user: 1, survey_folders: 3, surveys: 12, survey_questions: 90, collectors: 16, survey_responses: 730, contact_lists: 4, contacts: 1250 },
  // Full refresh streams read everything again, with a new survey (six
  // questions, one collector), a new collector and three new contacts;
  // responses: five new, two finished, four in the new survey, and the one
  // at the saved cursor, read again by the look-back.
  second: { current_user: 1, survey_folders: 3, surveys: 13, survey_questions: 96, collectors: 18, survey_responses: 12, contact_lists: 4, contacts: 1253 },
  after: async ({ n, warehouse, requests }) => {
    assert.equal(api.limited(), 1, 'one 429 answer, waited out and retried');
    assert.equal(await n('SELECT count(*) AS n FROM raw.survey_responses'), 730 + 9, 'nine new responses, two changed in place');
    assert.equal(await n("SELECT count(*) AS n FROM raw.survey_responses WHERE response_status = 'partial'"), 73 - 2);
    const [f] = await warehouse(`SELECT response_status, total_time::INTEGER AS t, typeof(date_modified) AS ty, json_extract_string(pages, '$[0].questions[1].answers[0].text') AS answer, json_extract_string(custom_variables, '$.source') AS src FROM raw.survey_responses WHERE id = '11000050009'`);
    assert.deepEqual(f, { response_status: 'completed', t: 400, ty: 'TIMESTAMP WITH TIME ZONE', answer: 'Answer 9', src: null });
    const [s] = await warehouse(`SELECT title, response_count::INTEGER AS c, question_count::INTEGER AS q, date_created = TIMESTAMPTZ '2024-11-02T00:00:00Z' AS at FROM raw.surveys WHERE id = '${api.surveyId(0)}'`);
    assert.deepEqual(s, { title: 'Customer satisfaction', c: 40, q: 6, at: true });
    assert.equal(await n(`SELECT response_count AS n FROM raw.surveys WHERE id = '${api.surveyId(3)}'`), 55);
    const [q] = await warehouse(`SELECT page_position::INTEGER AS pp, page_title, position::INTEGER AS pos, family, heading, json_array_length(json_extract(answers, '$.choices'))::INTEGER AS choices FROM raw.survey_questions WHERE id = '600001010'`);
    assert.deepEqual(q, { pp: 2, page_title: 'Section 2', pos: 1, family: 'single_choice', heading: 'Question 2.1 of survey 1', choices: 3 });
    assert.equal(await n("SELECT count(*) AS n FROM raw.collectors WHERE type = 'email'"), 5);
    assert.equal(await n(`SELECT response_count AS n FROM raw.collectors WHERE survey_id = '${api.surveyId(1)}'`), 30);
    assert.equal((await warehouse("SELECT account_type FROM raw.current_user"))[0].account_type, 'enterprise');

    const path = (re) => requests.filter((x) => re.test(x.path));
    const bulk = path(/\/responses\/bulk$/);
    assert.ok(bulk.every((x) => x.query.get('per_page') === '100' && x.query.get('sort_by') === 'date_modified' && x.query.get('sort_order') === 'ASC'), 'pages of 100, oldest change first');
    assert.ok(!bulk.some((x) => x.path.includes(`/surveys/${api.surveyId(4)}/`) || x.path.includes(`/surveys/${api.surveyId(9)}/`)), 'surveys without responses are not asked');
    assert.ok(bulk.filter((x) => !x.query.has('page') || x.query.get('page') === '1').slice(0, 10).every((x) => x.query.get('start_modified_at') === '2025-01-01T00:00:00'), 'the start date, without an offset');
    assert.ok(bulk.some((x) => x.query.get('page') === '2'), 'responses were paged with links.next');
    const lastBulk = bulk[bulk.length - 1];
    assert.match(lastBulk.query.get('start_modified_at'), /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/);
    const surveys = path(/^\/v3\/surveys$/);
    assert.ok(surveys.every((x) => x.query.get('include').split(',').includes('response_count') && x.query.get('per_page') === '1000'));
    assert.ok(path(/\/collectors$/).every((x) => x.query.get('include') === 'type,status,response_count,date_created,date_modified,url'));
    assert.equal(path(/^\/v3\/contacts$/).filter((x) => x.query.get('page') === '2').length, 2, 'contacts paged on both syncs');
    assert.equal(path(/\/details$/).length, 12 + 13 + 1, 'one details request per survey and sync, and the one answered with the 429, sent again');
    assert.equal(new Set(path(/\/details$/).map((x) => x.path)).size, 13);
  },
});
