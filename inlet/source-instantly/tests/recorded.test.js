'use strict';
// End to end against recorded Instantly responses
// (tests/recorded/instantlyApi.js, sample data written by hand in the shape of
// Instantly's API v2 reference, not captured from a real workspace): check,
// discover, a first sync of every stream into a DuckDB warehouse (with one
// rate limit answer on the way), then a new email and an incremental sync.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createInstantlyApi, ORIGIN } = require('./recorded/instantlyApi');
const connector = require('../main');

const DAY = 86400000;
const api = createInstantlyApi();
const config = { api_key: ` ${api.key} `, start_date: new Date(Date.now() - 45 * DAY).toISOString().slice(0, 10) };

runRecordedApiSuite({
  name: 'Instantly',
  type: 'source-instantly',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config,
  badConfig: { ...config, api_key: 'wrong' },
  badMessage: /Instantly refused the API key \(Invalid API key\)/,
  streams: ['campaigns', 'leads', 'accounts', 'emails'],
  first: { campaigns: 3, leads: 230, accounts: 3, emails: 120 },
  // Emails of the hour before the newest one read, and the new one.
  second: { campaigns: 3, leads: 230, accounts: 3, emails: 2 },
  after: async ({ n, warehouse, requests }) => {
    const leads = requests.filter((r) => r.path === '/api/v2/leads/list');
    assert.ok(leads.every((r) => r.method === 'POST'));
    assert.ok(leads.some((r) => r.body && r.body.starting_after === 'lead-099'));
    assert.equal(await n('SELECT count(*) AS n FROM raw.emails'), 121);
    const [r] = await warehouse("SELECT campaign_id AS c, is_unread AS u FROM raw.emails WHERE id = 'em-0004'");
    assert.deepEqual(r, { c: 'cmp-1', u: false });
  },
});
