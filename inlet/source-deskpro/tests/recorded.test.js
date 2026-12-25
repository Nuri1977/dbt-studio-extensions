'use strict';
// End to end against recorded Deskpro responses (tests/recorded/deskproApi.js,
// sample data written by hand in the shape of Deskpro's API v2 reference, not
// captured from a real helpdesk): check, discover, a first sync of every stream
// into a DuckDB warehouse (with one rate limit answer on the way), then a new
// ticket and person and a second sync.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createDeskproApi, ORIGIN } = require('./recorded/deskproApi');
const connector = require('../main');

const api = createDeskproApi();

runRecordedApiSuite({
  name: 'Deskpro',
  type: 'source-deskpro',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config: { host: 'https://acme.deskpro.com/app', api_key: ` ${api.key} ` },
  badConfig: { host: 'acme.deskpro.com', api_key: '3:wrong' },
  badMessage: /Deskpro refused the API key \(Invalid API key\)/,
  streams: ['tickets', 'ticket_messages', 'people', 'organizations', 'agents', 'departments'],
  first: { tickets: 110, ticket_messages: 368, people: 40, organizations: 3, agents: 2, departments: 2 },
  // Every stream is read whole again.
  second: { tickets: 111, ticket_messages: 370, people: 41, organizations: 3, agents: 2, departments: 2 },
  after: async ({ n, warehouse, requests }) => {
    assert.ok(requests.some((r) => r.path === '/api/v2/tickets/1/messages' && r.query.get('page') === '2'));
    assert.equal(await n('SELECT count(*) AS n FROM raw.ticket_messages WHERE ticket = 1'), 150);
    const [t] = await warehouse("SELECT agent AS a, labels AS l FROM raw.tickets WHERE id = 11");
    assert.deepEqual({ a: t.a, l: JSON.parse(t.l) }, { a: null, l: ['vip'] });
    const [m] = await warehouse('SELECT is_agent_note::INTEGER AS x FROM raw.ticket_messages WHERE id = 1003');
    assert.equal(m.x, 1);
  },
});
