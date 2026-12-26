'use strict';
// End to end against recorded Tito answers (tests/recorded/titoApi.js, sample
// data written by hand in the shape of Tito's Admin API reference, not
// captured from a real account): check, discover, a first sync of every stream
// for two events into a DuckDB warehouse (with one rate limit answer on the
// way), then a new registration and a second sync.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createTitoApi, ORIGIN } = require('./recorded/titoApi');
const connector = require('../main');

const api = createTitoApi();

runRecordedApiSuite({
  name: 'Tito',
  type: 'source-tito',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config: { api_token: ` ${api.token} `, account: 'acme', events: 'summit-2027, meetup-may' },
  badConfig: { api_token: 'wrong', account: 'acme', events: 'summit-2027' },
  badMessage: /Tito refused the API token \(Not authorized\)/,
  streams: ['registrations', 'tickets', 'releases'],
  first: { registrations: 142, tickets: 142, releases: 2 },
  // No changed-since filter, so every stream is read whole again.
  second: { registrations: 143, tickets: 143, releases: 2 },
  after: async ({ n, warehouse, requests }) => {
    assert.ok(requests.some((r) => r.path === '/v3/acme/summit-2027/registrations' && r.query.get('page[number]') === '2'));
    assert.equal(await n('SELECT count(*) AS n FROM raw.registrations'), 143);
    const [t] = await warehouse("SELECT event AS e, price AS p, json_extract_string(responses, '$.diet') AS d FROM raw.tickets WHERE email = 'guest4@mail.example' AND event = 'meetup-may'");
    assert.deepEqual({ ...t }, { e: 'meetup-may', p: 120, d: 'vegan' });
  },
});
