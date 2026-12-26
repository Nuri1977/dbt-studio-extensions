'use strict';
// End to end against recorded Flagsmith answers (tests/recorded/flagsmithApi.js,
// sample data written by hand in the shape of Flagsmith's API reference, not
// captured from a real organisation): check, discover, a first sync of every
// stream into a DuckDB warehouse (with one rate limit answer on the way), then
// a new feature flag and a second sync.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createFlagsmithApi, ORIGIN } = require('./recorded/flagsmithApi');
const connector = require('../main');

const api = createFlagsmithApi();

runRecordedApiSuite({
  name: 'Flagsmith',
  type: 'source-flagsmith',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config: { api_key: ' fs_org_recorded ' },
  badConfig: { api_key: 'wrong' },
  badMessage: /Flagsmith refused the API key \(Invalid API Key\)/,
  streams: ['organisations', 'projects', 'environments', 'features', 'segments'],
  first: { organisations: 1, projects: 2, environments: 3, features: 206, segments: 1 },
  // No changed-since filter, so every stream is read whole again.
  second: { organisations: 1, projects: 2, environments: 3, features: 207, segments: 1 },
  after: async ({ n, warehouse, requests }) => {
    assert.ok(requests.some((r) => r.path === '/api/v1/projects/10/features/' && r.query.get('page') === '3'));
    assert.equal(await n('SELECT count(*) AS n FROM raw.features'), 207);
    const [f] = await warehouse("SELECT type AS t, initial_value AS v, project_id::INTEGER AS p, json_extract_string(owners, '$[0].email') AS o FROM raw.features WHERE id = 500");
    assert.deepEqual({ ...f }, { t: 'MULTIVARIATE', v: 'blue', p: 10, o: 'dev@example.com' });
    const cols = await warehouse("SELECT column_name AS c FROM information_schema.columns WHERE table_schema = 'raw' AND table_name = 'environments'");
    assert.ok(!cols.some((c) => c.c === 'api_key'));
  },
});
