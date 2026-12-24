'use strict';
// End to end against recorded Zenefits responses (tests/recorded/zenefitsApi.js,
// sample data written by hand in the shape of Zenefits' API reference, not
// captured from a real company): check, discover, a first sync of every
// stream into a DuckDB warehouse (with one rate limit answer on the way), then
// a new vacation request and an incremental sync.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createZenefitsApi, ORIGIN } = require('./recorded/zenefitsApi');
const connector = require('../main');

const api = createZenefitsApi();
const config = { api_token: ` ${api.token} ` };

runRecordedApiSuite({
  name: 'Zenefits',
  type: 'source-zenefits',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config,
  badConfig: { ...config, api_token: 'wrong' },
  badMessage: /Zenefits refused the API token \(Invalid token\)/,
  streams: ['people', 'employments', 'departments', 'locations', 'vacation_types', 'vacation_requests'],
  first: { people: 170, employments: 170, departments: 3, locations: 2, vacation_types: 2, vacation_requests: 100 },
  // Requests made in the week before the newest one read, and the new one.
  second: { people: 170, employments: 170, departments: 3, locations: 2, vacation_types: 2, vacation_requests: 9 },
  after: async ({ n, warehouse, requests }) => {
    assert.ok(requests.some((r) => r.path === '/core/people' && r.query.get('starting_after') === '799'));
    assert.equal(await n('SELECT count(*) AS n FROM raw.vacation_requests'), 101);
    const [r] = await warehouse("SELECT department_id AS d, location_id AS l, manager_id AS m FROM raw.people WHERE id = '705'");
    assert.deepEqual(r, { d: '42', l: '61', m: '700' });
  },
});
