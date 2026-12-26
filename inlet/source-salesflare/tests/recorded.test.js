'use strict';
// End to end against recorded Salesflare answers (tests/recorded/salesflareApi.js,
// sample data written by hand in the shape of Salesflare's API reference, not
// captured from a real team): check, discover, a first sync of every stream
// into a DuckDB warehouse (with one rate limit answer on the way), then a new
// tag and a second sync, which reads every stream whole again.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createSalesflareApi, ORIGIN } = require('./recorded/salesflareApi');
const connector = require('../main');

const api = createSalesflareApi();

runRecordedApiSuite({
  name: 'Salesflare',
  type: 'source-salesflare',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config: { api_key: ` ${api.token} ` },
  badConfig: { api_key: 'wrong' },
  badMessage: /Salesflare refused the API key \(Invalid API key\)/,
  streams: ['accounts', 'contacts', 'opportunities', 'tasks', 'users', 'pipelines', 'tags'],
  first: { accounts: 120, contacts: 30, opportunities: 10, tasks: 5, users: 1, pipelines: 1, tags: 1 },
  second: { accounts: 120, contacts: 30, opportunities: 10, tasks: 5, users: 1, pipelines: 1, tags: 2 },
  after: async ({ n, warehouse, requests }) => {
    assert.ok(requests.some((r) => r.path === '/accounts' && r.query.get('offset') === '100'));
    assert.equal(await n('SELECT count(*) AS n FROM raw.tags'), 2);
    const [o] = await warehouse('SELECT stage_id::INTEGER AS s, pipeline_id::INTEGER AS p, currency AS c FROM raw.opportunities WHERE id = 801');
    assert.deepEqual({ ...o }, { s: 41, p: 4, c: 'EUR' });
  },
});
