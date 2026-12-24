'use strict';
// End to end against recorded Prismic responses (tests/recorded/prismicApi.js,
// sample data written by hand in the shape of Prismic's Document API
// reference, not captured from a real repository): check, discover, a first
// sync of every stream into a DuckDB warehouse (with one rate limit answer on
// the way), then a document published again and an incremental sync.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createPrismicApi, ORIGIN } = require('./recorded/prismicApi');
const connector = require('../main');

const api = createPrismicApi();
const config = { repository: ' https://acme-site.prismic.io/ ', access_token: ` ${api.token} `, start_date: '2015-01-01' };

runRecordedApiSuite({
  name: 'Prismic',
  type: 'source-prismic',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config,
  badConfig: { ...config, access_token: 'wrong' },
  badMessage: /Prismic refused the request \(Invalid access token\)/,
  streams: ['refs', 'languages', 'documents'],
  first: { refs: 2, languages: 2, documents: 330 },
  // Asked by day, then trimmed to the newest one already read (again) and the one published since.
  second: { refs: 2, languages: 2, documents: 2 },
  after: async ({ n, warehouse, requests }) => {
    assert.ok(requests.some((r) => r.path === '/api/v2/documents/search' && r.query.get('page') === '4'));
    assert.equal(await n('SELECT count(*) AS n FROM raw.documents'), 330);
    const [r] = await warehouse("SELECT lang, json_extract_string(data, '$.title[0].text') AS t FROM raw.documents WHERE id = 'Doc0003'");
    assert.deepEqual(r, { lang: 'fr-fr', t: 'Page 3' });
  },
});
