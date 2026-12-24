'use strict';
// End to end against recorded Personio responses (tests/recorded/personioApi.js,
// sample data written by hand in the shape of Personio's API reference, not
// captured from a real company): check, discover, a first sync of every
// stream into a DuckDB warehouse (with one rate limit answer on the way), then
// a changed person, a new attendance period and an incremental sync.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createPersonioApi, ORIGIN } = require('./recorded/personioApi');
const connector = require('../main');

const DAY = 86400000;
const api = createPersonioApi();
const day = (t) => new Date(t).toISOString().slice(0, 10);
const config = { client_id: api.clientId, client_secret: ` ${api.clientSecret} `, start_date: day(Date.now() - 90 * DAY) };

runRecordedApiSuite({
  name: 'Personio',
  type: 'source-personio',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config,
  badConfig: { ...config, client_secret: 'wrong' },
  badMessage: /Personio refused the API credentials \(Client authentication failed\)/,
  streams: ['persons', 'employments', 'attendance_periods', 'absence_periods', 'absence_types'],
  // Attendance periods changed in the last 90 days (two a day over 90 days).
  first: { persons: 60, employments: 60, attendance_periods: 180, absence_periods: 25, absence_types: 3 },
  // Changed since a day before the newest change read: the two newest people
  // and the one changed today, four attendance periods and the new one;
  // employments again for every person.
  second: { persons: 3, employments: 60, attendance_periods: 5, absence_periods: 25, absence_types: 3 },
  after: async ({ n, warehouse, requests }) => {
    const p = requests.filter((r) => r.path === '/v2/persons' && r.query.has('updated_at.gte'));
    assert.equal(Date.parse(p[0].query.get('updated_at.gte')), Date.parse(config.start_date));
    assert.ok(p.some((r) => r.query.get('cursor') === '50'));
    assert.equal(await n('SELECT count(*) AS n FROM raw.attendance_periods'), 181);
    const [r] = await warehouse("SELECT person_id AS p, supervisor_id AS s, position_title AS t FROM raw.employments WHERE id = '5004'");
    assert.deepEqual(r, { p: '1004', s: '1000', t: 'Lead' });
  },
});
