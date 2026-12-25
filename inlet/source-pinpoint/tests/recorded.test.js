'use strict';
// End to end against recorded Pinpoint responses
// (tests/recorded/pinpointApi.js, sample data written by hand in the shape of
// Pinpoint's API reference, not captured from a real account): check,
// discover, a first sync of every stream into a DuckDB warehouse (with one
// rate limit answer on the way), then a new application and a second sync.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createPinpointApi, ORIGIN } = require('./recorded/pinpointApi');
const connector = require('../main');

const api = createPinpointApi();
const config = { subdomain: 'Acme.pinpointhq.com', api_key: ` ${api.key} ` };

runRecordedApiSuite({
  name: 'Pinpoint',
  type: 'source-pinpoint',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config,
  badConfig: { ...config, api_key: 'wrong' },
  badMessage: /Pinpoint refused the API key \(Invalid API key\)/,
  streams: ['jobs', 'applications', 'candidates', 'departments', 'locations'],
  first: { jobs: 9, applications: 230, candidates: 230, departments: 3, locations: 2 },
  second: { jobs: 9, applications: 231, candidates: 231, departments: 3, locations: 2 },
  after: async ({ n, warehouse, requests }) => {
    assert.ok(requests.some((r) => r.path === '/api/v1/applications' && r.query.get('page[number]') === '3'));
    assert.equal(await n("SELECT count(*) AS n FROM raw.applications WHERE status = 'hired'"), 57);
    const [r] = await warehouse('SELECT job_id::INTEGER AS j, candidate_id::INTEGER AS c, stage_name AS s FROM raw.applications WHERE id = 8007');
    assert.deepEqual(r, { j: 107, c: 5007, s: 'Hired' });
    const [d] = await warehouse('SELECT department_id::INTEGER AS d, workplace_type AS w FROM raw.jobs WHERE id = 104');
    assert.deepEqual(d, { d: 11, w: 'hybrid' });
  },
});
