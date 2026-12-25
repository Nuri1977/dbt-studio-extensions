'use strict';
// End to end against recorded Trengo responses (tests/recorded/trengoApi.js,
// sample data written by hand in the shape of Trengo's REST API v2 reference,
// not captured from a real workspace): check, discover, a first sync of every
// stream into a DuckDB warehouse (with one rate limit answer on the way), then
// a new ticket and contact and a second sync.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createTrengoApi, ORIGIN } = require('./recorded/trengoApi');
const connector = require('../main');

const api = createTrengoApi();

runRecordedApiSuite({
  name: 'Trengo',
  type: 'source-trengo',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config: { token: ` ${api.token} ` },
  badConfig: { token: 'wrong' },
  badMessage: /Trengo refused the token \(Unauthenticated\.\)/,
  streams: ['users', 'teams', 'channels', 'contacts', 'tickets', 'messages'],
  first: { users: 3, teams: 2, channels: 2, contacts: 30, tickets: 40, messages: 147 },
  // Trengo has no changed-since filter, so every stream is read whole again.
  second: { users: 3, teams: 2, channels: 2, contacts: 31, tickets: 41, messages: 150 },
  after: async ({ n, warehouse, requests }) => {
    assert.ok(requests.some((r) => r.path === '/api/v2/tickets/9000/messages' && r.query.get('page') === '2'));
    assert.equal(await n('SELECT count(*) AS n FROM raw.messages WHERE ticket_id = 9000'), 30);
    const [t] = await warehouse("SELECT channel_type AS c, contact_id::INTEGER AS k, strftime(closed_at, '%M') AS m, closed_at IS NULL AS open FROM raw.tickets WHERE id = 9003");
    assert.deepEqual(t, { c: 'EMAIL', k: 503, m: t.m, open: true });
    const [c] = await warehouse("SELECT custom_field_data AS d FROM raw.contacts WHERE id = 501");
    assert.equal(JSON.parse(c.d).plan, 'pro');
  },
});
