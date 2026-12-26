'use strict';
// End to end against recorded Baremetrics answers (tests/recorded/baremetricsApi.js,
// sample data written by hand in the shape of Baremetrics' API documentation, not
// captured from a real account): check, discover, a first sync of every stream
// into a DuckDB warehouse (with one rate limit answer on the way), then a changed
// and a new customer and a second sync.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createBaremetricsApi, ORIGIN } = require('./recorded/baremetricsApi');
const connector = require('../main');

const api = createBaremetricsApi();

runRecordedApiSuite({
  name: 'Baremetrics',
  type: 'source-baremetrics',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config: { api_key: ' bm_live_recorded ' },
  badConfig: { api_key: 'wrong' },
  badMessage: /Baremetrics refused the API key \(Unauthorized\. Invalid API key\.\)/,
  streams: ['sources', 'customers', 'subscriptions', 'plans'],
  first: { sources: 2, customers: 206, subscriptions: 1, plans: 1 },
  // No changed-since filter, so every stream is read whole again.
  second: { sources: 2, customers: 207, subscriptions: 1, plans: 1 },
  after: async ({ n, warehouse, requests }) => {
    assert.ok(requests.some((r) => r.path === '/v1/src_stripe/customers' && r.query.get('page') === '2'));
    assert.equal(await n('SELECT count(*) AS n FROM raw.customers'), 207);
    const [c] = await warehouse("SELECT is_active AS a, ltv AS l, email AS e, created IS NOT NULL AS c FROM raw.customers WHERE source_id = 'src_stripe' AND oid = 'cus_2'");
    assert.deepEqual({ ...c }, { a: false, l: 14700n, e: 'owner2@shop.example', c: true });
    const [s] = await warehouse("SELECT customer_oid AS c, plan_oid AS p FROM raw.subscriptions WHERE oid = 'sub_1'");
    assert.deepEqual({ ...s }, { c: 'cus_1', p: 'plan_pro' });
  },
});
