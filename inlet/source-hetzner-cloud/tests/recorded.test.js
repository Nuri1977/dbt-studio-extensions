'use strict';
// End to end against recorded Hetzner Cloud answers (tests/recorded/hetznerApi.js,
// sample data written by hand in the shape of Hetzner's Cloud API reference,
// not captured from a real project): check, discover, a first sync of every
// stream into a DuckDB warehouse (with one rate limit answer on the way), then
// a new server and a second sync.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createHetznerApi, ORIGIN } = require('./recorded/hetznerApi');
const connector = require('../main');

const api = createHetznerApi();

runRecordedApiSuite({
  name: 'Hetzner Cloud',
  type: 'source-hetzner-cloud',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config: { api_token: ` ${api.token} ` },
  badConfig: { api_token: 'wrong' },
  badMessage: /Hetzner Cloud refused the API token \(unable to authenticate\)/,
  streams: ['servers', 'volumes', 'networks', 'load_balancers', 'firewalls', 'primary_ips', 'certificates', 'snapshots'],
  first: { servers: 60, volumes: 1, networks: 1, load_balancers: 1, firewalls: 1, primary_ips: 1, certificates: 1, snapshots: 1 },
  second: { servers: 61, volumes: 1, networks: 1, load_balancers: 1, firewalls: 1, primary_ips: 1, certificates: 1, snapshots: 1 },
  after: async ({ n, requests }) => {
    assert.ok(requests.some((r) => r.path === '/v1/servers' && r.query.get('page') === '2'));
    assert.equal(await n("SELECT count(*) AS n FROM raw.servers WHERE location = 'fsn1' AND server_type = 'cx22'"), 61);
  },
});
