'use strict';
// End to end against recorded Typeform responses
// (tests/recorded/typeformApi.js): check, discover, a first sync of every
// stream into a DuckDB warehouse (with one rate limit answer on the way),
// then new responses and an incremental sync. Needs INLET_DUCKDB_NODE_API
// (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createTypeformApi } = require('./recorded/typeformApi');
const connector = require('../main');

const api = createTypeformApi();
const config = { access_token: api.token, start_date: '2025-01-01' };

runRecordedApiSuite({
  name: 'Typeform',
  type: 'source-typeform',
  connector,
  api: { origins: { 'https://api.typeform.com': api.handler }, advance: api.advance },
  config,
  badConfig: { access_token: 'wrong' },
  badMessage: /Typeform refused the token: Authentication credentials not found/,
  streams: ['workspaces', 'forms', 'form_fields', 'responses'],
  // Forms: two pages of 200; responses: 2300 (three pages) + 140 + 60 + 10.
  first: { workspaces: 2, forms: 210, form_fields: 630, responses: 2510 },
  // 8 new responses, and the newest response of the last sync again (since
  // is inclusive).
  second: { workspaces: 2, forms: 210, form_fields: 630, responses: 9 },
  after: async ({ n, warehouse, requests }) => {
    assert.equal(await n('SELECT count(*) AS n FROM raw.responses'), 2518);
    const [r] = await warehouse("SELECT form_id, score::INTEGER AS score, platform, json_extract_string(hidden, '$.source') AS source, json_extract_string(answers, '$[1].email') AS email FROM raw.responses WHERE response_id = 't1x000008'");
    assert.deepEqual(r, { form_id: 'F0000001', score: 8, platform: 'other', source: 'site', email: 'person8@example.com' });
    assert.equal(await n("SELECT count(*) AS n FROM raw.forms WHERE workspace_id = 'Wk2'"), 105);
    assert.ok(requests.filter((r) => /\/responses$/.test(r.path) && r.query.get('before')).length >= 2, 'responses were paged with before');
  },
});
