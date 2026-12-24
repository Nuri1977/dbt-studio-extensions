'use strict';
// End to end against recorded HiBob responses (tests/recorded/hibobApi.js,
// sample data written by hand in the shape of HiBob's API reference, not
// captured from a real company): check, discover, a first sync of every
// stream into a DuckDB warehouse (with one rate limit answer on the way), then
// a new time off request and an incremental sync.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createHibobApi, ORIGIN } = require('./recorded/hibobApi');
const connector = require('../main');

const DAY = 86400000;
const api = createHibobApi();
const day = (t) => new Date(t).toISOString().slice(0, 10);
const config = { service_user_id: api.id, service_user_token: ` ${api.token} `, start_date: day(Date.now() - 60 * DAY) };

runRecordedApiSuite({
  name: 'HiBob',
  type: 'source-hibob',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config,
  badConfig: { ...config, service_user_token: 'wrong' },
  badMessage: /HiBob refused the service user \(Unauthorized\)/,
  streams: ['employees', 'people_fields', 'time_off_changes', 'whos_out', 'tasks'],
  // Changes made from the start date on (one a day); who's out from the start
  // date to 180 days ahead; inactive employees too.
  first: { employees: 80, people_fields: 14, time_off_changes: 59, whos_out: 30, tasks: 12 },
  // Changes made since a day before the first sync: the new one.
  second: { employees: 80, people_fields: 14, time_off_changes: 1, whos_out: 30, tasks: 12 },
  after: async ({ n, warehouse, requests }) => {
    const s = requests.find((r) => r.path === '/v1/people/search');
    assert.equal(s.method, 'POST');
    assert.equal(requests.filter((r) => r.path === '/v1/timeoff/whosout')[0].query.get('from'), config.start_date);
    assert.equal(await n('SELECT count(*) AS n FROM raw.time_off_changes'), 60);
    assert.equal(await n("SELECT count(*) AS n FROM raw.employees WHERE status = 'Inactive'"), 4);
    const [r] = await warehouse("SELECT reports_to_id AS m, department AS d FROM raw.employees WHERE id = '3005'");
    assert.deepEqual(r, { m: '3000', d: 'Dept 1' });
  },
});
