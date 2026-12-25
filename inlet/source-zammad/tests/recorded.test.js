'use strict';
// End to end against recorded Zammad responses (tests/recorded/zammadApi.js,
// sample data written by hand in the shape of Zammad's REST API reference, not
// captured from a real helpdesk): check, discover, a first sync of every stream
// into a DuckDB warehouse (with one rate limit answer on the way), then a new
// internal note on a ticket and a second, incremental sync.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createZammadApi, ORIGIN } = require('./recorded/zammadApi');
const connector = require('../main');

const api = createZammadApi();

runRecordedApiSuite({
  name: 'Zammad',
  type: 'source-zammad',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config: { url: 'https://acme.zammad.com/#dashboard', token: ` ${api.token} ` },
  badConfig: { url: 'acme.zammad.com', token: 'wrong' },
  badMessage: /Zammad refused the token \(Invalid token!\)/,
  streams: ['users', 'organizations', 'groups', 'tickets', 'ticket_articles'],
  first: { users: 25, organizations: 3, groups: 2, tickets: 130, ticket_articles: 260 },
  // Tickets changed since the last one read; articles of every ticket changed since the start date.
  second: { users: 25, organizations: 3, groups: 2, tickets: 2, ticket_articles: 261 },
  after: async ({ n, warehouse, requests }) => {
    assert.ok(requests.some((r) => r.path === '/api/v1/tickets/search' && r.query.get('page') === '2'));
    assert.equal(await n('SELECT count(*) AS n FROM raw.ticket_articles WHERE ticket_id = 105'), 3);
    const [a] = await warehouse('SELECT internal AS i, sender AS s FROM raw.ticket_articles WHERE id = 1052');
    assert.deepEqual(a, { i: true, s: 'Customer' });
    const [t] = await warehouse('SELECT state AS s, article_count::INTEGER AS c FROM raw.tickets WHERE id = 105');
    assert.deepEqual(t, { s: 'closed', c: 3 });
  },
});
