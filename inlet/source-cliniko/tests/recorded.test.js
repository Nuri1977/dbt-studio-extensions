'use strict';
// End to end against recorded Cliniko answers (tests/recorded/clinikoApi.js,
// sample data written by hand in the shape of Cliniko's API documentation, not
// captured from a real practice): check, discover, a first sync of every
// stream into a DuckDB warehouse (with one rate limit answer on the way), then
// a new patient and a second sync.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createClinikoApi, ORIGIN } = require('./recorded/clinikoApi');
const connector = require('../main');

const api = createClinikoApi();

runRecordedApiSuite({
  name: 'Cliniko',
  type: 'source-cliniko',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config: { api_key: ` ${api.key} ` },
  badConfig: { api_key: 'wrong-uk2' },
  badMessage: /Cliniko refused the API key \(Unauthorized\)/,
  streams: ['patients', 'appointments', 'invoices', 'practitioners', 'businesses', 'appointment_types'],
  first: { patients: 120, appointments: 40, invoices: 20, practitioners: 1, businesses: 1, appointment_types: 2 },
  // Patients, appointments and invoices changed after an hour before the last
  // one read (the last one of each again, and the new patient); the rest whole.
  second: { patients: 2, appointments: 1, invoices: 1, practitioners: 1, businesses: 1, appointment_types: 2 },
  after: async ({ n, warehouse, requests }) => {
    assert.ok(requests.some((r) => r.path === '/v1/patients' && r.query.get('page') === '2'));
    assert.equal(await n('SELECT count(*) AS n FROM raw.patients'), 121);
    const [a] = await warehouse("SELECT patient_id AS p, appointment_type_id AS t FROM raw.appointments WHERE id = '5001'");
    assert.deepEqual({ ...a }, { p: '1001', t: '2' });
    const [i] = await warehouse("SELECT total_amount::DOUBLE AS v, appointment_id AS a FROM raw.invoices WHERE id = '7001'");
    assert.deepEqual({ ...i }, { v: 60, a: '5001' });
  },
});
