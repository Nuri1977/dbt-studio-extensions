'use strict';
// End to end against recorded Toast responses (tests/recorded/toastApi.js,
// sample data written by hand in the shape of Toast's API reference, not
// captured from a real restaurant): check, discover, a first sync of every
// stream into a DuckDB warehouse (with one rate limit answer on the way), then
// new data and a second sync. Needs INLET_DUCKDB_NODE_API (see
// ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createToastApi, ORIGIN } = require('./recorded/toastApi');
const connector = require('../main');

const api = createToastApi();

runRecordedApiSuite({
  name: 'Toast',
  type: 'source-toast',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config: { client_id: ` ${api.clientId} `, client_secret: api.secret, restaurant_guid: ` ${api.restaurant.toUpperCase()} `, start_date: api.start },
  badConfig: { client_id: api.clientId, client_secret: 'wrong', restaurant_guid: api.restaurant, start_date: api.start },
  badMessage: /Toast refused the client ID and secret \(Access Denied\)/,
  streams: ['orders', 'employees', 'jobs', 'dining_options', 'revenue_centers'],
  first: { orders: 300, employees: 8, jobs: 3, dining_options: 120, revenue_centers: 3 },
  second: { orders: 5, employees: 8, jobs: 3, dining_options: 120, revenue_centers: 3 },
  after: async ({ n, warehouse, requests }) => {
    const [o] = await warehouse("SELECT display_number AS d, source, number_of_guests AS g, server_guid AS s, dining_option_guid AS o, total_amount AS t, checks->>'$[0].payments[0].type' AS p FROM raw.orders WHERE guid = 'ord-00013'");
    assert.deepEqual(o, { d: '13', source: 'Online', g: 2n, s: 'emp-5', o: 'do-1', t: 25, p: 'CREDIT' });
    assert.equal(await n('SELECT count(*) AS n FROM raw.orders'), 302);
    assert.equal(await n('SELECT count(*) AS n FROM raw.orders WHERE voided'), 7);
    assert.equal(await n("SELECT count(*) AS n FROM raw.jobs WHERE tipped"), 1);
    assert.ok(requests.some((r) => r.path === '/config/v2/diningOptions' && r.query.get('pageToken') === '100'), 'follows the next page token');
    assert.ok(api.logins() <= 3, `signs in once per run, not per call (${api.logins()})`);
  },
});
