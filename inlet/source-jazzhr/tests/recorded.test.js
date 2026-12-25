'use strict';
// End to end against recorded JazzHR responses
// (tests/recorded/jazzhrApi.js, sample data written by hand in the shape of
// JazzHR's API reference, not captured from a real account): check, discover,
// a first sync of every stream into a DuckDB warehouse (with one rate limit
// answer on the way), then a new applicant and hire and an incremental sync.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createJazzhrApi, ORIGIN } = require('./recorded/jazzhrApi');
const connector = require('../main');

const DAY = 86400000;
const api = createJazzhrApi();
const TODAY = Math.floor(Date.now() / DAY) * DAY;
const config = { api_key: ` ${api.key} `, start_date: new Date(TODAY - 60 * DAY).toISOString().slice(0, 10) };

runRecordedApiSuite({
  name: 'JazzHR',
  type: 'source-jazzhr',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config,
  badConfig: { ...config, api_key: 'wrong' },
  badMessage: /JazzHR refused the API key \(Invalid API key\)/,
  streams: ['jobs', 'applicants', 'hires', 'users', 'activities'],
  // Applicants of the last 60 days (three a day, the newest yesterday); 101
  // hires, the last page of one answered as a lone record.
  first: { jobs: 14, applicants: 180, hires: 101, users: 6, activities: 250 },
  // From a day before the newest apply date read: the three of each of the
  // last two days and today's new one.
  second: { jobs: 14, applicants: 7, hires: 102, users: 6, activities: 250 },
  after: async ({ n, warehouse, requests }) => {
    const a = requests.filter((r) => r.path.startsWith('/v1/applicants/'));
    assert.equal(a[0].path, `/v1/applicants/from_apply_date/${config.start_date}/page/1`);
    assert.equal(await n('SELECT count(*) AS n FROM raw.applicants'), 181);
    const [r] = await warehouse("SELECT job_id AS j, hired_time IS NOT NULL AS h FROM raw.hires WHERE applicant_id = 'prospect_100100'");
    assert.deepEqual(r, { j: 'job_20260002', h: true });
  },
});
