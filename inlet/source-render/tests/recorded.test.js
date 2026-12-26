'use strict';
// End to end against recorded Render answers (tests/recorded/renderApi.js,
// sample data written by hand in the shape of Render's API reference, not
// captured from a real account): check, discover, a first sync of every stream
// into a DuckDB warehouse (with one rate limit answer on the way), then a new
// deploy and a second sync.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createRenderApi, ORIGIN } = require('./recorded/renderApi');
const connector = require('../main');

const api = createRenderApi();

runRecordedApiSuite({
  name: 'Render',
  type: 'source-render',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config: { api_key: ` ${api.key} ` },
  badConfig: { api_key: 'wrong' },
  badMessage: /Render refused the API key \(invalid API key\)/,
  streams: ['services', 'deploys', 'custom_domains', 'owners', 'postgres', 'key_value', 'projects'],
  first: { services: 2, deploys: 131, custom_domains: 1, owners: 1, postgres: 1, key_value: 1, projects: 1 },
  second: { services: 2, deploys: 132, custom_domains: 1, owners: 1, postgres: 1, key_value: 1, projects: 1 },
  after: async ({ n, warehouse, requests }) => {
    assert.ok(requests.some((r) => r.path === '/v1/services/srv-a/deploys' && r.query.get('cursor') === 'dep-srv-a-30'));
    assert.equal(await n("SELECT count(*) AS n FROM raw.deploys WHERE service_id = 'srv-b' AND status = 'live'"), 2);
    const [p] = await warehouse("SELECT disk_size_gb FROM raw.postgres WHERE id = 'dpg-1'");
    assert.equal(Number(p.disk_size_gb), 15);
  },
});
