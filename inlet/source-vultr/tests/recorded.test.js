'use strict';
// End to end against recorded Vultr answers (tests/recorded/vultrApi.js,
// sample data written by hand in the shape of Vultr's API reference, not
// captured from a real account): check, discover, a first sync of every stream
// into a DuckDB warehouse (with one rate limit answer on the way), then a new
// charge and a second sync.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createVultrApi, ORIGIN } = require('./recorded/vultrApi');
const connector = require('../main');

const api = createVultrApi();

runRecordedApiSuite({
  name: 'Vultr',
  type: 'source-vultr',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config: { api_key: ` ${api.key} ` },
  badConfig: { api_key: 'wrong' },
  badMessage: /Vultr refused the API key \(Invalid API token\.\)/,
  streams: ['instances', 'bare_metals', 'block_storage', 'kubernetes_clusters', 'load_balancers', 'snapshots', 'billing_history', 'invoices'],
  first: { instances: 2, bare_metals: 1, block_storage: 1, kubernetes_clusters: 1, load_balancers: 1, snapshots: 1, billing_history: 130, invoices: 1 },
  second: { instances: 2, bare_metals: 1, block_storage: 1, kubernetes_clusters: 1, load_balancers: 1, snapshots: 1, billing_history: 131, invoices: 1 },
  after: async ({ n, requests }) => {
    assert.ok(requests.some((r) => r.path === '/v2/billing/history' && r.query.get('cursor')));
    assert.equal(await n("SELECT count(*) AS n FROM raw.instances WHERE region = 'fra' AND vcpu_count = 1"), 2);
  },
});
