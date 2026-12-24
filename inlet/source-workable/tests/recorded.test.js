'use strict';
// End to end against recorded Workable responses
// (tests/recorded/workableApi.js, sample data written by hand in the shape of
// Workable's API reference, not captured from a real account): check, refused
// token, discover, a first sync of every stream into a DuckDB warehouse (with
// one rate limit answer on the way), then new and changed data and an
// incremental sync. Needs INLET_DUCKDB_NODE_API (see
// ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createWorkableApi } = require('./recorded/workableApi');
const connector = require('../main');

const api = createWorkableApi();
// The whole address pasted as the subdomain, the token with spaces around
// it, departments and requisitions switched on.
const config = { subdomain: 'https://acme.workable.com/backend', access_token: ` ${api.token} `, start_date: '2025-01-01', lookback_minutes: 10, include_job_activities: true, include_departments: true, include_requisitions: true };

runRecordedApiSuite({
  name: 'Workable',
  type: 'source-workable',
  connector,
  api: { origins: { [api.origin]: api.handler, [api.nextOrigin]: api.handler }, advance: api.advance },
  config,
  badConfig: { ...config, access_token: 'wrong' },
  badMessage: /Workable refused the access token \(Not authorized\)/,
  streams: ['jobs', 'candidates', 'job_activities', 'members', 'recruiters', 'stages', 'disqualification_reasons', 'events', 'departments', 'requisitions'],
  // Jobs and candidates updated since the start date (8 jobs and 30
  // candidates were last updated in 2024), the activities of those 32 jobs,
  // events from the start date (cancelled ones too), and every member (the
  // inactive ones too), recruiter, stage, reason, department and requisition.
  first: { jobs: 32, candidates: 420, job_activities: 160, members: 30, recruiters: 5, stages: 8, disqualification_reasons: 8, events: 50, departments: 6, requisitions: 20 },
  // Jobs: the two new and one changed, and the one at the saved cursor, read
  // again (the cursor less the 10 minute look-back); candidates: the four
  // new and three changed, and the one at the cursor; job activities: the
  // three new, and the one at the cursor (only those on or after it are
  // kept); the other streams again in full (a new event).
  second: { jobs: 4, candidates: 8, job_activities: 4, members: 30, recruiters: 5, stages: 8, disqualification_reasons: 8, events: 51, departments: 6, requisitions: 20 },
  after: async ({ n, warehouse, requests }) => {
    assert.ok(requests.every((r) => r.headers.authorization === `Bearer ${api.token}` || r.headers.authorization === 'Bearer wrong'), 'the trimmed token on every request, also on next pages');

    assert.equal(await n('SELECT count(*) AS n FROM raw.jobs'), 34);
    const [j] = await warehouse("SELECT shortcode, state, department, department_hierarchy->1->>'name' AS team, country_code, city, telecommuting, salary_from, salary_currency, typeof(updated_at) AS ty, updated_at = TIMESTAMPTZ '2025-01-10 00:00:00+00' AS at FROM raw.jobs WHERE id = '61884e9'");
    assert.deepEqual(j, { shortcode: 'JOB1A34', state: 'archived', department: 'Platform', team: 'Platform', country_code: 'MK', city: 'Skopje', telecommuting: false, salary_from: 44500, salary_currency: 'EUR', ty: 'TIMESTAMP WITH TIME ZONE', at: true });
    assert.equal((await warehouse("SELECT state FROM raw.jobs WHERE id = '61884f4'"))[0].state, 'closed', 'a changed job is updated');
    assert.deepEqual((await warehouse('SELECT state, count(*)::INTEGER AS n FROM raw.jobs GROUP BY state ORDER BY state')).map((r) => [r.state, r.n]), [['archived', 4], ['closed', 9], ['draft', 6], ['published', 15]]);

    assert.equal(await n('SELECT count(*) AS n FROM raw.candidates'), 424);
    const [c] = await warehouse("SELECT name, job_shortcode, job_title, stage, stage_kind, disqualified, disqualification_reason, sourced, resume_metadata->>'filetype' AS filetype FROM raw.candidates WHERE id = 'ce4da23'");
    assert.deepEqual(c, { name: 'Candidate 35', job_shortcode: 'JOB1A4E', job_title: 'Job 35', stage: 'Assessment', stage_kind: 'assessment', disqualified: true, disqualification_reason: 'Underqualified', sourced: true, filetype: 'pdf' });
    assert.equal((await warehouse("SELECT stage_kind FROM raw.candidates WHERE name = 'Candidate 200'"))[0].stage_kind, 'offer');
    assert.equal(await n("SELECT count(*) AS n FROM raw.candidates WHERE stage_kind = 'hired' AND hired_at IS NOT NULL"), 53);

    assert.equal(await n('SELECT count(*) AS n FROM raw.job_activities'), 163, 'the three new; the one at the cursor kept once');
    assert.equal(await n('SELECT count(DISTINCT id) AS n FROM raw.job_activities'), 163, 'a key made for each activity, which has no ID');
    const [a] = await warehouse("SELECT action, body, candidate_id, member_name, rating IS NULL AS no_rating FROM raw.job_activities WHERE job_shortcode = 'JOB1A33' AND action = 'comment'");
    assert.deepEqual(a, { action: 'comment', body: 'Looks good (8/2)', candidate_id: 'ce4da58', member_name: 'Member 10', no_rating: true });

    assert.equal(await n('SELECT count(*) AS n FROM raw.members WHERE NOT active'), 5, 'inactive members are read too');
    assert.equal((await warehouse("SELECT roles->>1 AS r FROM raw.members WHERE id = '13e0e00'"))[0].r, 'workable.superadmin');
    assert.deepEqual((await warehouse('SELECT slug, position::INTEGER AS position FROM raw.stages ORDER BY position LIMIT 2')).map((r) => [r.slug, r.position]), [['sourced', 0], ['applied', 1]]);
    assert.equal(await n('SELECT count(*) AS n FROM raw.disqualification_reasons WHERE candidate_withdrew'), 3, 'a bare array is read');
    assert.equal(await n('SELECT count(*) AS n FROM raw.events WHERE cancelled'), 5);
    const [e] = await warehouse("SELECT type, job_shortcode, candidate_id, conference_type, members->0->>'status' AS rsvp FROM raw.events WHERE id = 'e7e000a'");
    assert.deepEqual(e, { type: 'call', job_shortcode: 'JOB1A35', candidate_id: 'ce4da6e', conference_type: 'zoom_meeting', rsvp: 'accepted' });
    assert.equal((await warehouse("SELECT parent_id FROM raw.departments WHERE name = 'Sales'"))[0].parent_id, 'de93');
    const [rq] = await warehouse("SELECT code, state, job_id, typeof(plan_date) AS ty, salary_range_currency_iso, salary_amount, candidate_id FROM raw.requisitions WHERE code = 'REQ-104'");
    assert.deepEqual(rq, { code: 'REQ-104', state: 'filled', job_id: '61884e4', ty: 'DATE', salary_range_currency_iso: '978', salary_amount: 54000, candidate_id: 'ce4da04' });

    const cand = requests.filter((r) => r.path.endsWith('/candidates'));
    assert.equal(cand[0].query.get('updated_after'), String(Date.parse('2025-01-01T00:00:00Z') / 1000), 'from the start date, in Unix time');
    assert.equal(cand[0].query.get('limit'), '100');
    const next = cand.filter((r) => r.path.startsWith('/spi/v3/accounts/acme/'));
    assert.ok(next.length >= 4, 'paging.next was followed, on www.workable.com');
    assert.ok(next.every((r) => r.query.get('updated_after') === cand[0].query.get('updated_after') || r.query.get('updated_after') !== null), 'the filter goes on in the next link');
    const jobs = requests.filter((r) => r.path === '/spi/v3/jobs' && r.query.get('limit') === '100');
    assert.deepEqual([...new Set(jobs.map((r) => r.query.get('state')))], ['draft', 'published', 'closed', 'archived'], 'one read for each state');
    assert.ok(requests.filter((r) => r.path.endsWith('/members')).every((r) => r.query.get('status') === 'all'));
    const events = requests.filter((r) => r.path.endsWith('/events'));
    assert.ok(events.every((r) => r.query.get('include_cancelled') === 'true' && r.query.get('start_date') === '2025-01-01T00:00:00.000Z'));
  },
});
