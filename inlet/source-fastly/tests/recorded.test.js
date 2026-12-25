'use strict';
// End to end against recorded Fastly responses (tests/recorded/fastlyApi.js,
// sample data written by hand in the shape of Fastly's API reference, not
// captured from a real account): check, discover, a first sync of every stream
// into a DuckDB warehouse (with one rate limit answer on the way), then more
// traffic today, a new audit event and an incremental sync.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createFastlyApi, ORIGIN } = require('./recorded/fastlyApi');
const connector = require('../main');

const api = createFastlyApi();
const config = { api_token: ` ${api.token} `, start_date: '2020-01-01' };

runRecordedApiSuite({
  name: 'Fastly',
  type: 'source-fastly',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config,
  badConfig: { ...config, api_token: 'wrong' },
  badMessage: /Fastly refused the API token \(Invalid token\)/,
  streams: ['services', 'service_stats', 'tls_certificates', 'tls_domains', 'events'],
  first: { services: 3, service_stats: 180, tls_certificates: 4, tls_domains: 5, events: 240 },
  // The last three days of stats per service again, and the events from the newest one read.
  second: { services: 3, service_stats: 9, tls_certificates: 4, tls_domains: 5, events: 2 },
  after: async ({ n, warehouse, requests }) => {
    assert.ok(requests.some((r) => r.path === '/events' && r.query.get('page[number]') === '3'));
    assert.equal(await n('SELECT count(*) AS n FROM raw.events'), 241);
    assert.equal(await n("SELECT max(requests) AS n FROM raw.service_stats WHERE service_id = 'svc1' AND start_time = (SELECT max(start_time) FROM raw.service_stats)"), 2500);
    const [r] = await warehouse("SELECT certificate_ids AS c FROM raw.tls_domains WHERE id = 'www4.acme.example'");
    assert.deepEqual(JSON.parse(r.c), ['cert0']);
  },
});
