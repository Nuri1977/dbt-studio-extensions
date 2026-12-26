'use strict';
// End to end against recorded bunny.net answers (tests/recorded/bunnyApi.js,
// sample data written by hand in the shape of bunny.net's API reference, not
// captured from a real account): check, discover, a first sync of every
// stream into a DuckDB warehouse (with one rate limit answer on the way),
// then a new pull zone and a second sync. Passwords and keys stay out.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createBunnyApi, ORIGIN } = require('./recorded/bunnyApi');
const connector = require('../main');

const api = createBunnyApi();

runRecordedApiSuite({
  name: 'Bunny.net',
  type: 'source-bunny',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config: { api_key: ' bunny_recorded_key ' },
  badConfig: { api_key: 'wrong' },
  badMessage: /Bunny.net refused the API key \(Authorization has been denied for this request.\)/,
  streams: ['pull_zones', 'storage_zones', 'video_libraries', 'dns_zones'],
  first: { pull_zones: 205, storage_zones: 1, video_libraries: 1, dns_zones: 1 },
  // No changed-since filter, so every stream is read whole again.
  second: { pull_zones: 206, storage_zones: 1, video_libraries: 1, dns_zones: 1 },
  after: async ({ n, warehouse, requests }) => {
    assert.ok(requests.some((r) => r.path === '/pullzone' && r.query.get('page') === '3'));
    assert.equal(await n('SELECT count(*) AS n FROM raw.pull_zones'), 206);
    const [p] = await warehouse("SELECT suspended AS s, enable_geo_zone_asia AS a, json_extract_string(hostnames, '$[0].Value') AS h FROM raw.pull_zones WHERE id = 1003");
    assert.deepEqual({ ...p }, { s: true, a: false, h: 'site-3.b-cdn.net' });
    const cols = await warehouse("SELECT column_name AS c FROM information_schema.columns WHERE table_schema = 'raw'");
    assert.ok(!cols.some((c) => /password|api_key|security_key/.test(c.c)));
  },
});
