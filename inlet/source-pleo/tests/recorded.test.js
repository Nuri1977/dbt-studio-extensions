'use strict';
// End to end against recorded Pleo responses (tests/recorded/pleoApi.js,
// sample data written by hand in the shape of Pleo's API reference, not
// captured from a real company): check, discover, a first sync of every
// stream into a DuckDB warehouse (with one rate limit answer on the way),
// then new data and a second sync (every stream is read in full).
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createPleoApi, ORIGIN } = require('./recorded/pleoApi');
const connector = require('../main');

const api = createPleoApi();
const config = { api_key: ` ${api.key} `, company_id: api.company };

runRecordedApiSuite({
  name: 'Pleo',
  type: 'source-pleo',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config,
  badConfig: { ...config, api_key: 'wrong' },
  badMessage: /Pleo \(external\.pleo\.io\) refused the API key \(Unauthorized\)/,
  streams: ['employees', 'tag_groups', 'tags', 'export_jobs', 'export_items'],
  // Employees over three cursor pages of 100; the items of each export job.
  first: { employees: 230, tag_groups: 2, tags: 140, export_jobs: 3, export_items: 155 },
  second: { employees: 231, tag_groups: 2, tags: 140, export_jobs: 4, export_items: 162 },
  after: async ({ n, warehouse, requests }) => {
    const e = requests.filter((r) => r.path === '/v2/employees' && r.query.get('limit') === '100');
    assert.ok(e.length >= 6); // three pages a sync, and a retried one
    assert.ok(e.every((r) => r.query.get('company_id') === api.company));
    assert.equal(await n("SELECT count(*) AS n FROM raw.export_items WHERE status = 'failed'"), 12);
    const [r] = await warehouse("SELECT json_extract_string(item, '$.amount.currency') AS c, job_id FROM raw.export_items WHERE id = 'd0000000-0000-4000-8000-000000000003'");
    assert.deepEqual(r, { c: 'EUR', job_id: 'c0000000-0000-4000-8000-000000000000' });
  },
});
