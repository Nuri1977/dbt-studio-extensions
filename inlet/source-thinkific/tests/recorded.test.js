'use strict';
// End to end against recorded Thinkific responses (tests/recorded/thinkificApi.js,
// sample data written by hand in the shape of Thinkific's API reference, not
// captured from a real school): check, discover, a first sync of every stream
// into a DuckDB warehouse (with one rate limit answer on the way), then
// progress on some enrollments and an incremental sync. Needs
// INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createThinkificApi, ORIGIN } = require('./recorded/thinkificApi');
const connector = require('../main');

const api = createThinkificApi();
const config = { subdomain: ' AcmeSchool.thinkific.com ', api_key: ` ${api.key}`, start_date: '2025-01-01' };

runRecordedApiSuite({
  name: 'Thinkific',
  type: 'source-thinkific',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config,
  badConfig: { ...config, api_key: 'wrong' },
  badMessage: /Thinkific refused the API key for acmeschool\.thinkific\.com \(Invalid API key or subdomain\)/,
  streams: ['users', 'courses', 'enrollments', 'orders', 'products'],
  // 876 of 900 enrollments changed on or after the start date, over nine pages.
  first: { users: 400, courses: 6, enrollments: 876, orders: 150, products: 7 },
  // The eight that changed, and the newest one read before them, read again.
  second: { users: 400, courses: 6, enrollments: 9, orders: 151, products: 7 },
  after: async ({ n, warehouse, requests }) => {
    assert.equal(await n('SELECT count(*) AS n FROM raw.enrollments'), 879, 'three of the eight were older than the start date until now');
    assert.equal(await n('SELECT count(*) AS n FROM raw.enrollments WHERE percentage_completed = 0.95'), 8);
    const [o] = await warehouse('SELECT amount_cents::INTEGER AS c, coupon_code AS cc, status FROM raw.orders WHERE id = 9000');
    assert.deepEqual(o, { c: 4900, cc: 'NEWYEAR', status: 'refunded' });
    assert.equal(await n("SELECT count(*) AS n FROM raw.products WHERE productable_type = 'Bundle'"), 1);
    const enr = requests.filter((r) => r.path === '/api/public/v1/enrollments');
    assert.equal(enr[0].query.get('query[updated_after]'), '2025-01-01T00:00:00.000Z');
    assert.ok(requests.every((r) => r.headers['x-auth-subdomain'] === 'acmeschool'));
  },
});
