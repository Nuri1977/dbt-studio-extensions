'use strict';
// End to end against recorded Groove responses (tests/recorded/grooveApi.js,
// sample data written by hand in the shape of Groove's REST API v1 reference,
// not captured from a real account): check, discover, a first sync of every
// stream into a DuckDB warehouse (with one rate limit answer on the way), then
// a new ticket and customer and a second sync.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createGrooveApi, ORIGIN } = require('./recorded/grooveApi');
const connector = require('../main');

const api = createGrooveApi();

runRecordedApiSuite({
  name: 'Groove',
  type: 'source-groove',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config: { token: ` ${api.token} ` },
  badConfig: { token: 'wrong' },
  badMessage: /Groove refused the token \(Unauthorized\)/,
  streams: ['tickets', 'messages', 'customers', 'agents', 'groups', 'mailboxes'],
  first: { tickets: 60, messages: 173, customers: 55, agents: 2, groups: 2, mailboxes: 1 },
  // Groove has no changed-since filter, so every stream is read whole again.
  second: { tickets: 61, messages: 175, customers: 56, agents: 2, groups: 2, mailboxes: 1 },
  after: async ({ n, warehouse, requests }) => {
    assert.ok(requests.some((r) => r.path === '/v1/tickets/1/messages' && r.query.get('page') === '2'));
    assert.equal(await n('SELECT count(*) AS n FROM raw.messages WHERE ticket_number = 1'), 55);
    const [m] = await warehouse("SELECT note AS n, author_href AS a FROM raw.messages WHERE id = '5001'");
    assert.deepEqual(m, { n: true, a: 'https://api.groovehq.com/v1/agents/agent1@help.example' });
    const [t] = await warehouse("SELECT assignee AS a, tags AS g FROM raw.tickets WHERE number = 6");
    assert.deepEqual({ a: t.a, g: JSON.parse(t.g) }, { a: 'agent1@help.example', g: ['refund'] });
  },
});
