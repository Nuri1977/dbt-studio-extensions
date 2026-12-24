'use strict';
// End to end against recorded Deel responses (tests/recorded/deelApi.js,
// sample data written by hand in the shape of Deel's API reference, not
// captured from a real organization): check, discover, a first sync of every
// stream into a DuckDB warehouse (with one rate limit answer on the way), then
// a new invoice and an incremental sync.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createDeelApi, ORIGIN } = require('./recorded/deelApi');
const connector = require('../main');

const DAY = 86400000;
const api = createDeelApi();
const day = (t) => new Date(t).toISOString().slice(0, 10);
const config = { api_token: ` ${api.token} `, start_date: day(Date.now() - 100 * DAY) };

runRecordedApiSuite({
  name: 'Deel',
  type: 'source-deel',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config,
  badConfig: { ...config, api_token: 'wrong' },
  badMessage: /Deel \(api\.letsdeel\.com\) refused the API token \(Unauthorized\)/,
  streams: ['contracts', 'people', 'invoices', 'payments', 'legal_entities'],
  // Invoices issued from the start date on (one a day over 101 days).
  first: { contracts: 140, people: 160, invoices: 101, payments: 20, legal_entities: 2 },
  // Issued in the week before the newest one read, and the new one.
  second: { contracts: 140, people: 160, invoices: 9, payments: 20, legal_entities: 2 },
  after: async ({ n, warehouse, requests }) => {
    const inv = requests.filter((r) => r.path === '/rest/v2/invoices');
    assert.equal(inv[0].query.get('issued_from_date'), config.start_date);
    assert.ok(requests.filter((r) => r.path === '/rest/v2/contracts').some((r) => r.query.get('after_cursor')));
    assert.equal(await n('SELECT count(*) AS n FROM raw.invoices'), 102);
    const [r] = await warehouse("SELECT worker_country AS c, legal_entity_id AS l FROM raw.contracts WHERE id = 'ctr7'");
    assert.deepEqual(r, { c: 'BR', l: 'le1' });
  },
});
