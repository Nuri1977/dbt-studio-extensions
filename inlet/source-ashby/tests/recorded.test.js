'use strict';
// End to end against recorded Ashby responses (tests/recorded/ashbyApi.js,
// sample data written by hand in the shape of Ashby's API reference, not
// captured from a real account): check, discover, a first sync of every
// stream into a DuckDB warehouse (with one rate limit answer on the way), then
// a new application and an incremental sync.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createAshbyApi, ORIGIN } = require('./recorded/ashbyApi');
const connector = require('../main');

const DAY = 86400000;
const api = createAshbyApi();
const day = (t) => new Date(t).toISOString().slice(0, 10);
const config = { api_key: ` ${api.key} `, start_date: day(Date.now() - 100 * DAY) };

runRecordedApiSuite({
  name: 'Ashby',
  type: 'source-ashby',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config,
  badConfig: { ...config, api_key: 'wrong' },
  badMessage: /Ashby refused the API key \(invalid_api_key\)/,
  streams: ['candidates', 'applications', 'jobs', 'offers', 'users', 'departments', 'locations', 'sources'],
  first: { candidates: 180, applications: 180, jobs: 6, offers: 12, users: 5, departments: 3, locations: 2, sources: 4 },
  // Made after a day before the newest one read: the two of that day and the new one.
  second: { candidates: 181, applications: 3, jobs: 6, offers: 12, users: 5, departments: 3, locations: 2, sources: 4 },
  after: async ({ n, warehouse, requests }) => {
    const apps = requests.filter((r) => r.path === '/application.list');
    assert.equal(apps[0].body.createdAfter, Date.parse(config.start_date));
    assert.ok(apps.some((r) => r.body.cursor === 'c100'));
    assert.equal(await n('SELECT count(*) AS n FROM raw.applications'), 181);
    const [r] = await warehouse("SELECT candidate_id AS c, archive_reason AS a, job_title AS j FROM raw.applications WHERE id = 'app-2'");
    assert.deepEqual(r, { c: 'cand-2', a: 'Not a fit', j: 'Designer' });
    const [o] = await warehouse("SELECT salary::VARCHAR LIKE '%USD%' AS s FROM raw.offers WHERE id = 'offer-0'");
    assert.equal(o.s, true);
  },
});
