'use strict';
// End to end against recorded Manatal responses
// (tests/recorded/manatalApi.js, sample data written by hand in the shape of
// Manatal's Open API reference, not captured from a real account): check,
// discover, a first sync of every stream into a DuckDB warehouse (with one
// rate limit answer on the way), then a new match and a second sync.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createManatalApi, ORIGIN } = require('./recorded/manatalApi');
const connector = require('../main');

const api = createManatalApi();
const config = { api_key: ` ${api.key} ` };

runRecordedApiSuite({
  name: 'Manatal',
  type: 'source-manatal',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config,
  badConfig: { ...config, api_key: 'wrong' },
  badMessage: /Manatal refused the API key \(Invalid token\.\)/,
  streams: ['candidates', 'jobs', 'matches', 'organizations', 'contacts'],
  first: { candidates: 245, jobs: 12, matches: 245, organizations: 7, contacts: 10 },
  second: { candidates: 246, jobs: 12, matches: 246, organizations: 7, contacts: 10 },
  after: async ({ n, warehouse, requests }) => {
    assert.ok(requests.some((r) => r.path === '/open/v3/candidates/' && r.query.get('page') === '3' && r.query.get('page_size') === '100'));
    assert.equal(await n('SELECT count(*) AS n FROM raw.matches WHERE NOT is_active'), 19);
    const [r] = await warehouse('SELECT stage_name AS s, job::INTEGER AS j FROM raw.matches WHERE id = 90012');
    assert.deepEqual(r, { s: 'Hired', j: 700 });
  },
});
