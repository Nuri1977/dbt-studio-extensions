'use strict';
// End to end against recorded Qualtrics responses
// (tests/recorded/qualtricsApi.js, sample data written by hand in the shape
// of Qualtrics' API reference, not captured from a real account): check,
// discover, a first sync of every stream into a DuckDB warehouse (response
// export jobs, polled and their zip files read, with one rate limit answer
// on the way), then new and changed data and an incremental sync. Needs
// INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createQualtricsApi, ORIGIN } = require('./recorded/qualtricsApi');
const hooks = require('../hooks');
const connector = require('../main');

hooks.setWaits({ poll: [0], every: 0 });
const api = createQualtricsApi();
// The datacenter typed as a host with its address; every stream on.
const config = { datacenter: 'https://FRA1.qualtrics.com/', credentials: { auth_type: 'api_token', api_token: ` ${api.token} ` }, start_date: '2025-01-01', survey_ids: '', lookback_minutes: 5, include_users_and_groups: true, include_directory: true };

runRecordedApiSuite({
  name: 'Qualtrics',
  type: 'source-qualtrics',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config,
  badConfig: { ...config, credentials: { auth_type: 'api_token', api_token: 'wrong' } },
  badMessage: /Qualtrics \(fra1\.qualtrics\.com\) refused the sign-in \(Authentication failed\.\)/,
  streams: ['surveys', 'survey_questions', 'responses', 'distributions', 'users', 'groups', 'directories', 'mailing_lists', 'contacts'],
  // 105 surveys over two pages, 8 questions each, the 600 responses of each
  // of the five surveys that have any (one export job per survey), the two
  // distributions of each of the first ten surveys, users, groups, the
  // directory, its mailing lists and its contacts over three pages.
  first: { surveys: 105, survey_questions: 840, responses: 3000, distributions: 20, users: 30, groups: 4, directories: 1, mailing_lists: 3, contacts: 250 },
  // Responses: in each survey the newest one already read, again (5 minutes
  // read again), the five new ones of survey 0 and the two edited ones of
  // survey 1. The rest read whole (a new survey and contact).
  second: { surveys: 106, survey_questions: 848, responses: 12, distributions: 20, users: 30, groups: 4, directories: 1, mailing_lists: 3, contacts: 251 },
  after: async ({ n, warehouse, requests }) => {
    assert.ok(requests.filter((r) => r.path !== '/oauth2/token').every((r) => r.headers['x-api-token'] === api.token || r.headers['x-api-token'] === 'wrong'), 'the token on every request, trimmed');
    const jobs = requests.filter((r) => r.method === 'POST' && /export-responses$/.test(r.path));
    assert.equal(jobs.length, 105 + 106, 'one export job per survey and sync');
    assert.ok(jobs.every((r) => r.body.format === 'json' && r.body.compress === true && r.body.sortByLastModifiedDate === true && /Z$/.test(r.body.endDate)));
    assert.equal(jobs[0].body.startDate, '2025-01-01T00:00:00Z', 'the start date on the first sync');
    assert.ok(requests.some((r) => /\/file$/.test(r.path)), 'the export files were downloaded');
    assert.ok(requests.filter((r) => r.path === '/API/v3/surveys').some((r) => r.query.get('offset') === '100'), 'surveys followed nextPage');
    assert.equal(await n('SELECT count(*) AS n FROM raw.responses'), 3005);
    const [r] = await warehouse("SELECT survey_id, finished, progress::INTEGER AS progress, location_latitude, recipient_email, values->>'QID2_TEXT' AS comment, labels->>'QID1' AS label, typeof(last_modified_date) AS ty FROM raw.responses WHERE response_id = 'R_0x00018'");
    assert.deepEqual(r, { survey_id: 'SV_0000abcdefghij', finished: false, progress: 60, location_latitude: 50.1109, recipient_email: 'person18@example.com', comment: 'Comment 18', label: 'Good', ty: 'TIMESTAMP WITH TIME ZONE' });
    const [q] = await warehouse("SELECT question_type, data_export_tag, choices->'1'->>'Display' AS yes FROM raw.survey_questions WHERE survey_id = 'SV_0003abcdefghij' AND question_id = 'QID1'");
    assert.deepEqual(q, { question_type: 'MC', data_export_tag: 'Q1', yes: 'Yes' });
    const [d] = await warehouse("SELECT survey_id, request_type, subject, (stats->>'sent')::INTEGER AS sent FROM raw.distributions WHERE id = 'EMD_3x0'");
    assert.deepEqual(d, { survey_id: 'SV_0003abcdefghij', request_type: 'Invite', subject: 'Tell us, 3', sent: 100 });
    assert.equal(await n('SELECT count(*) AS n FROM raw.contacts WHERE unsubscribed'), 10);
  },
});
