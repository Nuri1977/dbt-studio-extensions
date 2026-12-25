'use strict';
// End to end against recorded AWeber responses (tests/recorded/aweberApi.js,
// sample data written by hand in the shape of AWeber's API 1.0 reference, not
// captured from a real account): sign-in with a refresh token, check,
// discover, a first sync of every stream into a DuckDB warehouse (with one
// rate limit answer on the way), then a new subscriber and a second sync.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createAweberApi, ORIGIN, AUTH_ORIGIN } = require('./recorded/aweberApi');
const connector = require('../main');

const api = createAweberApi();
const config = { client_id: ` ${api.clientId} `, client_secret: api.clientSecret, refresh_token: ` ${api.refresh} ` };

runRecordedApiSuite({
  name: 'AWeber',
  type: 'source-aweber',
  connector,
  api: { origins: { [ORIGIN]: api.handler, [AUTH_ORIGIN]: api.auth }, advance: api.advance },
  config,
  badConfig: { ...config, refresh_token: 'expired' },
  badMessage: /Invalid refresh token/,
  streams: ['accounts', 'lists', 'subscribers', 'broadcasts'],
  first: { accounts: 1, lists: 2, subscribers: 155, broadcasts: 3 },
  // AWeber has no changed-since filter, so every stream is read whole again.
  second: { accounts: 1, lists: 2, subscribers: 156, broadcasts: 3 },
  after: async ({ n, warehouse, requests }) => {
    assert.ok(requests.some((r) => r.path === '/1.0/accounts/1234/lists/11/subscribers' && r.query.get('ws.start') === '100'));
    assert.equal(await n('SELECT count(*) AS n FROM raw.subscribers'), 156);
    const [s] = await warehouse('SELECT list_id::INTEGER AS l, status AS s, unsubscribed_at IS NOT NULL AS u FROM raw.subscribers WHERE id = 11012');
    assert.deepEqual(s, { l: 11, s: 'unsubscribed', u: true });
    const [l] = await warehouse('SELECT account_id::INTEGER AS a, name AS n FROM raw.lists WHERE id = 12');
    assert.deepEqual(l, { a: 1234, n: 'Recipes' });
  },
});
