'use strict';
// End to end against recorded Insightly responses
// (tests/recorded/insightlyApi.js, sample data written by hand in the shape
// of Insightly's API documentation, not captured from a real account):
// check, discover, a first sync of every stream into a DuckDB warehouse
// (with one rate limit answer on the way), then new data and an incremental
// sync. Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createInsightlyApi, ORIGIN } = require('./recorded/insightlyApi');
const connector = require('../main');

const DAY = 86400000;
const api = createInsightlyApi();
const day = (t) => new Date(t).toISOString().slice(0, 10);
const config = { api_key: ` ${api.key} `, pod: 'https://api.eu1.insightly.com', start_date: day(Date.now() - 365 * DAY) };

runRecordedApiSuite({
  name: 'Insightly',
  type: 'source-insightly',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config,
  badConfig: { ...config, api_key: 'wrong' },
  badMessage: /Insightly \(api\.eu1\.insightly\.com\) refused the API key \(Authorization has been denied/,
  streams: ['contacts', 'organisations', 'opportunities', 'leads', 'projects', 'tasks', 'users'],
  // Updated since the start date (not the 40 old contacts); 1,100 contacts
  // over three pages of 500.
  first: { contacts: 1100, organisations: 150, opportunities: 90, leads: 300, projects: 30, tasks: 600, users: 6 },
  // Updated after a minute before the newest one read: that one again and
  // the changed ones.
  second: { contacts: 4, organisations: 1, opportunities: 2, leads: 1, projects: 1, tasks: 1, users: 6 },
  after: async ({ n, warehouse, requests }) => {
    const c = requests.filter((r) => r.path === '/v3.1/Contacts/Search');
    assert.equal(c[0].query.get('updated_after_utc'), `${config.start_date}T00:00:00Z`);
    assert.ok(c.every((r) => r.query.get('top') === '500'));
    assert.equal(await n('SELECT count(*) AS n FROM raw.contacts'), 1101);
    const [o] = await warehouse('SELECT state, value, tags::VARCHAR AS tags, typeof(updated_at) AS ty FROM raw.opportunities WHERE id = 3000 ORDER BY updated_at DESC LIMIT 1');
    assert.deepEqual(o, { state: 'WON', value: 1000, tags: '[]', ty: 'TIMESTAMP WITH TIME ZONE' });
  },
});
