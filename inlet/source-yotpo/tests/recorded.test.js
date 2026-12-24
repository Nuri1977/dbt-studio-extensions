'use strict';
// End to end against recorded Yotpo responses (tests/recorded/yotpoApi.js,
// sample data written by hand in the shape of Yotpo's API reference, not
// captured from a real store): check, discover, a first sync of every stream
// into a DuckDB warehouse (with one rate limit answer on the way), then an
// edited review, a new one and an incremental sync.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createYotpoApi, ORIGIN } = require('./recorded/yotpoApi');
const hooks = require('../hooks');
const connector = require('../main');

hooks.forgetTokens();
const DAY = 86400000;
const api = createYotpoApi();
const day = (t) => new Date(t).toISOString().slice(0, 10);
const config = { app_key: ` ${api.app} `, secret_key: api.secret, start_date: day(Date.now() - 90 * DAY) };

runRecordedApiSuite({
  name: 'Yotpo',
  type: 'source-yotpo',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config,
  badConfig: { ...config, secret_key: 'wrong' },
  badMessage: /Yotpo refused the app key and secret key \(Client authentication failed\)/,
  streams: ['reviews', 'products'],
  first: { reviews: 150, products: 30 },
  // Changed from a day before the newest change read: three reviews, the
  // edited one and the new one.
  second: { reviews: 5, products: 30 },
  after: async ({ n, warehouse, requests }) => {
    const r = requests.filter((q) => q.path.endsWith('/reviews'));
    assert.equal(Date.parse(r[0].query.get('since_updated_at')), Date.parse(config.start_date));
    assert.ok(r.some((q) => q.query.get('page') === '2'));
    assert.equal(requests.filter((q) => q.path === '/oauth/token').length, 2);
    assert.equal(await n('SELECT count(*) AS n FROM raw.reviews'), 151);
    const [row] = await warehouse('SELECT CAST(score AS INTEGER) AS s, archived AS a FROM raw.reviews WHERE id = 50003');
    assert.deepEqual(row, { s: 4, a: true });
  },
});
