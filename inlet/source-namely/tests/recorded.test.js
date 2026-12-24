'use strict';
// End to end against recorded Namely responses (tests/recorded/namelyApi.js,
// sample data written by hand in the shape of Namely's API reference, not
// captured from a real company): check, discover, a first sync of every
// stream into a DuckDB warehouse (with one rate limit answer on the way), then
// a changed and a new profile and an incremental sync.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createNamelyApi, ORIGIN } = require('./recorded/namelyApi');
const connector = require('../main');

const api = createNamelyApi();
const config = { company: ' https://ACME.namely.com/people ', access_token: ` ${api.token} ` };

runRecordedApiSuite({
  name: 'Namely',
  type: 'source-namely',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config,
  badConfig: { ...config, access_token: 'wrong' },
  badMessage: /Namely \(acme\.namely\.com\) refused the access token \(Unauthorized\)/,
  streams: ['profiles', 'groups', 'group_types', 'job_titles'],
  first: { profiles: 110, groups: 8, group_types: 2, job_titles: 3 },
  // Profiles changed since a day before the newest change read: the two
  // newest, the one changed today and the new one.
  second: { profiles: 4, groups: 8, group_types: 2, job_titles: 3 },
  after: async ({ n, warehouse, requests }) => {
    assert.ok(requests.some((r) => r.path === '/api/v1/profiles' && r.query.get('page') === '3'));
    assert.equal(await n('SELECT count(*) AS n FROM raw.profiles'), 111);
    const [r] = await warehouse("SELECT reports_to_id AS m, job_title AS t FROM raw.profiles WHERE id = 'pr-4'");
    assert.deepEqual(r, { m: 'pr-0', t: 'Title 1' });
  },
});
