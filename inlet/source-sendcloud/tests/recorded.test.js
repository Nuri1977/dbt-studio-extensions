'use strict';
// End to end against recorded Sendcloud answers (tests/recorded/sendcloudApi.js,
// sample data written by hand in the shape of Sendcloud's API reference, not
// captured from a real account): check, discover, a first sync of every stream
// into a DuckDB warehouse (with one rate limit answer on the way), then a new
// parcel and a second sync.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createSendcloudApi, ORIGIN } = require('./recorded/sendcloudApi');
const connector = require('../main');

const api = createSendcloudApi();

runRecordedApiSuite({
  name: 'Sendcloud',
  type: 'source-sendcloud',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config: { public_key: ' pub_recorded ', secret_key: 'sec_recorded' },
  badConfig: { public_key: 'pub_recorded', secret_key: 'wrong' },
  badMessage: /Sendcloud refused the keys \(Invalid username\/password\.\)/,
  streams: ['parcels', 'shipping_methods'],
  first: { parcels: 180, shipping_methods: 1 },
  // Parcels changed from a day before the last one read: that one again and
  // the new one; shipping methods whole.
  second: { parcels: 2, shipping_methods: 1 },
  after: async ({ n, warehouse, requests }) => {
    assert.ok(requests.some((r) => r.path === '/api/v2/parcels' && r.query.get('cursor') === '100'));
    assert.equal(await n('SELECT count(*) AS n FROM raw.parcels'), 181);
    const [p] = await warehouse("SELECT status AS s, weight AS w, strftime(updated_at, '%Y') AS y, announced_at IS NULL AS a FROM raw.parcels WHERE id = 80000");
    assert.deepEqual({ ...p }, { s: 'Ready to send', w: 1.25, y: String(new Date(Date.now() - 400 * 86400000 + 3600000).getUTCFullYear()), a: true });
  },
});
