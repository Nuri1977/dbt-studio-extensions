'use strict';
// End to end against recorded Vitally responses (tests/recorded/vitallyApi.js,
// sample data written by hand in the shape of Vitally's API reference, not
// captured from a real workspace): check, discover, a first sync of every
// stream into a DuckDB warehouse (with one rate limit answer on the way), then
// a new note and a second sync.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createVitallyApi, ORIGIN } = require('./recorded/vitallyApi');
const connector = require('../main');

const api = createVitallyApi();
const config = { api_key: ` ${api.key} `, region: 'us', subdomain: 'Acme.rest.vitally.io' };

runRecordedApiSuite({
  name: 'Vitally',
  type: 'source-vitally',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config,
  badConfig: { ...config, api_key: 'wrong' },
  badMessage: /Vitally \(acme\.rest\.vitally\.io\) refused the API key \(Invalid API key\)/,
  streams: ['accounts', 'organizations', 'users', 'admins', 'notes', 'tasks', 'conversations', 'nps_responses'],
  // Churned accounts too.
  first: { accounts: 140, organizations: 10, users: 210, admins: 3, notes: 60, tasks: 25, conversations: 8, nps_responses: 30 },
  // Vitally has no change filter: every stream is read again, with the new note.
  second: { accounts: 140, organizations: 10, users: 210, admins: 3, notes: 61, tasks: 25, conversations: 8, nps_responses: 30 },
  after: async ({ n, warehouse, requests }) => {
    const a = requests.filter((r) => r.path === '/resources/accounts' && r.query.get('limit') === '100');
    assert.ok(a.every((r) => r.query.get('status') === 'activeOrChurned'));
    assert.ok(requests.filter((r) => r.path === '/resources/users').some((r) => r.query.get('from')));
    assert.equal(await n('SELECT count(*) AS n FROM raw.accounts WHERE churned_at IS NOT NULL'), 7);
    const [r] = await warehouse("SELECT csm_id AS c, mrr::INTEGER AS m, traits->>'plan' AS p FROM raw.accounts WHERE id = 'acc-3'");
    assert.deepEqual(r, { c: 'adm-1', m: 400, p: 'pro' });
  },
});
