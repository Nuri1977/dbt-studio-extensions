'use strict';
// End to end against recorded Tidio responses (tests/recorded/tidioApi.js,
// sample data written by hand in the shape of Tidio's OpenAPI reference, not
// captured from a real project): check, discover, a first sync of every stream
// into a DuckDB warehouse (with one rate limit answer on the way), then a new
// contact and ticket and a second sync.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createTidioApi, ORIGIN } = require('./recorded/tidioApi');
const connector = require('../main');

const api = createTidioApi();

runRecordedApiSuite({
  name: 'Tidio',
  type: 'source-tidio',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config: { client_id: api.id, client_secret: ` ${api.secret} ` },
  badConfig: { client_id: api.id, client_secret: 'wrong' },
  badMessage: /Tidio refused the keys \(Invalid client credentials\)/,
  streams: ['contacts', 'operators', 'departments', 'tickets'],
  first: { contacts: 120, operators: 3, departments: 2, tickets: 75 },
  // No changed-since filter, so every stream is read whole again.
  second: { contacts: 121, operators: 3, departments: 2, tickets: 76 },
  after: async ({ n, warehouse, requests }) => {
    assert.ok(requests.some((r) => r.path === '/contacts' && r.query.get('cursor') === '100'));
    assert.equal(await n('SELECT count(*) AS n FROM raw.tickets'), 76);
    const [t] = await warehouse('SELECT priority AS p, contact_id AS c, assigned_operator_id AS o FROM raw.tickets WHERE id = 904');
    assert.deepEqual(t, { p: 'urgent', c: 'ct-0004', o: null });
    const [c] = await warehouse("SELECT properties AS p FROM raw.contacts WHERE id = 'ct-0005'");
    assert.deepEqual(JSON.parse(c.p), { plan: 'pro' });
  },
});
