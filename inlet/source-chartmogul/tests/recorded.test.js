'use strict';
// End to end against recorded ChartMogul responses (tests/recorded/chartmogulApi.js,
// sample data written by hand in the shape of ChartMogul's API reference, not
// captured from a real account): check, discover, a first sync of every
// stream into a DuckDB warehouse (with one rate limit answer on the way),
// then new data and an incremental sync. Needs INLET_DUCKDB_NODE_API (see
// ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createChartmogulApi } = require('./recorded/chartmogulApi');
const connector = require('../main');

const api = createChartmogulApi();
const config = { api_key: ` ${api.key} `, start_date: '2025-01-01' };

runRecordedApiSuite({
  name: 'ChartMogul',
  type: 'source-chartmogul',
  connector,
  api: { origins: { [api.origin]: api.handler }, advance: api.advance },
  config,
  badConfig: { ...config, api_key: 'wrong' },
  badMessage: /ChartMogul refused the API key \(Unauthorized\)/,
  streams: ['customers', 'activities', 'plans', 'data_sources'],
  // 810 of 900 activities are on or after the start date.
  first: { customers: 450, activities: 810, plans: 12, data_sources: 2 },
  // Activities: the one at the saved date, read again, and the four new.
  second: { customers: 451, activities: 5, plans: 13, data_sources: 2 },
  after: async ({ n, warehouse, requests }) => {
    assert.equal(await n('SELECT count(*) AS n FROM raw.activities'), 814);
    assert.equal(await n("SELECT count(*) AS n FROM raw.activities WHERE date < TIMESTAMPTZ '2025-01-01 00:00:00+00'"), 0);
    const [a] = await warehouse("SELECT type, activity_mrr::INTEGER AS mrr, activity_mrr_movement::INTEGER AS move, customer_name, plan_external_id FROM raw.activities WHERE uuid = 'act_00000093'");
    assert.deepEqual(a, { type: 'churn', mrr: 0, move: -4900, customer_name: 'Customer 93', plan_external_id: 'plan_9' });
    const [c] = await warehouse("SELECT status, mrr::INTEGER AS mrr, arr::INTEGER AS arr, city, billing_system_type, typeof(customer_since) AS ty, attributes->'tags'->>0 AS tag FROM raw.customers WHERE external_id = 'ext_8'");
    assert.deepEqual(c, { status: 'Active', mrr: 7900, arr: 94800, city: 'Austin', billing_system_type: 'Stripe', ty: 'TIMESTAMP WITH TIME ZONE', tag: 'vip' });
    assert.equal(await n("SELECT count(*) AS n FROM raw.plans WHERE interval_unit = 'year'"), 3);
    assert.equal((await warehouse("SELECT system FROM raw.data_sources WHERE uuid = 'ds_import'"))[0].system, 'Import API');
    const acts = requests.filter((r) => r.path === '/v1/activities');
    assert.equal(acts[0].query.get('start-date'), '2025-01-01T00:00:00.000Z');
    assert.ok(acts.every((r) => r.query.get('per_page') === '200'));
    assert.ok(acts.filter((r) => r.query.get('cursor')).length >= 4, 'activities paged by cursor');
    assert.equal(requests.filter((r) => r.path === '/v1/data_sources').length, 2, 'one request a sync');
  },
});
