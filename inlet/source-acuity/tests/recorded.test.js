'use strict';
// End to end against recorded Acuity Scheduling answers
// (tests/recorded/acuityApi.js, sample data written by hand in the shape of
// Acuity's API reference, not captured from a real account): check, discover,
// a first sync of every stream into a DuckDB warehouse (with one rate limit
// answer on the way), then a new booking and a second sync.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createAcuityApi, ORIGIN } = require('./recorded/acuityApi');
const connector = require('../main');

const api = createAcuityApi();

runRecordedApiSuite({
  name: 'Acuity Scheduling',
  type: 'source-acuity',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config: { user_id: ` ${api.user} `, api_key: ` ${api.key} ` },
  badConfig: { user_id: api.user, api_key: 'wrong' },
  badMessage: /Acuity Scheduling refused the user ID and API key \(Unauthorized\)/,
  streams: ['appointments', 'calendars', 'appointment_types', 'forms'],
  first: { appointments: 180, calendars: 1, appointment_types: 1, forms: 1 },
  // Appointments are read by 30-day windows, whole again each sync.
  second: { appointments: 181, calendars: 1, appointment_types: 1, forms: 1 },
  after: async ({ n, warehouse, requests }) => {
    assert.ok(requests.filter((r) => r.path === '/api/v1/appointments').length > 20);
    assert.equal(await n('SELECT count(*) AS n FROM raw.appointments'), 181);
    const [a] = await warehouse('SELECT paid, amount_paid::DOUBLE AS p, duration::INTEGER AS d, labels IS NOT NULL AS l FROM raw.appointments WHERE id = 9004');
    assert.deepEqual(a, { paid: 'yes', p: 80, d: 60, l: true });
  },
});
