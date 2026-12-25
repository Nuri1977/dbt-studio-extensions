'use strict';
// End to end against recorded Gladly responses (tests/recorded/gladlyApi.js,
// sample data written by hand in the shape of Gladly's API reference, not
// captured from a real organization): check, discover, a first sync of every
// stream into a DuckDB warehouse (with one rate limit answer on the way), then
// new data and a second sync. Needs INLET_DUCKDB_NODE_API (see
// ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createGladlyApi, ORIGIN } = require('./recorded/gladlyApi');
const connector = require('../main');

const api = createGladlyApi();

runRecordedApiSuite({
  name: 'Gladly',
  type: 'source-gladly',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config: { organization: ' ACME ', email: api.email, api_token: ` ${api.token} ` },
  badConfig: { organization: 'https://acme.gladly.com/', email: api.email, api_token: 'wrong' },
  badMessage: /Gladly \(acme\.gladly\.com\) refused the sign-in \(Invalid credentials\)/,
  streams: ['agents', 'teams', 'inboxes', 'topics', 'export_jobs'],
  first: { agents: 35, teams: 5, inboxes: 4, topics: 22, export_jobs: 14 },
  second: { agents: 36, teams: 5, inboxes: 4, topics: 22, export_jobs: 14 },
  after: async ({ n, warehouse }) => {
    const [j] = await warehouse("SELECT status, type, strftime(window_start, '%Y-%m-%d') AS s, files->>'$[1]' AS f FROM raw.export_jobs WHERE id = 'job2'");
    assert.deepEqual(j, { status: 'COMPLETED', type: 'CONVERSATIONS', s: '2025-01-03', f: 'customers.jsonl' });
    assert.equal(await n("SELECT count(*) AS n FROM raw.export_jobs WHERE status = 'IN_PROGRESS'"), 0);
    assert.equal(await n("SELECT count(*) AS n FROM raw.topics WHERE parent_id = 'tp1'"), 3);
    assert.equal(await n("SELECT json_array_length(agent_ids) AS n FROM raw.teams WHERE id = 'tm0'"), 7);
    assert.equal(await n("SELECT count(*) AS n FROM raw.agents WHERE email = 'agent35@acme.example.com'"), 1);
  },
});
