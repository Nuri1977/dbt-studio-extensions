'use strict';
// End to end against recorded Healthchecks.io answers
// (tests/recorded/healthchecksApi.js, sample data written by hand in the shape
// of its API reference, not captured from a real project): check, discover, a
// first sync of every stream into a DuckDB warehouse (with one rate limit
// answer on the way), then a new check and a second sync.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createHealthchecksApi, ORIGIN } = require('./recorded/healthchecksApi');
const connector = require('../main');

const api = createHealthchecksApi();

runRecordedApiSuite({
  name: 'Healthchecks.io',
  type: 'source-healthchecks',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config: { api_key: ` ${api.key} `, base_url: 'https://healthchecks.io/api/v3/' },
  badConfig: { api_key: 'wrong' },
  badMessage: /Healthchecks\.io refused the API key \(wrong api key\)/,
  streams: ['checks', 'flips', 'channels'],
  first: { checks: 3, flips: 3, channels: 1 },
  // No changed-since filter, so every stream is read whole again.
  second: { checks: 4, flips: 3, channels: 1 },
  after: async ({ n, warehouse, requests }) => {
    assert.ok(requests.some((r) => r.path === '/api/v3/checks/uk0001/flips/'));
    assert.equal(await n('SELECT count(*) AS n FROM raw.checks'), 4);
    const [c] = await warehouse("SELECT status, tags, grace::INTEGER AS g FROM raw.checks WHERE id = 'uk0001'");
    assert.deepEqual(c, { status: 'down', tags: 'prod db', g: 3600 });
    assert.equal(await n("SELECT count(*) AS n FROM raw.flips WHERE check_id = 'uk0001' AND NOT up"), 1);
  },
});
