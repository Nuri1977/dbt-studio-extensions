'use strict';
// End to end against recorded Judge.me responses (tests/recorded/judgeMeApi.js,
// sample data written by hand in the shape of Judge.me's API documentation,
// not captured from a real shop): check, discover, a first sync of every
// stream into a DuckDB warehouse (with one rate limit answer on the way), then
// a changed review, a new one and an incremental sync.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createJudgeMeApi, ORIGIN } = require('./recorded/judgeMeApi');
const connector = require('../main');

const DAY = 86400000;
const api = createJudgeMeApi();
const day = (t) => new Date(t).toISOString().slice(0, 10);
const config = { shop_domain: ` https://${api.shop.toUpperCase()}/ `, api_token: api.token, start_date: day(Date.now() - 90 * DAY) };

runRecordedApiSuite({
  name: 'Judge.me',
  type: 'source-judge-me',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config,
  badConfig: { ...config, api_token: 'wrong' },
  badMessage: /Judge\.me refused the API token \(Invalid API token\)/,
  streams: ['reviews', 'products', 'shop'],
  first: { reviews: 250, products: 30, shop: 1 },
  // Every page is read again; kept are the reviews changed from a day before
  // the newest change read: five, the changed one and the new one.
  second: { reviews: 7, products: 30, shop: 1 },
  after: async ({ n, warehouse, requests }) => {
    const r = requests.filter((q) => q.path === '/api/v1/reviews');
    assert.ok(r.every((q) => q.query.get('shop_domain') === api.shop));
    assert.ok(r.some((q) => q.query.get('page') === '3'));
    assert.equal(await n('SELECT count(*) AS n FROM raw.reviews'), 251);
    const [row] = await warehouse('SELECT reviewer_name AS r, curated AS c FROM raw.reviews WHERE id = 70009');
    assert.deepEqual(row, { r: 'Reviewer 9', c: 'spam' });
  },
});
