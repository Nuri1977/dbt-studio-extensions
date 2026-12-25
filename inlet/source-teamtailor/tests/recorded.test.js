'use strict';
// End to end against recorded Teamtailor responses (tests/recorded/teamtailorApi.js,
// sample data written by hand in the shape of Teamtailor's API reference, not
// captured from a real company): check, discover, a first sync of every
// stream into a DuckDB warehouse (with one rate limit answer on the way), then
// a new application and an incremental sync.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createTeamtailorApi, ORIGIN } = require('./recorded/teamtailorApi');
const connector = require('../main');

const DAY = 86400000;
const api = createTeamtailorApi();
const day = (t) => new Date(t).toISOString().slice(0, 10);
const config = { api_key: ` ${api.key} `, region: 'eu', start_date: day(Date.now() - 120 * DAY) };

runRecordedApiSuite({
  name: 'Teamtailor',
  type: 'source-teamtailor',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config,
  badConfig: { ...config, api_key: 'wrong' },
  badMessage: /Teamtailor \(api\.teamtailor\.com\) refused the API key \(Invalid API key\)/,
  streams: ['candidates', 'job_applications', 'jobs', 'stages', 'users', 'departments', 'locations'],
  // Changed on the last 120 days: one every 18 hours.
  first: { candidates: 120, job_applications: 120, jobs: 4, stages: 3, users: 3, departments: 2, locations: 1 },
  // Changed in the day before the newest one read, and the new one.
  second: { candidates: 3, job_applications: 3, jobs: 4, stages: 3, users: 3, departments: 2, locations: 1 },
  after: async ({ n, warehouse, requests }) => {
    const c = requests.filter((r) => r.path === '/v1/candidates');
    assert.equal(Date.parse(c[0].query.get('filter[updated-at][from]')), Date.parse(config.start_date));
    assert.ok(c.some((r) => r.query.get('page[number]') === '4'));
    assert.equal(await n('SELECT count(*) AS n FROM raw.candidates'), 121);
    const [r] = await warehouse("SELECT candidate_id AS c, job_id AS j, stage_id AS s FROM raw.job_applications WHERE id = '505'");
    assert.deepEqual(r, { c: '5', j: '1', s: '2' });
    const [j] = await warehouse("SELECT first_name AS f, tags::VARCHAR AS t FROM raw.candidates WHERE id = '3'");
    assert.deepEqual(j, { f: 'Cand3', t: '["senior"]' });
  },
});
