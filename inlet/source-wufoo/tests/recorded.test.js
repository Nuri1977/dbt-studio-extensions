'use strict';
// End to end against recorded Wufoo answers (tests/recorded/wufooApi.js, sample
// data written by hand in the shape of Wufoo's API documentation, not captured
// from a real account): check, discover, a first sync of every stream into a
// DuckDB warehouse (with one rate limit answer on the way), then a new entry
// and a second sync, which reads every stream whole again.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createWufooApi, ORIGIN } = require('./recorded/wufooApi');
const connector = require('../main');

const api = createWufooApi();

runRecordedApiSuite({
  name: 'Wufoo',
  type: 'source-wufoo',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config: { subdomain: ' https://acme.wufoo.com ', api_key: ` ${api.key} ` },
  badConfig: { subdomain: 'acme', api_key: 'wrong' },
  badMessage: /Wufoo refused the API key \(You must authenticate/,
  streams: ['forms', 'form_fields', 'entries', 'reports', 'users'],
  first: { forms: 2, form_fields: 4, entries: 155, reports: 1, users: 1 },
  second: { forms: 2, form_fields: 4, entries: 156, reports: 1, users: 1 },
  after: async ({ n, warehouse, requests }) => {
    assert.ok(requests.some((r) => r.path === '/api/v3/forms/z1abc/entries.json' && r.query.get('pageStart') === '100'));
    assert.equal(await n('SELECT count(*) AS n FROM raw.entries'), 156);
    const [e] = await warehouse("SELECT entry_id::INTEGER AS id, json_extract_string(answers, '$.Field2') AS last FROM raw.entries WHERE form_hash = 'z1abc' AND entry_id = 2");
    assert.deepEqual({ ...e }, { id: 2, last: 'Stone 1' });
    const [f] = await warehouse("SELECT is_public AS p FROM raw.forms WHERE hash = 'z1abc'");
    assert.equal(f.p, true);
  },
});
