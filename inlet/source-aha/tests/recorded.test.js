'use strict';
// End to end against recorded Aha! answers (tests/recorded/ahaApi.js, sample
// data written by hand in the shape of Aha!'s API reference, not captured from
// a real account): check, discover, a first sync of every stream into a DuckDB
// warehouse (with one rate limit answer on the way), then a new feature and a
// second sync.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createAhaApi, ORIGIN } = require('./recorded/ahaApi');
const connector = require('../main');

const api = createAhaApi();

runRecordedApiSuite({
  name: 'Aha!',
  type: 'source-aha',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config: { subdomain: ' https://Acme.aha.io ', api_key: ` ${api.key} ` },
  badConfig: { subdomain: 'acme', api_key: 'wrong' },
  badMessage: /Aha! refused the API key \(Authentication failed\)/,
  streams: ['features', 'ideas', 'releases', 'products'],
  first: { features: 210, ideas: 4, releases: 1, products: 1 },
  // Features and ideas changed from an hour before the last one read (the
  // last one of each again, and the new feature); releases and products whole.
  second: { features: 2, ideas: 1, releases: 1, products: 1 },
  after: async ({ n, warehouse, requests }) => {
    assert.ok(requests.some((r) => r.path === '/api/v1/features' && r.query.get('page') === '3'));
    assert.equal(await n('SELECT count(*) AS n FROM raw.features'), 211);
    const [f] = await warehouse("SELECT status AS s, status_complete AS c, release_name AS r, json_extract_string(tags, '$[0]') AS t FROM raw.features WHERE reference_num = 'APP-1'");
    assert.deepEqual({ ...f }, { s: 'Shipped', c: true, r: 'Spring', t: 'mobile' });
  },
});
