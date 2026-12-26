'use strict';
// End to end against recorded Lob answers (tests/recorded/lobApi.js, sample
// data written by hand in the shape of Lob's API reference, not captured from
// a real account): check, discover, a first sync of every stream into a DuckDB
// warehouse (with one rate limit answer on the way), then a new template and a
// second sync, which reads every stream whole again.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createLobApi, ORIGIN } = require('./recorded/lobApi');
const connector = require('../main');

const api = createLobApi();

runRecordedApiSuite({
  name: 'Lob',
  type: 'source-lob',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config: { api_key: ` ${api.key} ` },
  badConfig: { api_key: 'test_wrong' },
  badMessage: /Lob refused the API key \(Your API key is not valid/,
  streams: ['addresses', 'postcards', 'letters', 'checks', 'self_mailers', 'templates'],
  first: { addresses: 130, postcards: 12, letters: 7, checks: 3, self_mailers: 2, templates: 1 },
  second: { addresses: 130, postcards: 12, letters: 7, checks: 3, self_mailers: 2, templates: 2 },
  after: async ({ n, warehouse, requests }) => {
    assert.ok(requests.some((r) => r.path === '/v1/addresses' && r.query.get('after') === '100'));
    assert.equal(await n('SELECT count(*) AS n FROM raw.templates'), 2);
    const [c] = await warehouse("SELECT amount::DOUBLE AS a, bank_account_id AS b, to_id AS t FROM raw.checks WHERE id = 'chk_2001'");
    assert.deepEqual({ ...c }, { a: 26.5, b: 'bank_9', t: 'adr_1001' });
  },
});
