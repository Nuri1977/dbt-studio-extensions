'use strict';
// End to end against recorded Pipedrive responses
// (tests/recorded/pipedriveApi.js): check, discover, a first sync of every
// stream into a DuckDB warehouse (with one rate limit answer on the way),
// then new and changed deals, persons, organizations and activities and an
// incremental sync. Needs INLET_DUCKDB_NODE_API (see
// ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createPipedriveApi } = require('./recorded/pipedriveApi');
const connector = require('../main');

const api = createPipedriveApi();
const config = { company_domain: 'rosetta.pipedrive.com', api_token: api.token, start_date: '2025-01-01' };

runRecordedApiSuite({
  name: 'Pipedrive',
  type: 'source-pipedrive',
  connector,
  api: { origins: { 'https://rosetta.pipedrive.com': api.handler }, advance: api.advance },
  config,
  badConfig: { ...config, api_token: 'wrong' },
  badMessage: /refused the API token for rosetta\.pipedrive\.com: unauthorized access/,
  streams: ['deals', 'persons', 'organizations', 'activities', 'products', 'pipelines', 'stages', 'users'],
  // Deleted deals too (the status filter names every status).
  first: { deals: 900, persons: 600, organizations: 200, activities: 1200, products: 60, pipelines: 2, stages: 9, users: 7 },
  // updated_since is inclusive, so the newest record of the last sync comes again.
  second: { deals: 9, persons: 3, organizations: 2, activities: 5, products: 60, pipelines: 2, stages: 9, users: 7 },
  after: async ({ n, warehouse, requests }) => {
    assert.equal(await n('SELECT count(*) AS n FROM raw.deals'), 905);
    assert.equal(await n("SELECT count(*) AS n FROM raw.deals WHERE status = 'deleted' AND is_deleted"), 22);
    assert.equal(await n("SELECT count(*) AS n FROM raw.deals WHERE id IN (3, 6, 9) AND status = 'won'"), 3);
    const [d] = await warehouse("SELECT title, value, expected_close_date::VARCHAR AS close, typeof(update_time) AS ty, json_extract_string(custom_fields, '$.9dc80c50d78a15643bfc4ca79d76156a73a1ca0e') AS src FROM raw.deals WHERE id = 10");
    assert.deepEqual(d, { title: 'Deal 10', value: 1130, close: '2025-02-06', ty: 'TIMESTAMP WITH TIME ZONE', src: 'Outbound' });
    assert.equal(await n("SELECT count(*) AS n FROM raw.persons WHERE name LIKE '%(moved)'"), 2);
    assert.equal(await n('SELECT count(*) AS n FROM raw.users WHERE active_flag'), 6);
    const dealPages = requests.filter((r) => r.path === '/api/v2/deals');
    assert.ok(dealPages.some((r) => r.query.get('cursor')), 'the cursor was followed');
    assert.ok(dealPages.every((r) => r.query.get('limit') === '500' && r.query.get('sort_by') === 'update_time'));
  },
});
