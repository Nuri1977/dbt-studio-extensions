'use strict';
// End to end against recorded Productive answers (tests/recorded/productiveApi.js,
// sample data written by hand in the shape of Productive's API documentation,
// not captured from a real organization): check, discover, a first sync of
// every stream into a DuckDB warehouse (with one rate limit answer on the
// way), then a new time entry and a second sync, which reads every stream
// whole again.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createProductiveApi, ORIGIN } = require('./recorded/productiveApi');
const connector = require('../main');

const api = createProductiveApi();

runRecordedApiSuite({
  name: 'Productive',
  type: 'source-productive',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config: { organization_id: ` ${api.org} `, api_token: ` ${api.token} ` },
  badConfig: { organization_id: api.org, api_token: 'wrong' },
  badMessage: /Productive refused the API token \(Invalid token\)/,
  streams: ['projects', 'people', 'companies', 'deals', 'tasks', 'time_entries'],
  first: { projects: 8, people: 15, companies: 4, deals: 6, tasks: 25, time_entries: 250 },
  second: { projects: 8, people: 15, companies: 4, deals: 6, tasks: 25, time_entries: 251 },
  after: async ({ n, warehouse, requests }) => {
    assert.ok(requests.some((r) => r.path === '/api/v2/time_entries' && r.query.get('page[number]') === '2' && r.query.get('filter[after]') === '2000-01-01'));
    assert.equal(await n('SELECT count(*) AS n FROM raw.time_entries'), 251);
    const [p] = await warehouse("SELECT name, company_id AS c, project_manager_id AS m FROM raw.projects WHERE id = '101'");
    assert.deepEqual({ ...p }, { name: 'Project 1', c: '301', m: '200' });
  },
});
