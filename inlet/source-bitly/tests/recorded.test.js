'use strict';
// End to end against recorded Bitly answers (tests/recorded/bitlyApi.js,
// sample data written by hand in the shape of Bitly's API reference, not
// captured from a real account): check, discover, a first sync of every stream
// into a DuckDB warehouse (with one rate limit answer on the way), then a new
// link and a second sync.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createBitlyApi, ORIGIN } = require('./recorded/bitlyApi');
const connector = require('../main');

const api = createBitlyApi();

runRecordedApiSuite({
  name: 'Bitly',
  type: 'source-bitly',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config: { access_token: ` ${api.token} ` },
  badConfig: { access_token: 'wrong' },
  badMessage: /Bitly refused the access token \(You are currently forbidden to access this resource\.\)/,
  streams: ['organizations', 'groups', 'bitlinks', 'campaigns', 'channels', 'qr_codes'],
  first: { organizations: 1, groups: 2, bitlinks: 122, campaigns: 1, channels: 1, qr_codes: 1 },
  // Links created after an hour before the newest one read, in whole seconds:
  // the newest of the first group, and the new one.
  second: { organizations: 1, groups: 2, bitlinks: 2, campaigns: 1, channels: 1, qr_codes: 1 },
  after: async ({ n, requests }) => {
    assert.ok(requests.some((r) => r.path === '/v4/groups/G1/bitlinks' && r.query.get('page') === '2'));
    assert.equal(await n("SELECT count(*) AS n FROM raw.bitlinks WHERE group_guid = 'G2'"), 3);
    assert.equal(await n("SELECT count(*) AS n FROM raw.bitlinks WHERE created_at > TIMESTAMPTZ '2020-01-01 00:00:00+00'"), 123);
  },
});
