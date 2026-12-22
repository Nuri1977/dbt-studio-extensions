'use strict';
// End to end against recorded Mailchimp responses
// (tests/recorded/mailchimpApi.js): check, discover, a first sync of every
// stream into a DuckDB warehouse (with one rate limit answer on the way),
// then new and changed members and new campaigns, and an incremental sync.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createMailchimpApi } = require('./recorded/mailchimpApi');
const connector = require('../main');

const api = createMailchimpApi();
const config = { api_key: api.key, start_date: '2025-01-01' };

runRecordedApiSuite({
  name: 'Mailchimp',
  type: 'source-mailchimp',
  connector,
  api: { origins: { 'https://us21.api.mailchimp.com': api.handler }, advance: api.advance },
  config,
  badConfig: { api_key: 'wrongMailchimpKey-us21' },
  badMessage: /Mailchimp refused the API key: Your API key may be invalid/,
  streams: ['lists', 'list_members', 'campaigns', 'reports', 'automations'],
  // 1,250 + 300 + 40 members; 85 campaigns, of which 71 were sent.
  first: { lists: 3, list_members: 1590, campaigns: 85, reports: 71, automations: 4 },
  // Members: 6 new and 2 changed, and the newest of the last sync again;
  // campaigns: 2 new, and the newest again; reports: the new sent one, and
  // the newest again.
  second: { lists: 3, list_members: 9, campaigns: 3, reports: 2, automations: 4 },
  after: async ({ n, warehouse, requests }) => {
    assert.equal(await n('SELECT count(*) AS n FROM raw.list_members'), 1596);
    assert.equal(await n("SELECT count(*) AS n FROM raw.list_members WHERE list_id = 'f6g7h8i9j0' AND status = 'unsubscribed'"), 19);
    const [m] = await warehouse("SELECT email_address, json_extract_string(merge_fields, '$.LNAME') AS lname, json_extract_string(tags, '$[0]') AS tag, typeof(last_changed) AS ty FROM raw.list_members WHERE list_id = 'a1b2c3d4e5' AND web_id = 100008");
    assert.deepEqual(m, { email_address: 'member8.l0@example.com', lname: '8', tag: 'Customer', ty: 'TIMESTAMP WITH TIME ZONE' });
    assert.equal(await n("SELECT count(*) AS n FROM raw.campaigns WHERE status = 'save'"), 15);
    assert.equal(await n("SELECT count(*) AS n FROM raw.lists WHERE name = 'Customers' AND member_count = 281"), 1);
    const pages = requests.filter((r) => r.path === '/3.0/lists/a1b2c3d4e5/members');
    assert.ok(pages.some((r) => r.query.get('offset') === '1000'), 'the second page of members was read');
    assert.ok(pages.every((r) => r.query.get('since_last_changed').endsWith('+00:00')));
  },
});
