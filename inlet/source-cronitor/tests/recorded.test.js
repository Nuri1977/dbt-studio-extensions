'use strict';
// End to end against recorded Cronitor answers (tests/recorded/cronitorApi.js,
// sample data written by hand in the shape of Cronitor's API reference, not
// captured from a real account): check, discover, a first sync of every
// stream into a DuckDB warehouse (with one rate limit answer on the way),
// then a new monitor and a second sync.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createCronitorApi, ORIGIN } = require('./recorded/cronitorApi');
const connector = require('../main');

const api = createCronitorApi();

runRecordedApiSuite({
  name: 'Cronitor',
  type: 'source-cronitor',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config: { api_key: ' cronitor_recorded_key ' },
  badConfig: { api_key: 'wrong' },
  badMessage: /Cronitor refused the API key \(Invalid API key\)/,
  streams: ['monitors', 'groups', 'environments'],
  first: { monitors: 120, groups: 1, environments: 2 },
  // No changed-since filter, so every stream is read whole again.
  second: { monitors: 121, groups: 1, environments: 2 },
  after: async ({ n, warehouse, requests }) => {
    assert.ok(requests.some((r) => r.path === '/api/monitors' && r.query.get('page') === '3'));
    assert.equal(await n('SELECT count(*) AS n FROM raw.monitors'), 121);
    const [m] = await warehouse("SELECT type AS t, passing AS p, request_url AS u, json_extract_string(tags, '$[0]') AS tag FROM raw.monitors WHERE key = 'job-0'");
    assert.deepEqual({ ...m }, { t: 'check', p: false, u: 'https://app0.example.com/health', tag: 'billing' });
    assert.equal(await n('SELECT count(*) AS n FROM raw.monitors WHERE paused'), 1);
  },
});
