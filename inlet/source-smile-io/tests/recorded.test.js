'use strict';
// End to end against recorded Smile.io responses (tests/recorded/smileApi.js,
// sample data written by hand in the shape of Smile.io's API reference, not
// captured from a real program): check, discover, a first sync of every
// stream into a DuckDB warehouse (with one rate limit answer on the way), then
// a changed customer, a new one, a new points transaction and an incremental sync.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createSmileApi, ORIGIN } = require('./recorded/smileApi');
const connector = require('../main');

const DAY = 86400000;
const api = createSmileApi();
const day = (t) => new Date(t).toISOString().slice(0, 10);
const config = { api_key: ` ${api.key} `, start_date: day(Date.now() - 90 * DAY) };

runRecordedApiSuite({
  name: 'Smile.io',
  type: 'source-smile-io',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config,
  badConfig: { ...config, api_key: 'wrong' },
  badMessage: /Smile\.io refused the API key \(The API key is invalid\)/,
  streams: ['customers', 'points_transactions', 'reward_fulfillments', 'points_products'],
  first: { customers: 300, points_transactions: 200, reward_fulfillments: 40, points_products: 4 },
  // Changed from a day before the newest change read: five customers, the
  // changed one and the new one; four transactions and the new one; two rewards.
  second: { customers: 7, points_transactions: 5, reward_fulfillments: 2, points_products: 4 },
  after: async ({ n, warehouse, requests }) => {
    const c = requests.filter((q) => q.path === '/v1/customers' && q.query.has('updated_at_min'));
    assert.equal(Date.parse(c[0].query.get('updated_at_min')), Date.parse(config.start_date));
    assert.ok(c.some((q) => q.query.has('cursor')));
    assert.equal(await n('SELECT count(*) AS n FROM raw.customers'), 301);
    const [row] = await warehouse('SELECT CAST(points_balance AS INTEGER) AS p, CAST(date_of_birth AS VARCHAR) AS d FROM raw.customers WHERE id = 100003');
    assert.deepEqual(row, { p: 30, d: '1990-05-01' });
  },
});
