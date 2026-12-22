'use strict';
// End to end against recorded Airtable responses
// (tests/recorded/airtableApi.js): check, discover, a first sync of two of
// the three bases (the bases setting) into a DuckDB warehouse (with one rate
// limit answer on the way), then new and changed records and a second sync.
// Every stream is full refresh: Airtable's records carry no time of their
// last change. Needs INLET_DUCKDB_NODE_API (see
// ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createAirtableApi } = require('./recorded/airtableApi');
const connector = require('../main');

const api = createAirtableApi();
const config = { access_token: api.token, base_ids: 'appSales00000001, appOps0000000002' };

runRecordedApiSuite({
  name: 'Airtable',
  type: 'source-airtable',
  connector,
  api: { origins: { 'https://api.airtable.com': api.handler }, advance: api.advance },
  config,
  badConfig: { ...config, access_token: 'patWrong' },
  badMessage: /Airtable refused the token: Authentication required/,
  streams: ['bases', 'tables', 'records'],
  // Sales: 250 + 40 + 0 records, Operations: 130 + 7; the third base is left out.
  first: { bases: 2, tables: 5, records: 427 },
  second: { bases: 2, tables: 5, records: 434 },
  after: async ({ n, warehouse, requests }) => {
    assert.equal(await n('SELECT count(*) AS n FROM raw.records'), 434);
    assert.equal(await n("SELECT count(*) AS n FROM raw.records WHERE base_id = 'appPrivate000003'"), 0);
    const [deal] = await warehouse("SELECT table_name, json_extract_string(fields, '$.Stage') AS stage, CAST(json_extract(fields, '$.Amount') AS DOUBLE) AS amount, typeof(created_time) AS ty FROM raw.records WHERE id = 'recDeals000000001'");
    assert.deepEqual(deal, { table_name: 'Deals', stage: 'Won', amount: 1200, ty: 'TIMESTAMP WITH TIME ZONE' });
    const [t] = await warehouse("SELECT base_name, primary_field_id, json_extract_string(field_names, '$[2]') AS f FROM raw.tables WHERE name = 'Tasks'");
    assert.deepEqual(t, { base_name: 'Operations', primary_field_id: 'fldName', f: 'Stage' });
    assert.ok(requests.some((r) => r.path === '/v0/appSales00000001/tblDeals00000001' && r.query.get('offset')), 'record pages were followed');
    assert.ok(!requests.some((r) => r.path.includes('appPrivate000003')), 'a base that was left out is not read');
  },
});
