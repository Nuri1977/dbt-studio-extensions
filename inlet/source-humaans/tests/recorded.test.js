'use strict';
// End to end against recorded Humaans answers (tests/recorded/humaansApi.js,
// sample data written by hand in the shape of Humaans's API reference, not
// captured from a real workspace): check, discover, a first sync of every
// stream into a DuckDB warehouse (with one rate limit answer on the way), then
// a new person and a second sync.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createHumaansApi, ORIGIN } = require('./recorded/humaansApi');
const connector = require('../main');

const api = createHumaansApi();

runRecordedApiSuite({
  name: 'Humaans',
  type: 'source-humaans',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config: { api_token: ` ${api.token} ` },
  badConfig: { api_token: 'wrong' },
  badMessage: /Humaans refused the access token \(Invalid access token\)/,
  streams: ['people', 'job_roles', 'time_away', 'locations', 'companies'],
  first: { people: 260, job_roles: 260, time_away: 12, locations: 1, companies: 1 },
  // No changed-since filter, so every stream is read whole again.
  second: { people: 261, job_roles: 261, time_away: 12, locations: 1, companies: 1 },
  after: async ({ n, warehouse, requests }) => {
    assert.ok(requests.some((r) => r.path === '/api/people' && r.query.get('$skip') === '250'));
    assert.equal(await n('SELECT count(*) AS n FROM raw.people'), 261);
    const [p] = await warehouse("SELECT status, employment_end_date IS NOT NULL AS left_, location_id AS l FROM raw.people WHERE id = 'pe20'");
    assert.deepEqual(p, { status: 'offboarded', left_: true, l: 'lo1' });
    assert.equal(await n("SELECT days::DOUBLE AS n FROM raw.time_away WHERE id = 'ta3'"), 2.5);
  },
});
