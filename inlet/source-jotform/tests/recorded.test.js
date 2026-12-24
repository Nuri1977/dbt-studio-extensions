'use strict';
// End to end against recorded Jotform responses (tests/recorded/jotformApi.js,
// sample data written by hand in the shape of Jotform's API documentation,
// not captured from a real account): check, discover, a first sync of every
// stream into a DuckDB warehouse (with one rate limit answer on the way),
// then new and edited submissions and an incremental sync. Needs
// INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createJotformApi, ORIGIN } = require('./recorded/jotformApi');
const connector = require('../main');

const api = createJotformApi();
// An EU account; the key pasted with spaces around it.
const config = { api_key: ` ${api.key} `, api_host: 'eu-api.jotform.com', start_date: '', read_edits: true, time_zone: 'America/New_York', lookback_minutes: 60 };

runRecordedApiSuite({
  name: 'Jotform',
  type: 'source-jotform',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config,
  badConfig: { ...config, api_key: 'wrong' },
  badMessage: /Jotform refused the API key/,
  streams: ['user', 'forms', 'questions', 'submissions', 'reports'],
  // The account; every form (deleted ones too); the questions of the 28
  // forms not deleted; every submission of those forms (Jotform leaves a
  // deleted form's out); every report.
  first: { user: 1, forms: 30, questions: 168, submissions: 2240, reports: 12 },
  // Submissions created within the hour before the newest one already read
  // (that one, again) and the four new ones, and the three edited since;
  // the rest read whole (a new report).
  second: { user: 1, forms: 30, questions: 168, submissions: 8, reports: 13 },
  after: async ({ n, warehouse, requests }) => {
    assert.ok(requests.every((r) => r.headers.apikey === api.key || r.headers.apikey === 'wrong'), 'the key on every request, trimmed');
    const subs = requests.filter((r) => r.path === '/v1/user/submissions');
    assert.deepEqual([...new Set(subs.slice(0, 4).map((r) => r.query.get('offset')))], ['0', '1000', '2000'], 'paged by offset, 1,000 at a time');
    assert.ok(subs.every((r) => r.query.get('limit') === '1000' && r.query.get('orderby') === 'created_at'));
    assert.equal(subs[0].query.get('filter'), null, 'no filter on a first sync without a start date');
    const later = subs.filter((r) => r.query.get('filter'));
    assert.deepEqual(later.map((r) => Object.keys(JSON.parse(r.query.get('filter')))[0]).sort(), ['created_at:gt', 'updated_at:gt']);
    assert.match(JSON.parse(later[0].query.get('filter'))[Object.keys(JSON.parse(later[0].query.get('filter')))[0]], /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/, 'Jotform local time in the filter');
    assert.equal(await n('SELECT count(*) AS n FROM raw.submissions'), 2244);
    const [s] = await warehouse("SELECT form_id, status, flag, answers->'3'->>'answer' AS email, typeof(created_at) AS ty FROM raw.submissions WHERE id = '6000000000000000017'");
    assert.deepEqual(s, { form_id: '250000000000017', status: 'ACTIVE', flag: true, email: 'person17@example.com', ty: 'TIMESTAMP WITH TIME ZONE' });
    assert.equal(await n('SELECT count(*) AS n FROM raw.submissions WHERE updated_at IS NOT NULL'), await n('SELECT count(*) AS n FROM raw.submissions WHERE changed_at > created_at'));
    const [f] = await warehouse("SELECT status, count::INTEGER AS c, favorite, created_at::VARCHAR AS created FROM raw.forms WHERE id = '250000000000004'");
    assert.deepEqual(f, { status: 'ENABLED', c: 80, favorite: true, created: '2024-06-19 00:00:00+00' });
    const [q] = await warehouse("SELECT name, type, required, properties->>'options' AS options FROM raw.questions WHERE form_id = '250000000000001' AND qid = '4'");
    assert.deepEqual(q, { name: 'topic', type: 'control_dropdown', required: false, options: 'Sales|Support|Other' });
  },
});
