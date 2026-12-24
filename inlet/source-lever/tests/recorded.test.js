'use strict';
// End to end against recorded Lever responses (tests/recorded/leverApi.js,
// sample data written by hand in the shape of Lever's API reference, not
// captured from a real account): check, refused key, discover, a first sync
// of every stream into a DuckDB warehouse (with one rate limit answer on the
// way), then new and changed data and an incremental sync. Needs
// INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createLeverApi } = require('./recorded/leverApi');
const connector = require('../main');

const api = createLeverApi();
// The key pasted with spaces around it.
const config = { api_key: ` ${api.apiKey} `, environment: 'production', start_date: '2025-01-01', lookback_minutes: 10, include_opportunity_details: true };

runRecordedApiSuite({
  name: 'Lever',
  type: 'source-lever',
  connector,
  api: { origins: { [api.origin]: api.handler }, advance: api.advance },
  config,
  badConfig: { ...config, api_key: 'wrong' },
  badMessage: /Lever \(production\) refused the API key \(Invalid API key\)/,
  streams: ['opportunities', 'postings', 'requisitions', 'users', 'stages', 'archive_reasons', 'sources', 'tags', 'offers', 'interviews', 'feedback'],
  // Opportunities updated since the start date (280 of 300; 20 were last
  // updated in 2024), and the offers (every fifth), interviews (two for every
  // third) and feedback (one for every third) of those 280; every posting,
  // requisition, user (deactivated ones too), stage, reason, source and tag.
  first: { opportunities: 280, postings: 45, requisitions: 30, users: 25, stages: 8, archive_reasons: 10, sources: 12, tags: 15, offers: 56, interviews: 186, feedback: 93 },
  // Opportunities: the three new and two changed ones, and the one at the
  // saved cursor, read again (updated_at_start is inclusive, from the cursor
  // less the 10 minute look-back); the other streams
  // again in full (a new posting, a new tag, and the offer of a new
  // opportunity; the details of the 283 opportunities from the start date).
  second: { opportunities: 6, postings: 46, requisitions: 30, users: 25, stages: 8, archive_reasons: 10, sources: 12, tags: 16, offers: 57, interviews: 186, feedback: 93 },
  after: async ({ n, warehouse, requests }) => {
    const auth = `Basic ${Buffer.from(`${api.apiKey}:`).toString('base64')}`;
    assert.ok(requests.filter((r) => r.headers.authorization !== `Basic ${Buffer.from('wrong:').toString('base64')}`).every((r) => r.headers.authorization === auth), 'the trimmed key as the Basic user name, with an empty password');

    assert.equal(await n('SELECT count(*) AS n FROM raw.opportunities'), 283);
    const [o] = await warehouse("SELECT name, contact, origin, confidentiality, emails->>0 AS email, json_array_length(stage_changes)::INTEGER AS changes, typeof(updated_at) AS ty, updated_at = TIMESTAMPTZ '2025-01-06 00:00:00+00' AS at, url FROM raw.opportunities WHERE id = '0bb00020-1111-4aaa-8bbb-000000000020'");
    assert.deepEqual(o, { name: 'Candidate 20', contact: 'c0c00020-1111-4aaa-8bbb-000000000020', origin: 'referred', confidentiality: 'non-confidential', email: 'candidate20@example.com', changes: 2, ty: 'TIMESTAMP WITH TIME ZONE', at: true, url: 'https://hire.lever.co/candidates/0bb00020-1111-4aaa-8bbb-000000000020' });
    assert.equal(await n('SELECT count(*) AS n FROM raw.opportunities WHERE archived_at IS NOT NULL AND archive_reason IS NOT NULL'), 41);
    assert.equal((await warehouse("SELECT stage FROM raw.opportunities WHERE name = 'Candidate 100'"))[0].stage, '5ea00007-1111-4aaa-8bbb-000000000007', 'a changed opportunity is updated');

    const [p] = await warehouse("SELECT text, state, team, commitment, salary_min, salary_currency, workplace_type, apply_url FROM raw.postings WHERE id = '90500003-1111-4aaa-8bbb-000000000003'");
    assert.deepEqual(p, { text: 'Job 3', state: 'closed', team: 'Platform', commitment: 'Full-time', salary_min: 60300, salary_currency: 'EUR', workplace_type: 'onsite', apply_url: 'https://jobs.lever.co/example/90500003-1111-4aaa-8bbb-000000000003/apply' });
    const [rq] = await warehouse("SELECT requisition_code, status, headcount_total::INTEGER AS total, compensation_band->>'currency' AS currency FROM raw.requisitions WHERE name = 'Requisition 2'");
    assert.deepEqual(rq, { requisition_code: 'REQ-102', status: 'onHold', total: 3, currency: 'EUR' });
    assert.equal(await n('SELECT count(*) AS n FROM raw.users WHERE deactivated_at IS NOT NULL'), 4, 'deactivated users are read too');
    assert.equal(await n("SELECT count(*) AS n FROM raw.archive_reasons WHERE type = 'hired'"), 1);
    assert.equal(Number((await warehouse("SELECT count FROM raw.sources WHERE text = 'LinkedIn'"))[0].count), 40);

    const [of] = await warehouse("SELECT opportunity_id, status, approved, fields->0->>'identifier' AS field FROM raw.offers WHERE opportunity_id = '0bb00025-1111-4aaa-8bbb-000000000025'");
    assert.deepEqual(of, { opportunity_id: '0bb00025-1111-4aaa-8bbb-000000000025', status: 'signed', approved: true, field: 'salary_amount' });
    assert.equal(await n('SELECT count(*) AS n FROM raw.interviews WHERE canceled_at IS NOT NULL'), 31);
    const [iv] = await warehouse("SELECT duration::INTEGER AS duration, timezone, interviewers->0->>'email' AS email, typeof(date) AS ty FROM raw.interviews WHERE opportunity_id = '0bb00021-1111-4aaa-8bbb-000000000021' AND location = 'Office'");
    assert.deepEqual(iv, { duration: 45, timezone: 'Europe/Skopje', email: 'user1@example.com', ty: 'TIMESTAMP WITH TIME ZONE' });
    assert.equal(await n('SELECT count(*) AS n FROM raw.feedback f JOIN raw.interviews i ON f.interview = i.id'), 93, 'each feedback form points at its interview');

    const opps = requests.filter((r) => r.path === '/v1/opportunities' && r.query.get('limit') === '100');
    assert.equal(opps[0].query.get('updated_at_start'), String(Date.parse('2025-01-01T00:00:00Z')), 'from the start date, in milliseconds');
    assert.ok(opps.some((r) => r.query.has('offset')), 'opportunities were paged with the next token');
    // The incremental read; the opportunities read again for the details of
    // each one start at the start date.
    const inc = opps.filter((r) => r.query.get('updated_at_start') !== String(Date.parse('2025-01-01T00:00:00Z')));
    assert.equal(inc.length, 1);
    assert.equal(Number(inc[0].query.get('updated_at_start')), Date.parse('2025-01-01T00:00:00Z') + 299 * 6 * 3600 * 1000 - 10 * 60 * 1000, 'the saved cursor less the look-back');
    assert.ok(requests.filter((r) => r.path === '/v1/users').every((r) => r.query.get('includeDeactivated') === 'true'));
    assert.ok(requests.filter((r) => /\/v1\/opportunities\/.+\/offers/.test(r.path)).length >= 563, 'offers asked for each opportunity');
  },
});
