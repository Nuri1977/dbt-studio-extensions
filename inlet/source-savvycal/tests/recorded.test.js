'use strict';
// End to end against recorded SavvyCal answers (tests/recorded/savvycalApi.js,
// sample data written by hand in the shape of SavvyCal's API reference, not
// captured from a real account): check, discover, a first sync of every stream
// into a DuckDB warehouse (with one rate limit answer on the way), then a new
// event and a second sync.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createSavvycalApi, ORIGIN } = require('./recorded/savvycalApi');
const connector = require('../main');

const api = createSavvycalApi();

runRecordedApiSuite({
  name: 'SavvyCal',
  type: 'source-savvycal',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config: { token: ` ${api.token} ` },
  badConfig: { token: 'wrong' },
  badMessage: /SavvyCal refused the token \(Invalid token\)/,
  streams: ['events', 'links'],
  first: { events: 160, links: 2 },
  // No changed-since filter, so both streams are read whole again.
  second: { events: 161, links: 2 },
  after: async ({ n, warehouse, requests }) => {
    assert.ok(requests.some((r) => r.path === '/v1/events' && r.query.get('after') === 'evt_1099'));
    assert.equal(await n('SELECT count(*) AS n FROM raw.events'), 161);
    const [e] = await warehouse("SELECT link_slug AS l, state AS s, json_extract_string(attendees, '$[0].email') AS a FROM raw.events WHERE id = 'evt_1009'");
    assert.deepEqual({ ...e }, { l: 'demo', s: 'canceled', a: 'guest9@mail.example' });
  },
});
