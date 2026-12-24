'use strict';
// End to end against recorded Freshservice responses
// (tests/recorded/freshserviceApi.js, sample data written by hand in the
// shape of Freshservice's API documentation, not captured from a real
// account): check, discover, a first sync of every stream into a DuckDB
// warehouse (with one rate limit answer on the way), then new data and an
// incremental sync.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createFreshserviceApi, ORIGIN } = require('./recorded/freshserviceApi');
const connector = require('../main');

const DAY = 86400000;
const api = createFreshserviceApi();
const day = (t) => new Date(t).toISOString().slice(0, 10);
const config = { domain: 'https://ACME.freshservice.com/', api_key: ` ${api.key} `, start_date: day(Date.now() - 60 * DAY) };

runRecordedApiSuite({
  name: 'Freshservice',
  type: 'source-freshservice',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config,
  badConfig: { ...config, api_key: 'wrong' },
  badMessage: /Freshservice \(acme\.freshservice\.com\) refused the API key \(You have to be logged in/,
  streams: ['tickets', 'problems', 'changes', 'requesters', 'agents', 'groups', 'departments', 'assets'],
  // Everything updated since the start date (30 of the 45 changes), 100 to
  // a page.
  first: { tickets: 250, problems: 30, changes: 30, requesters: 130, agents: 12, groups: 6, departments: 4, assets: 220 },
  // Tickets, problems and changes updated from a minute before the newest
  // one read: that one again and the changed ones. The rest whole.
  second: { tickets: 4, problems: 2, changes: 1, requesters: 130, agents: 12, groups: 6, departments: 4, assets: 221 },
  after: async ({ n, warehouse, requests }) => {
    const t = requests.filter((r) => r.path === '/api/v2/tickets');
    assert.equal(t[0].query.get('updated_since'), `${config.start_date}T00:00:00Z`);
    assert.ok(t.every((r) => r.query.get('per_page') === '100' && r.query.get('include') === 'stats'));
    assert.equal(await n('SELECT count(*) AS n FROM raw.tickets'), 251);
    const [r] = await warehouse('SELECT type, status::INTEGER AS status, json_extract_string(stats, \'$.first_responded_at\') IS NOT NULL AS responded, typeof(due_by) AS ty FROM raw.tickets WHERE id = 4');
    assert.deepEqual(r, { type: 'Service Request', status: 5, responded: true, ty: 'TIMESTAMP WITH TIME ZONE' });
  },
});
