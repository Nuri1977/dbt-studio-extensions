'use strict';
// End to end against recorded FreeAgent answers (tests/recorded/freeagentApi.js,
// sample data written by hand in the shape of FreeAgent's API v2 documentation,
// not captured from a real company): the token endpoint, check, discover, a
// first sync of every stream into a DuckDB warehouse (with one rate limit
// answer on the way), then a changed and a new invoice and a second sync.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createFreeAgentApi, ORIGIN } = require('./recorded/freeagentApi');
const connector = require('../main');

const api = createFreeAgentApi();
const config = { client_id: ` ${api.clientId} `, client_secret: api.clientSecret, refresh_token: api.refresh };

runRecordedApiSuite({
  name: 'FreeAgent',
  type: 'source-freeagent',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config,
  badConfig: { ...config, refresh_token: 'revoked' },
  badMessage: /The refresh token is invalid or has been revoked/,
  streams: ['contacts', 'invoices', 'bills', 'projects', 'bank_accounts'],
  first: { contacts: 1, invoices: 230, bills: 1, projects: 1, bank_accounts: 1 },
  // Invoices from an hour before the last saved change: the last two of the
  // first sync again, and the changed and the new one. The one contact and
  // bill again (at the saved time); projects and bank accounts whole.
  second: { contacts: 1, invoices: 4, bills: 1, projects: 1, bank_accounts: 1 },
  after: async ({ n, warehouse, requests }) => {
    assert.ok(requests.some((r) => r.path === '/v2/invoices' && r.query.get('page') === '3'));
    assert.equal(await n('SELECT count(*) AS n FROM raw.invoices'), 231);
    const [i] = await warehouse("SELECT status AS s, total_value AS t, contact AS c, project AS p FROM raw.invoices WHERE url = 'https://api.freeagent.com/v2/invoices/100'");
    assert.deepEqual({ ...i }, { s: 'Overdue', t: 120, c: 'https://api.freeagent.com/v2/contacts/1', p: null });
  },
});
