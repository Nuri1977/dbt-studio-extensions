'use strict';
// End to end against recorded LiveAgent responses
// (tests/recorded/liveagentApi.js, sample data written by hand in the shape of
// LiveAgent's API v3 reference, not captured from a real account): check,
// discover, a first sync of every stream into a DuckDB warehouse (with one rate
// limit answer on the way), then a changed and a new ticket and a second,
// incremental sync.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createLiveagentApi, ORIGIN } = require('./recorded/liveagentApi');
const connector = require('../main');

const api = createLiveagentApi();

runRecordedApiSuite({
  name: 'LiveAgent',
  type: 'source-liveagent',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  // The address pasted as a link.
  config: { account: 'https://Acme.ladesk.com/agent/', api_key: ` ${api.key} ` },
  badConfig: { account: 'acme.ladesk.com', api_key: 'wrong' },
  badMessage: /LiveAgent refused the API key \(Invalid API key\)/,
  streams: ['agents', 'departments', 'tickets', 'contacts', 'tags'],
  first: { agents: 2, departments: 2, tickets: 120, contacts: 30, tags: 2 },
  // Tickets changed since the last one read (it again, the changed one, the new one).
  second: { agents: 2, departments: 2, tickets: 3, contacts: 30, tags: 2 },
  after: async ({ warehouse, requests }) => {
    assert.ok(requests.some((r) => r.path === '/api/v3/tickets' && r.query.get('_page') === '2'));
    const [t] = await warehouse("SELECT status AS s, agentid AS a, date_resolved IS NULL AS open FROM raw.tickets WHERE id = 't5'");
    assert.deepEqual(t, { s: 'R', a: 'ag1', open: false });
    const [c] = await warehouse("SELECT emails AS e FROM raw.contacts WHERE id = 'c2'");
    assert.deepEqual(JSON.parse(c.e), ['c2@mail.example']);
  },
});
