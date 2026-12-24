'use strict';
// End to end against recorded Sanity responses (tests/recorded/sanityApi.js,
// sample data written by hand in the shape of Sanity's HTTP API reference, not
// captured from a real project): check, discover, a first sync of every stream
// into a DuckDB warehouse (with one rate limit answer on the way), then an
// edited document and an incremental sync.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createSanityApi } = require('./recorded/sanityApi');
const connector = require('../main');

const api = createSanityApi();
const config = { project_id: ` ${api.project.toUpperCase()} `, dataset: 'production', api_token: ` ${api.token} ` };

runRecordedApiSuite({
  name: 'Sanity',
  type: 'source-sanity',
  connector,
  api: { origins: api.origins, advance: api.advance },
  config,
  badConfig: { ...config, api_token: 'wrong' },
  badMessage: /Sanity refused the API token \(Session not found\)/,
  streams: ['documents', 'assets', 'datasets'],
  first: { documents: 2410, assets: 30, datasets: 2 },
  // The documents changed since the newest one read (the last 20 of that day), and the edited one.
  second: { documents: 21, assets: 30, datasets: 2 },
  after: async ({ n, warehouse, requests }) => {
    assert.ok(requests.some((r) => /^"post-\d{4}"$/.test(r.query.get('$after') || '')));
    assert.equal(await n('SELECT count(*) AS n FROM raw.documents WHERE is_draft'), 10);
    const [r] = await warehouse("SELECT rev, json_extract_string(document, '$.title') AS t FROM raw.documents WHERE id = 'post-0005'");
    assert.deepEqual(r, { rev: 'r5b', t: 'Post 5' });
  },
});
