'use strict';
// End to end against recorded Flutterwave answers (tests/recorded/flutterwaveApi.js,
// sample data written by hand in the shape of Flutterwave's API reference, not
// captured from a real account): check, discover, a first sync of every stream
// into a DuckDB warehouse (with one rate limit answer on the way), then a new
// transaction and a second sync.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createFlutterwaveApi, ORIGIN } = require('./recorded/flutterwaveApi');
const connector = require('../main');

const api = createFlutterwaveApi();

runRecordedApiSuite({
  name: 'Flutterwave',
  type: 'source-flutterwave',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config: { secret_key: ` ${api.key} ` },
  badConfig: { secret_key: 'wrong' },
  badMessage: /Flutterwave refused the secret key \(Invalid authorization key\)/,
  streams: ['transactions', 'transfers', 'subaccounts'],
  first: { transactions: 45, transfers: 3, subaccounts: 1 },
  // Transactions from the last one read on (the API filters by day, the rest
  // of that day is dropped): that one again and the new one; the rest whole.
  second: { transactions: 2, transfers: 3, subaccounts: 1 },
  after: async ({ n, warehouse, requests }) => {
    assert.ok(requests.some((r) => r.path === '/v3/transactions' && r.query.get('page') === '5'));
    assert.equal(await n('SELECT count(*) AS n FROM raw.transactions'), 46);
    const [t] = await warehouse("SELECT customer_email AS e, currency AS c, json_extract_string(card, '$.type') AS k FROM raw.transactions WHERE id = 500003");
    assert.deepEqual({ ...t }, { e: 'payer3@mail.example', c: 'KES', k: 'VISA' });
  },
});
