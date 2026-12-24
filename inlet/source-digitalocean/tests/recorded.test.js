'use strict';
// End to end against recorded DigitalOcean responses
// (tests/recorded/digitaloceanApi.js, sample data written by hand in the shape
// of DigitalOcean's API reference, not captured from a real team): check,
// discover, a first sync of every stream into a DuckDB warehouse (with one
// rate limit answer on the way), then a new action and an incremental sync.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createDigitaloceanApi, ORIGIN } = require('./recorded/digitaloceanApi');
const connector = require('../main');

const api = createDigitaloceanApi();
const config = { api_token: ` ${api.token} `, start_date: '2020-01-01' };

runRecordedApiSuite({
  name: 'DigitalOcean',
  type: 'source-digitalocean',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config,
  badConfig: { ...config, api_token: 'wrong' },
  badMessage: /DigitalOcean refused the token \(Unable to authenticate you\)/,
  streams: ['droplets', 'volumes', 'databases', 'apps', 'domains', 'projects', 'actions'],
  first: { droplets: 250, volumes: 6, databases: 2, apps: 3, domains: 2, projects: 2, actions: 600 },
  // The actions from a day before the newest one read again, and the new one.
  second: { droplets: 250, volumes: 6, databases: 2, apps: 3, domains: 2, projects: 2, actions: 6 },
  after: async ({ n, warehouse, requests }) => {
    assert.ok(requests.some((r) => r.path === '/v2/droplets' && r.query.get('page') === '2'));
    assert.equal(await n('SELECT count(*) AS n FROM raw.actions'), 601);
    const [r] = await warehouse('SELECT region, size, status FROM raw.droplets WHERE id = 1020');
    assert.deepEqual(r, { region: 'nyc3', size: 's-1vcpu-2gb', status: 'off' });
  },
});
