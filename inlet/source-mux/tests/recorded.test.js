'use strict';
// End to end against recorded Mux answers (tests/recorded/muxApi.js, sample
// data written by hand in the shape of Mux's API reference, not captured from
// a real environment): check, discover, a first sync of every stream into a
// DuckDB warehouse (with one rate limit answer on the way), then a new asset
// and a second sync.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createMuxApi, ORIGIN } = require('./recorded/muxApi');
const connector = require('../main');

const api = createMuxApi();

runRecordedApiSuite({
  name: 'Mux',
  type: 'source-mux',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config: { token_id: ' mux_id_recorded ', token_secret: 'mux_secret_recorded' },
  badConfig: { token_id: 'mux_id_recorded', token_secret: 'wrong' },
  badMessage: /Mux refused the access token \(Unauthorized request\)/,
  streams: ['assets', 'live_streams', 'uploads'],
  first: { assets: 230, live_streams: 1, uploads: 1 },
  // No changed-since filter, so every stream is read whole again.
  second: { assets: 231, live_streams: 1, uploads: 1 },
  after: async ({ n, warehouse, requests }) => {
    assert.ok(requests.some((r) => r.path === '/video/v1/assets' && r.query.get('page') === '3'));
    assert.equal(await n('SELECT count(*) AS n FROM raw.assets'), 231);
    const [a] = await warehouse("SELECT status AS s, live_stream_id AS l, json_extract_string(playback_ids, '$[0].id') AS p, created_at IS NOT NULL AS c FROM raw.assets WHERE id = 'asset1000'");
    assert.deepEqual({ ...a }, { s: 'errored', l: 'ls1', p: 'pb0', c: true });
  },
});
