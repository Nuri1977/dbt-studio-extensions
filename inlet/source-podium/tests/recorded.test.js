'use strict';
// End to end against recorded Podium responses (tests/recorded/podiumApi.js,
// sample data written by hand in the shape of Podium's API v4 reference, not
// captured from a real organization): sign-in with a refresh token, check,
// discover, a first sync of every stream into a DuckDB warehouse (with one
// rate limit answer on the way), then a new contact and a second sync.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createPodiumApi, ORIGIN, AUTH_ORIGIN } = require('./recorded/podiumApi');
const connector = require('../main');

const api = createPodiumApi();
const config = { client_id: ` ${api.clientId} `, client_secret: api.clientSecret, refresh_token: ` ${api.refresh} ` };

runRecordedApiSuite({
  name: 'Podium',
  type: 'source-podium',
  connector,
  api: { origins: { [ORIGIN]: api.handler, [AUTH_ORIGIN]: api.auth }, advance: api.advance },
  config,
  badConfig: { ...config, refresh_token: 'expired' },
  badMessage: /The refresh token is invalid or expired/,
  streams: ['locations', 'contacts', 'conversations', 'reviews', 'invoices'],
  first: { locations: 2, contacts: 160, conversations: 70, reviews: 25, invoices: 30 },
  // Podium has no changed-since filter, so every stream is read whole again.
  second: { locations: 2, contacts: 161, conversations: 70, reviews: 25, invoices: 30 },
  after: async ({ n, warehouse, requests }) => {
    assert.ok(requests.some((r) => r.path === '/v4/contacts' && r.query.get('cursor') === Buffer.from('100').toString('base64')));
    assert.equal(await n('SELECT count(*) AS n FROM raw.contacts'), 161);
    const [c] = await warehouse("SELECT channel_type AS t, contact_uid AS c, location_uid AS l FROM raw.conversations WHERE uid = 'conv-3'");
    assert.deepEqual(c, { t: 'email', c: 'con-3', l: 'loc-1' });
    const [i] = await warehouse("SELECT amount::INTEGER AS a, paid_at IS NULL AS u FROM raw.invoices WHERE uid = 'inv-4'");
    assert.deepEqual(i, { a: 12900, u: true });
  },
});
