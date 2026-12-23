'use strict';
// End to end against recorded Greenhouse Harvest v3 responses
// (tests/recorded/greenhouseApi.js, sample data written from Greenhouse's
// docs, not captured from a real account): sign-in with client credentials,
// check, discover, a first sync of every stream into a DuckDB warehouse (with
// one rate limit answer on the way), then new and changed data and an
// incremental sync. Needs INLET_DUCKDB_NODE_API (see
// ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createGreenhouseApi } = require('./recorded/greenhouseApi');
const connector = require('../main');

const api = createGreenhouseApi();
const config = { client_id: ` ${api.clientId} `, client_secret: api.clientSecret, user_id: 7, start_date: '2025-01-01', lookback_minutes: 10 };

const STREAMS = ['candidates', 'applications', 'jobs', 'job_posts', 'offers', 'interviews', 'scorecards', 'users', 'departments', 'offices'];

runRecordedApiSuite({
  name: 'Greenhouse',
  type: 'source-greenhouse',
  connector,
  api: { origins: { [api.origin]: api.handler, [api.tokenOrigin]: api.tokenHandler }, advance: api.advance },
  config,
  badConfig: { ...config, client_secret: 'wrong' },
  badMessage: /Greenhouse refused the sign-in: Client authentication failed\. Check the client ID and secret/,
  streams: STREAMS,
  // Candidates: the 1,200 changed since the start date; the 20 last changed
  // in 2024 are not asked for.
  first: { candidates: 1200, applications: 1300, jobs: 40, job_posts: 55, offers: 60, interviews: 300, scorecards: 260, users: 25, departments: 8, offices: 5 },
  // The new and changed records, and in each stream the record at the saved
  // cursor, read again (the filter is gte, from the cursor less the
  // 10 minute look-back).
  second: { candidates: 5, applications: 4, jobs: 2, job_posts: 1, offers: 3, interviews: 3, scorecards: 2, users: 2, departments: 1, offices: 1 },
  after: async ({ n, warehouse, requests }) => {
    assert.equal(await n('SELECT count(*) AS n FROM raw.candidates'), 1203);
    const [c] = await warehouse("SELECT primary_email, typeof(updated_at) AS ty, typeof(id) AS idty, created_at = TIMESTAMPTZ '2025-01-01 01:05:00+00' AS at, json_extract_string(custom_fields, '$.desired_salary.value') AS salary, json_array_length(phone_numbers) AS phones FROM raw.candidates WHERE id = 100001");
    assert.deepEqual({ ...c, phones: Number(c.phones) }, { primary_email: 'candidate1@example.com', ty: 'TIMESTAMP WITH TIME ZONE', idty: 'BIGINT', at: true, salary: '51000', phones: 1 });
    assert.equal((await warehouse('SELECT primary_email FROM raw.candidates WHERE id = 100010'))[0].primary_email, 'changed10@example.com');
    assert.equal(await n("SELECT count(*) AS n FROM raw.applications WHERE status = 'hired'"), 1);
    assert.equal(await n("SELECT count(*) AS n FROM raw.applications WHERE status = 'rejected' AND rejected_at IS NOT NULL"), 216);
    assert.equal((await warehouse('SELECT status FROM raw.jobs WHERE id = 3001'))[0].status, 'closed');
    const [o] = await warehouse("SELECT status, typeof(starts_on) AS ty, json_extract_string(custom_fields, '$.salary.value.amount') AS amount FROM raw.offers WHERE id = 5000");
    assert.deepEqual(o, { status: 'Accepted', ty: 'DATE', amount: '60000' });
    assert.equal(await n('SELECT count(*) AS n FROM raw.interviews WHERE starts_at IS NULL AND all_day_start_on IS NOT NULL'), 15);
    assert.equal((await warehouse('SELECT status FROM raw.scorecards WHERE id = 7013'))[0].status, 'complete');
    assert.equal(await n('SELECT count(*) AS n FROM raw.users WHERE deactivated'), 1);
    assert.equal(Number((await warehouse('SELECT parent_id FROM raw.departments WHERE id = 57'))[0].parent_id), 50);

    // Every token request acts as user 7 (the sub).
    assert.ok(api.tokens().length >= 1 && api.tokens().every((t) => t.sub === '7'));
    const lists = requests.filter((r) => r.path.startsWith('/v3/') && r.query.get('per_page') !== '1');
    const first = lists.filter((r) => !r.query.has('cursor'));
    const next = lists.filter((r) => r.query.has('cursor'));
    assert.ok(first.every((r) => r.query.get('per_page') === '500'), 'pages of 500');
    assert.ok(next.length >= 4, 'the Link header was followed');
    assert.ok(next.every((r) => [...r.query.keys()].length === 1), 'a cursor goes alone');
    const cand = first.filter((r) => r.path === '/v3/candidates');
    assert.equal(cand[0].query.get('updated_at'), 'gte|2025-01-01T00:00:00.000Z');
    const last = cand[cand.length - 1].query.get('updated_at');
    assert.match(last, /^gte\|\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/);
    assert.equal(Date.parse(last.slice(4)), Date.parse('2025-05-30T21:05:00Z') - 10 * 60 * 1000, 'the saved cursor less the look-back');
    const check = requests.filter((r) => r.path === '/v3/users' && r.query.get('per_page') === '1');
    assert.ok(check.length >= 1, 'Test source lists one user');
  },
});
