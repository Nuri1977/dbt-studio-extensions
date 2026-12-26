'use strict';
// End to end against recorded Capsule CRM answers (tests/recorded/capsuleApi.js,
// sample data written by hand in the shape of Capsule's API documentation, not
// captured from a real account): check, discover, a first sync of every stream
// into a DuckDB warehouse (with one rate limit answer on the way), then a new
// party and a second sync.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createCapsuleApi, ORIGIN } = require('./recorded/capsuleApi');
const connector = require('../main');

const api = createCapsuleApi();

runRecordedApiSuite({
  name: 'Capsule CRM',
  type: 'source-capsule-crm',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config: { api_token: ` ${api.token} ` },
  badConfig: { api_token: 'wrong' },
  badMessage: /Capsule refused the API token \(Bad credentials\)/,
  streams: ['parties', 'opportunities', 'projects', 'tasks', 'users', 'pipelines', 'milestones'],
  first: { parties: 130, opportunities: 20, projects: 10, tasks: 15, users: 3, pipelines: 1, milestones: 3 },
  // Parties, opportunities and projects changed after an hour before the last
  // one read (the last one of each again, and the new party); the rest whole.
  second: { parties: 2, opportunities: 1, projects: 1, tasks: 15, users: 3, pipelines: 1, milestones: 3 },
  after: async ({ n, warehouse, requests }) => {
    assert.ok(requests.some((r) => r.path === '/api/v2/parties' && r.query.get('page') === '2'));
    assert.equal(await n('SELECT count(*) AS n FROM raw.parties'), 131);
    const [p] = await warehouse("SELECT organisation_id::INTEGER AS o, owner_id::INTEGER AS w, json_extract_string(email_addresses, '$[0].address') AS e FROM raw.parties WHERE id = 101");
    assert.deepEqual({ ...p }, { o: 100, w: 1, e: 'ada1@example.com' });
  },
});
