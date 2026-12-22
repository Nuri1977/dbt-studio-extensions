'use strict';
// End to end against recorded Intercom responses
// (tests/recorded/intercomApi.js): check, discover, a first sync of every
// stream into a DuckDB warehouse (with one rate limit answer on the way),
// then new and changed contacts and conversations and an incremental sync.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createIntercomApi } = require('./recorded/intercomApi');
const connector = require('../main');

const api = createIntercomApi();
const config = { access_token: api.token, region: 'us', start_date: '2025-01-01' };

runRecordedApiSuite({
  name: 'Intercom',
  type: 'source-intercom',
  connector,
  api: { origins: { 'https://api.intercom.io': api.handler }, advance: api.advance },
  config,
  badConfig: { ...config, access_token: 'wrong' },
  badMessage: /Intercom refused the access token: Access Token Invalid/,
  streams: ['admins', 'teams', 'tags', 'companies', 'contacts', 'conversations'],
  first: { admins: 8, teams: 3, tags: 12, companies: 180, contacts: 700, conversations: 420 },
  // The searches start a second before the saved cursor, so the newest
  // contact and conversation of the last sync come again.
  second: { admins: 8, teams: 3, tags: 12, companies: 181, contacts: 8, conversations: 8 },
  after: async ({ n, warehouse, requests }) => {
    assert.equal(await n('SELECT count(*) AS n FROM raw.contacts'), 704);
    assert.equal(await n("SELECT count(*) AS n FROM raw.contacts WHERE json_extract_string(custom_attributes, '$.plan') = 'enterprise'"), 3);
    assert.equal(await n("SELECT count(*) AS n FROM raw.conversations WHERE state = 'open'"), 100);
    const [c] = await warehouse("SELECT source_type, json_extract_string(contacts, '$[0]') AS contact, json_extract_string(tags, '$[0]') AS tag, typeof(created_at) AS ty FROM raw.conversations WHERE id = '900006'");
    assert.deepEqual(c, { source_type: 'conversation', contact: '661100000000000000000007', tag: 'Billing', ty: 'TIMESTAMP WITH TIME ZONE' });
    assert.equal(await n("SELECT count(*) AS n FROM raw.companies WHERE json_extract_string(tags, '$[0]') = 'VIP'"), 36);
    const searches = requests.filter((r) => r.path === '/contacts/search');
    assert.ok(searches.some((r) => r.body.pagination.starting_after), 'search pages were followed');
    assert.ok(searches.every((r) => r.body.sort.order === 'ascending'));
  },
});
