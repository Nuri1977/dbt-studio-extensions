'use strict';
// End to end against recorded EmailOctopus answers
// (tests/recorded/emailoctopusApi.js, sample data written by hand in the shape
// of EmailOctopus's API reference, not captured from a real account): check,
// discover, a first sync of every stream into a DuckDB warehouse (with one rate
// limit answer on the way), then a new contact and a second sync.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createEmailoctopusApi, ORIGIN } = require('./recorded/emailoctopusApi');
const connector = require('../main');

const api = createEmailoctopusApi();

runRecordedApiSuite({
  name: 'EmailOctopus',
  type: 'source-emailoctopus',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config: { api_key: ` ${api.key} ` },
  badConfig: { api_key: 'wrong' },
  badMessage: /EmailOctopus refused the API key \(Your API key is invalid\.\)/,
  streams: ['lists', 'contacts', 'campaigns'],
  first: { lists: 2, contacts: 125, campaigns: 3 },
  // No changed-since filter, so every stream is read whole again.
  second: { lists: 2, contacts: 126, campaigns: 3 },
  after: async ({ n, warehouse, requests }) => {
    assert.ok(requests.some((r) => /\/contacts$/.test(r.path) && r.query.get('starting_after') === 'c0000000-0000-4000-8000-000000000099'));
    assert.equal(await n('SELECT count(*) AS n FROM raw.contacts'), 126);
    const [l] = await warehouse("SELECT subscribed_count::INTEGER AS s, double_opt_in AS d FROM raw.lists WHERE name = 'List 1'");
    assert.deepEqual(l, { s: 5, d: true });
    const [c] = await warehouse("SELECT from_email_address AS f, status FROM raw.campaigns WHERE name = 'Campaign 0'");
    assert.deepEqual(c, { f: 'news@acme.example', status: 'draft' });
  },
});
