'use strict';
// End to end against recorded Wave responses (tests/recorded/waveApi.js,
// sample data written by hand in the shape of Wave's GraphQL API reference,
// not captured from a real account): check, discover, a first sync of every
// stream into a DuckDB warehouse (with one rate limit answer on the way),
// then changed invoices and an incremental sync.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createWaveApi, ORIGIN } = require('./recorded/waveApi');
const connector = require('../main');

const DAY = 86400000;
const api = createWaveApi();
const day = (t) => new Date(t).toISOString().slice(0, 10);
const config = { access_token: ` ${api.token} `, start_date: day(Date.now() - 90 * DAY) };

runRecordedApiSuite({
  name: 'Wave',
  type: 'source-wave',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config,
  badConfig: { ...config, access_token: 'wrong' },
  badMessage: /Wave refused the access token \(You must be authenticated to perform this action\.\)/,
  streams: ['businesses', 'customers', 'invoices', 'products', 'accounts', 'vendors'],
  // Acme Design's 400 invoices over four pages, and the side project's 45 of
  // the last 90 days.
  first: { businesses: 2, customers: 300, invoices: 445, products: 45, accounts: 40, vendors: 12 },
  second: { businesses: 2, customers: 300, invoices: 6, products: 45, accounts: 40, vendors: 12 },
  after: async ({ n, warehouse, requests }) => {
    const inv = requests.filter((r) => /invoices\(/.test((r.body && r.body.query) || ''));
    assert.equal(inv[0].body.variables.since, `${config.start_date}T00:00:00.000Z`);
    assert.equal(await n('SELECT count(*) AS n FROM raw.invoices'), 447);
    const [r] = await warehouse(`SELECT status, amount_due::DOUBLE AS due, customer_name AS c, business_id AS b FROM raw.invoices WHERE id = 'SW52b2ljZTo0-10'`);
    assert.deepEqual(r, { status: 'PAID', due: 0, c: 'Customer 10', b: api.businesses[0].id });
  },
});
