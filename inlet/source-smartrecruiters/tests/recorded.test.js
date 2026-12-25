'use strict';
// End to end against recorded SmartRecruiters responses
// (tests/recorded/smartrecruitersApi.js, sample data written by hand in the
// shape of SmartRecruiters' API reference, not captured from a real company):
// check, discover, a first sync of every stream into a DuckDB warehouse (with
// one rate limit answer on the way), then new data and an incremental sync.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createSmartrecruitersApi, ORIGIN } = require('./recorded/smartrecruitersApi');
const connector = require('../main');

const api = createSmartrecruitersApi();
const config = { api_key: ` ${api.key} `, start_date: '2025-01-01' };

runRecordedApiSuite({
  name: 'SmartRecruiters',
  type: 'source-smartrecruiters',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config,
  badConfig: { ...config, api_key: 'wrong' },
  badMessage: /SmartRecruiters refused the API key \(Invalid SmartToken\)/,
  streams: ['jobs', 'candidates', 'users'],
  // 438 of 450 candidates were updated on or after the start date, over five pages.
  first: { jobs: 150, candidates: 438, users: 12 },
  // The newest one read again, the five new ones and the one moved to an offer.
  second: { jobs: 150, candidates: 7, users: 12 },
  after: async ({ n, warehouse, requests }) => {
    assert.equal(await n('SELECT count(*) AS n FROM raw.candidates'), 443);
    const [c] = await warehouse("SELECT status, job_id, city FROM raw.candidates WHERE id = 'c0ffee00-0000-4000-8000-000000000100'");
    assert.deepEqual(c, { status: 'OFFER', job_id: 'job-100', city: 'Skopje' });
    const [j] = await warehouse("SELECT department, posting_status AS p, remote, ref_number AS r FROM raw.jobs WHERE id = 'job-35'");
    assert.deepEqual(j, { department: 'Finance', p: 'INTERNAL', remote: true, r: 'REF1035' });
    const cand = requests.filter((r) => r.path === '/candidates');
    assert.equal(cand[0].query.get('updatedAfter'), '2025-01-01T00:00:00.000Z');
    assert.ok(cand.every((r) => r.query.get('limit') === '100'));
    assert.ok(requests.filter((r) => r.path === '/jobs').some((r) => r.query.get('pageId')), 'follows nextPageId');
  },
});
