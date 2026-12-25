'use strict';
// End to end against recorded Reply.io responses (tests/recorded/replyApi.js,
// sample data written by hand in the shape of Reply's v1 API reference, not
// captured from a real account): check, discover, a first sync of every stream
// into a DuckDB warehouse (with one rate limit answer on the way), then a new
// sequence and person and a second sync.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createReplyApi, ORIGIN } = require('./recorded/replyApi');
const connector = require('../main');

const api = createReplyApi();

runRecordedApiSuite({
  name: 'Reply.io',
  type: 'source-reply-io',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config: { api_key: ` ${api.key} ` },
  badConfig: { api_key: 'wrong' },
  badMessage: /Reply\.io refused the API key \(Invalid API key\)/,
  streams: ['campaigns', 'people', 'email_accounts', 'templates'],
  first: { campaigns: 6, people: 230, email_accounts: 2, templates: 3 },
  // The v1 API has no changed-since filter, so every stream is read whole again.
  second: { campaigns: 7, people: 231, email_accounts: 2, templates: 3 },
  after: async ({ n, warehouse, requests }) => {
    assert.ok(requests.some((r) => r.path === '/v1/people' && r.query.get('page') === '3'));
    assert.equal(await n('SELECT count(*) AS n FROM raw.people'), 231);
    const [p] = await warehouse("SELECT first_name AS f, time_zone AS z, custom_fields AS c FROM raw.people WHERE id = 5005");
    assert.equal(p.f, 'Lead');
    assert.equal(p.z, 'America/Chicago');
    assert.deepEqual(JSON.parse(p.c), [{ key: 'Tier', value: 'A' }]);
    const [c] = await warehouse('SELECT replies_count::INTEGER AS r, email_account AS e FROM raw.campaigns WHERE id = 903');
    assert.deepEqual(c, { r: 3, e: 'sender2@sales.example' });
  },
});
