'use strict';
// End to end against recorded Algolia responses (tests/recorded/algoliaApi.js,
// sample data written by hand in the shape of Algolia's API reference, not
// captured from a real application): check, discover, a first sync of every
// stream into a DuckDB warehouse (with one rate limit answer on the way), then
// more searches today, a new log line and an incremental sync.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createAlgoliaApi } = require('./recorded/algoliaApi');
const connector = require('../main');

const api = createAlgoliaApi();
const config = { application_id: ` ${api.app.toLowerCase()} `, api_key: ` ${api.key} `, analytics_region: 'us', browse_index: 'products', start_date: '2020-01-01' };

runRecordedApiSuite({
  name: 'Algolia',
  type: 'source-algolia',
  connector,
  api: { origins: api.origins, advance: api.advance },
  config,
  badConfig: { ...config, api_key: 'wrong' },
  badMessage: /Algolia refused the API key \(Invalid Application-ID or API key\)/,
  streams: ['indices', 'search_counts', 'top_searches', 'logs', 'records'],
  first: { indices: 3, search_counts: 180, top_searches: 25, logs: 1500, records: 2500 },
  // Three days of counts per primary index again; logs from an hour before the newest one.
  second: { indices: 3, search_counts: 6, top_searches: 25, logs: 3, records: 2500 },
  after: async ({ n, requests }) => {
    assert.ok(requests.some((r) => r.path === '/1/logs' && r.query.get('offset') === '1000'));
    assert.ok(requests.some((r) => r.path === '/1/indexes/products/browse' && r.query.get('cursor') === '2000'));
    assert.equal(await n('SELECT count(*) AS n FROM raw.logs'), 1501);
    assert.equal(await n("SELECT count AS n FROM raw.search_counts WHERE \"index\" = 'products' ORDER BY date DESC LIMIT 1"), 80);
    assert.equal(await n("SELECT count(*) AS n FROM raw.records WHERE json_extract_string(record, '$.name') = 'Product 7'"), 1);
  },
});
