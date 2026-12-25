'use strict';
// End to end against recorded HappyFox responses
// (tests/recorded/happyfoxApi.js, sample data written by hand in the shape of
// HappyFox's API 1.1 reference, not captured from a real account): check,
// discover, a first sync of every stream into a DuckDB warehouse (with one rate
// limit answer on the way), then a new ticket and contact and a second sync.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createHappyfoxApi, ORIGIN } = require('./recorded/happyfoxApi');
const connector = require('../main');

const api = createHappyfoxApi();

runRecordedApiSuite({
  name: 'HappyFox',
  type: 'source-happyfox',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config: { address: 'https://acme.happyfox.com/staff/', api_key: api.key, auth_code: ` ${api.code} ` },
  badConfig: { address: 'acme.happyfox.com', api_key: api.key, auth_code: 'wrong' },
  badMessage: /HappyFox refused the API key \(Authentication failed\)/,
  streams: ['tickets', 'contacts', 'staff', 'categories', 'statuses'],
  first: { tickets: 70, contacts: 60, staff: 3, categories: 2, statuses: 3 },
  // HappyFox has no changed-since filter on this list, so every stream is read whole again.
  second: { tickets: 71, contacts: 61, staff: 3, categories: 2, statuses: 3 },
  after: async ({ warehouse, requests }) => {
    assert.ok(requests.some((r) => r.path === '/api/1.1/json/tickets/' && r.query.get('page') === '2'));
    const [t] = await warehouse("SELECT status AS s, status_behavior AS b, assigned_to AS a, category AS c, due_date::VARCHAR AS d FROM raw.tickets WHERE id = 1");
    assert.deepEqual(t, { s: 'New', b: 'pending', a: null, c: 'Support', d: '2027-01-15' });
    const [c] = await warehouse('SELECT phones AS p FROM raw.contacts WHERE id = 201');
    assert.equal(JSON.parse(c.p)[0].type, 'mo');
  },
});
