'use strict';
// End to end against recorded Google Forms and Google Drive responses
// (tests/recorded/googleFormsApi.js, written by hand from Google's API
// references, not captured from a real account): check (with a service
// account key), a key Google refuses, discover, a first sync of the five
// forms Drive lists (pages of four files; responses in pages of 500, sent
// after the start date) into a DuckDB warehouse (with one rate limit answer
// on the way), then five new survey responses, an edited quiz response and a
// new form, and an incremental sync. Needs INLET_DUCKDB_NODE_API (see
// ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createGoogleFormsApi } = require('./recorded/googleFormsApi');
const connector = require('../main');

const api = createGoogleFormsApi();
const DAY = 86400000;
const startDate = new Date(api.BASE - 10 * DAY).toISOString().slice(0, 10);
const config = { credentials: { auth_type: 'service_account', service_account_key: api.serviceAccountKey }, start_date: startDate, lookback_minutes: 5 };
const [survey, quiz, registration, empty, pulse] = api.formIds();

runRecordedApiSuite({
  name: 'Google Forms',
  type: 'source-google-forms',
  connector,
  api: {
    origins: { 'https://forms.googleapis.com': api.formsHandler, 'https://www.googleapis.com': api.driveHandler, 'https://oauth2.googleapis.com': api.tokenHandler },
    advance: api.advance,
  },
  config,
  badConfig: { ...config, credentials: { auth_type: 'service_account', service_account_key: api.otherServiceAccountKey() } },
  badMessage: /Google refused the service account key: Invalid JWT Signature/,
  streams: ['form_files', 'forms', 'items', 'questions', 'responses', 'answers'],
  // Five forms (not the one in the trash, not the spreadsheet); 20 items
  // and 18 questions (a grid of three rows counts three); the responses
  // last sent after the start date, ten days back: 714 survey, 474 quiz, 40
  // registration and 118 pulse responses.
  first: { form_files: 5, forms: 5, items: 20, questions: 18, responses: 1346, answers: 4776 },
  // The forms are read whole (one new). Responses since five minutes before
  // the newest one read: that one again, five new survey responses, the
  // edited quiz response, and every response of the new form (made after
  // the saved cursor, so read without a filter).
  second: { form_files: 6, forms: 6, items: 22, questions: 20, responses: 10, answers: 32 },
  after: async ({ n, warehouse, requests }) => {
    assert.equal(await n('SELECT count(*) AS n FROM raw.responses'), 1346 + 8);
    assert.equal(await n(`SELECT count(*) AS n FROM raw.responses WHERE form_id = '${empty}'`), 0);
    const [f] = await warehouse(`SELECT title, is_quiz, email_collection_type, is_published, is_accepting_responses, question_count::INTEGER AS q, item_count::INTEGER AS i FROM raw.forms WHERE form_id = '${quiz}'`);
    assert.deepEqual(f, { title: 'Product quiz', is_quiz: true, email_collection_type: 'VERIFIED', is_published: true, is_accepting_responses: true, q: 3, i: 4 });
    const [legacy] = await warehouse(`SELECT is_quiz, is_published, email_collection_type FROM raw.forms WHERE form_id = '${empty}'`);
    assert.deepEqual(legacy, { is_quiz: false, is_published: null, email_collection_type: null });
    const [file] = await warehouse(`SELECT name, owner_email, web_view_link, drive_id, typeof(created_time) AS ty FROM raw.form_files WHERE id = '${pulse}'`);
    assert.deepEqual(file, { name: 'Team pulse', owner_email: 'owner5@example.com', web_view_link: `https://docs.google.com/forms/d/${pulse}/edit`, drive_id: '0recordedSharedDrive', ty: 'TIMESTAMP WITH TIME ZONE' });
    const grid = await warehouse(`SELECT title, question_type, "row"::INTEGER AS r, json_array_length(options)::INTEGER AS o FROM raw.questions WHERE form_id = '${pulse}' AND row_title IS NOT NULL ORDER BY "row"`);
    assert.deepEqual(grid.map((g) => g.title), ['This week [Workload]', 'This week [Team spirit]', 'This week [Tools]']);
    assert.ok(grid.every((g) => g.question_type === 'GRID_RADIO' && g.o === 5));
    const [graded] = await warehouse(`SELECT point_value::INTEGER AS p, correct_answers->>'$[1]' AS second FROM raw.questions WHERE form_id = '${quiz}' AND question_type = 'CHECKBOX'`);
    assert.deepEqual(graded, { p: 3, second: 'Parquet' });
    assert.equal(await n("SELECT count(*) AS n FROM raw.questions WHERE question_type = 'CHECKBOX' AND (options->>'$[3]') = '__other_option__'"), 1);
    assert.equal(await n("SELECT count(*) AS n FROM raw.items WHERE kind = 'pageBreakItem'"), 1);
    // The edited quiz response is kept once, with its new time and score.
    const edited = api.responses(quiz)[3];
    const [r] = await warehouse(`SELECT last_submitted_time > create_time AS later, total_score::DOUBLE AS score, respondent_email FROM raw.responses WHERE response_id = '${edited.responseId}'`);
    assert.deepEqual(r, { later: true, score: edited.totalScore, respondent_email: 'respondent4@example.com' });
    assert.equal(await n(`SELECT count(*) AS n FROM raw.answers WHERE form_id = '${quiz}' AND correct IS NOT NULL AND score IS NOT NULL`), await n(`SELECT count(*) AS n FROM raw.answers WHERE form_id = '${quiz}'`));
    const [upload] = await warehouse(`SELECT value, value_count::INTEGER AS c, file_uploads->>'$[1].mimeType' AS second FROM raw.answers WHERE form_id = '${registration}' AND value_count = 2 LIMIT 1`);
    assert.deepEqual([upload.value.startsWith('ticket-'), upload.c, upload.second], [true, 2, 'image/png']);
    const [many] = await warehouse(`SELECT json_array_length("values")::INTEGER AS c FROM raw.answers WHERE form_id = '${survey}' AND value_count = 3 LIMIT 1`);
    assert.equal(many.c, 3);

    const drive = requests.filter((q) => q.path === '/drive/v3/files');
    assert.ok(drive.every((q) => q.query.get('q') === "mimeType = 'application/vnd.google-apps.form' and trashed = false" && q.query.get('supportsAllDrives') === 'true' && q.query.get('includeItemsFromAllDrives') === 'true'));
    assert.ok(drive.some((q) => q.query.get('pageToken')), 'Drive was paged');
    assert.ok(drive.filter((q) => q.query.get('pageSize') === '1000').every((q) => q.query.get('fields').startsWith('nextPageToken,incompleteSearch,files(id,name,mimeType,createdTime')));
    const listed = requests.filter((q) => q.path.endsWith('/responses'));
    const first = listed.filter((q) => q.path === `/v1/forms/${survey}/responses`);
    assert.equal(first[0].query.get('filter'), `timestamp > ${startDate}T00:00:00.000Z`);
    assert.ok(first.filter((q) => q.query.get('pageToken')).length >= 2, 'the survey responses were paged');
    assert.ok(listed.every((q) => q.query.get('pageSize') === '5000'));
    assert.ok(listed.some((q) => q.path === '/v1/forms/1recordedFormRsvp00000000000000000000000006/responses' && !q.query.get('filter')), 'a form made after the cursor is read whole');
    const last = listed.filter((q) => q.path === `/v1/forms/${survey}/responses`).pop();
    assert.ok(Math.abs(Date.parse(last.query.get('filter').slice(12)) - (api.BASE - 2 * 3600000 - 5 * 60000)) < 1000, 'the incremental filter starts five minutes before the newest response');
  },
});
