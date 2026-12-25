'use strict';
// End to end against recorded LearnWorlds responses
// (tests/recorded/learnworldsApi.js, sample data written by hand in the shape
// of LearnWorlds' API v2 reference, not captured from a real school): check,
// discover, a first sync of every stream into a DuckDB warehouse (with one
// rate limit answer on the way), then a new user and a second sync.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createLearnWorldsApi, ORIGIN } = require('./recorded/learnworldsApi');
const connector = require('../main');

const api = createLearnWorldsApi();
const config = { school_domain: ' https://Academy.learnworlds.com/ ', client_id: ` ${api.client} `, access_token: api.token };

runRecordedApiSuite({
  name: 'LearnWorlds',
  type: 'source-learnworlds',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config,
  badConfig: { ...config, access_token: 'wrong' },
  badMessage: /LearnWorlds refused the access token \(Invalid access token\)/,
  streams: ['users', 'courses', 'bundles', 'payments'],
  first: { users: 120, courses: 5, bundles: 1, payments: 60 },
  // LearnWorlds has no changed-since filter, so every stream is read whole again.
  second: { users: 121, courses: 5, bundles: 1, payments: 60 },
  after: async ({ n, warehouse, requests }) => {
    assert.ok(requests.some((r) => r.path === '/admin/api/v2/users' && r.query.get('page') === '3'));
    assert.equal(await n('SELECT count(*) AS n FROM raw.users'), 121);
    const [p] = await warehouse("SELECT product_name AS p, refunded AS r, strftime(created, '%Y-%m-%d') AS d FROM raw.payments WHERE id = 'pay-13'");
    assert.deepEqual(p, { p: 'Course 1', r: true, d: '2026-02-14' });
  },
});
