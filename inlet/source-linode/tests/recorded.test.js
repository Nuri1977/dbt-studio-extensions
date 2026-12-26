'use strict';
// End to end against recorded Linode answers (tests/recorded/linodeApi.js,
// sample data written by hand in the shape of Linode's API reference, not
// captured from a real account): check, discover, a first sync of every stream
// into a DuckDB warehouse (with one rate limit answer on the way), then a new
// event and a second sync.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createLinodeApi, ORIGIN } = require('./recorded/linodeApi');
const connector = require('../main');

const api = createLinodeApi();

runRecordedApiSuite({
  name: 'Linode',
  type: 'source-linode',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config: { api_token: ` ${api.token} ` },
  badConfig: { api_token: 'wrong' },
  badMessage: /Linode refused the token \(Invalid Token\)/,
  streams: ['instances', 'volumes', 'domains', 'nodebalancers', 'lke_clusters', 'invoices', 'events'],
  first: { instances: 2, volumes: 1, domains: 1, nodebalancers: 1, lke_clusters: 1, invoices: 1, events: 150 },
  // Events from an hour before the newest one read (the two newest, and the new one).
  second: { instances: 2, volumes: 1, domains: 1, nodebalancers: 1, lke_clusters: 1, invoices: 1, events: 3 },
  after: async ({ n, requests }) => {
    assert.ok(requests.some((r) => r.path === '/v4/account/events' && r.query.get('page') === '2'));
    assert.equal(await n('SELECT count(*) AS n FROM raw.events'), 151);
    assert.equal(await n("SELECT count(*) AS n FROM raw.instances WHERE json_extract(specs, '$.memory')::INTEGER = 2048"), 2);
  },
});
