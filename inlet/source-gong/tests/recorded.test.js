'use strict';
// End to end against recorded Gong responses (tests/recorded/gongApi.js,
// written by hand from Gong's API reference, not captured from a real
// company): check, discover, a first sync of every stream into a DuckDB
// warehouse (with one rate limit answer and Gong's 404 for empty windows on
// the way), then new and changed data and an incremental sync. Needs
// INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createGongApi, ORIGIN } = require('./recorded/gongApi');
const connector = require('../main');

const api = createGongApi();
// The base URL pasted with its /v2 path.
const config = { base_url: `${ORIGIN}/v2/`, access_key: api.accessKey, access_key_secret: api.secret, start_date: '2025-01-01', window_days: 30, lookback_days: 2, include_ai_scorecards: false };

runRecordedApiSuite({
  name: 'Gong',
  type: 'source-gong',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config,
  badConfig: { ...config, access_key_secret: 'wrong' },
  badMessage: /Gong refused the access key and secret \(Invalid credentials \(request req\d+\)\)/,
  streams: ['users', 'workspaces', 'calls', 'call_details', 'call_transcripts', 'scorecards', 'answered_scorecards', 'keyword_trackers', 'ai_trackers', 'user_activity_daily'],
  // 600 calls, one every 4 hours back from now (the windows before them
  // answer Gong's 404; 120 calls without a recording, so 480 transcripts); 125 scorecards
  // filled in by people (25 more by Gong AI are left out); 12 users with
  // activity in three 30-day windows (one row per user and day of a window).
  first: { users: 150, workspaces: 2, calls: 600, call_details: 600, call_transcripts: 480, scorecards: 4, answered_scorecards: 125, keyword_trackers: 6, ai_trackers: 3, user_activity_daily: 1080 },
  // Calls and details: the 13 in the two days before the newest, the late
  // one and three new. Transcripts (whose place is the end of the last
  // window): the recorded ones of the last two days (9 old, the late one and
  // two of the new).
  // Answered scorecards: the two in the days read again and two new manual
  // ones. Activity: two users in the window from two days before the last day.
  second: { users: 152, workspaces: 2, calls: 17, call_details: 17, call_transcripts: 12, scorecards: 4, answered_scorecards: 4, keyword_trackers: 6, ai_trackers: 3, user_activity_daily: 60 },
  after: async ({ n, warehouse, requests }) => {
    assert.equal(await n('SELECT count(*) AS n FROM raw.calls'), 604);
    const [c] = await warehouse("SELECT title, direction, system, duration::INTEGER AS duration, primary_user_id, workspace_id, is_private, typeof(started) AS ty FROM raw.calls WHERE id = '8000000000000000025'");
    assert.deepEqual(c, { title: 'Discovery call 25', direction: 'Outbound', system: 'Outreach', duration: 2100, primary_user_id: '7000000000000000025', workspace_id: '6000000000000000001', is_private: true, ty: 'TIMESTAMP WITH TIME ZONE' });
    assert.equal(await n("SELECT count(*) AS n FROM raw.calls WHERE id = '8000000000000000600'"), 1, 'the call processed late came with the days read again');
    const [d] = await warehouse("SELECT party_count::INTEGER AS party_count, brief, json_extract_string(parties, '$[1].affiliation') AS aff, json_extract_string(crm_context, '$[0].objects[0].objectType') AS obj, json_extract_string(call_outcome, '$.name') AS outcome, json_array_length(public_comments)::INTEGER AS comments FROM raw.call_details WHERE id = '8000000000000000012'");
    assert.deepEqual(d, { party_count: 3, brief: 'The customer asked about pricing on call 12.', aff: 'External', obj: 'Opportunity', outcome: 'Follow-up', comments: 1 });
    assert.equal(await n('SELECT count(*) AS n FROM raw.call_transcripts'), 483);
    assert.equal(await n("SELECT count(*) AS n FROM raw.call_transcripts WHERE call_id = '8000000000000000602'"), 0, 'a call without a recording has no transcript');
    const [t] = await warehouse("SELECT monologue_count::INTEGER AS monologue_count, json_extract_string(transcript, '$[1].sentences[0].text') AS text FROM raw.call_transcripts WHERE call_id = '8000000000000000001'");
    assert.deepEqual(t, { monologue_count: 2, text: 'What does it cost?' });
    assert.equal(await n('SELECT count(*) AS n FROM raw.answered_scorecards'), 127);
    assert.equal(await n("SELECT count(*) AS n FROM raw.answered_scorecards WHERE review_method = 'AUTOMATIC'"), 0, 'Gong AI answers are left out unless asked for');
    const [a] = await warehouse("SELECT scorecard_id, scorecard_name, call_id, reviewer_user_id, overall_score, json_extract_string(answers, '$[1].answerText') AS notes FROM raw.answered_scorecards WHERE answered_scorecard_id = '900000000000002'");
    assert.deepEqual(a, { scorecard_id: '684315292907540', scorecard_name: 'Discovery call', call_id: '800000000000002', reviewer_user_id: '700000000000102', overall_score: 3, notes: 'Good call 2' });
    const [s] = await warehouse("SELECT scorecard_name, review_method, question_count::INTEGER AS question_count, enabled FROM raw.scorecards WHERE scorecard_id = '684315292907541'");
    assert.deepEqual(s, { scorecard_name: 'Demo', review_method: 'MANUAL', question_count: 2, enabled: true });
    assert.equal((await warehouse("SELECT said_at_unit FROM raw.keyword_trackers WHERE tracker_name = 'Timeline'"))[0].said_at_unit, 'Minutes');
    assert.equal(await n('SELECT count(*) AS n FROM raw.user_activity_daily'), 1080 + 60 - 3, 'user 1 had rows for 2025-04-28 to 2025-04-30 already');
    const [u] = await warehouse("SELECT calls_as_host::INTEGER AS calls_as_host, calls_attended::INTEGER AS calls_attended, others_calls_listened_to::INTEGER AS others_calls_listened_to, json_array_length(call_ids->'$.callsAsHost')::INTEGER AS ids FROM raw.user_activity_daily WHERE user_id = '7000000000000000002' AND day = DATE '2025-02-11'");
    assert.deepEqual(u, { calls_as_host: 2, calls_attended: 3, others_calls_listened_to: 3, ids: 2 });
    assert.equal(await n("SELECT count(*) AS n FROM raw.user_activity_daily WHERE user_id = '7000000000000000012' AND calls_as_host > 0"), 2);

    const basic = `Basic ${Buffer.from(`${api.accessKey}:${api.secret}`).toString('base64')}`;
    assert.ok(requests.filter((r) => r.headers.authorization !== basic).length === 1, 'every request but the refused check is signed with the key');
    const list = requests.filter((r) => r.path === '/v2/calls');
    assert.ok(list.every((r) => /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(r.query.get('fromDateTime')) && /Z$/.test(r.query.get('toDateTime'))), 'calls are asked for by windows of start time, to the second');
    assert.equal(list[0].query.get('fromDateTime'), '2025-01-01T00:00:00Z');
    assert.ok(list.some((r) => r.query.get('cursor')), 'calls were paged with records.cursor');
    const details = requests.filter((r) => r.path === '/v2/calls/extensive');
    assert.ok(details.every((r) => r.body.contentSelector.context === 'Extended' && r.body.contentSelector.exposedFields.parties === true && !r.body.contentSelector.exposedFields.media), 'details ask for parties and content, never media URLs');
    assert.ok(details.some((r) => r.body.cursor) && details.every((r) => !('cursor' in r.body.filter)), 'the cursor goes beside the filter');
    const scored = requests.filter((r) => r.path === '/v2/stats/activity/scorecards');
    assert.equal(scored[0].body.filter.reviewFromDate, '2024-12-31');
    assert.ok(scored.every((r) => r.body.filter.reviewMethod === 'MANUAL'));
    const days = requests.filter((r) => r.path === '/v2/stats/activity/day-by-day');
    assert.deepEqual(days[0].body.filter, { fromDate: '2025-01-01', toDate: '2025-01-31' });
    assert.ok(days.every((r) => r.body.filter.toDate < new Date().toISOString().slice(0, 10)), 'toDate is never today or later');
  },
});
