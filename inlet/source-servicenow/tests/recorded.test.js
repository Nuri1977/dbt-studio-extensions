'use strict';
// End to end against recorded ServiceNow responses
// (tests/recorded/servicenowApi.js, sample data written by hand in the shape
// of ServiceNow's Table API documentation, not captured from a real
// instance): check, discover, a first sync of every stream into a DuckDB
// warehouse (with one rate limit answer on the way), then new data and an
// incremental sync.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createServiceNowApi, ORIGIN } = require('./recorded/servicenowApi');
const connector = require('../main');

const DAY = 86400000;
const api = createServiceNowApi();
const day = (t) => new Date(t).toISOString().slice(0, 10);
const config = { instance: 'acme.service-now.com', username: ` ${api.user} `, password: api.password, start_date: day(Date.now() - 60 * DAY) };

runRecordedApiSuite({
  name: 'ServiceNow',
  type: 'source-servicenow',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config,
  badConfig: { ...config, password: 'wrong' },
  badMessage: /ServiceNow \(acme\.service-now\.com\) refused the user name or password \(User Not Authenticated\)/,
  streams: ['incidents', 'problems', 'change_requests', 'requested_items', 'users', 'groups'],
  // Everything updated since the start date (not the 30 users updated 100
  // days ago); 2,300 incidents over three pages of 1,000.
  first: { incidents: 2300, problems: 40, change_requests: 60, requested_items: 150, users: 500, groups: 20 },
  // Records updated from a day before the newest one read (a day, for the
  // instance's time zone): incidents every 10 minutes (145), problems every
  // 6 hours (5), changes every 4 (7), items every hour (25), users every 2
  // (13), groups every day (2); and the changed ones.
  second: { incidents: 148, problems: 5, change_requests: 7, requested_items: 25, users: 14, groups: 2 },
  after: async ({ n, warehouse, requests }) => {
    const inc = requests.filter((r) => r.path === '/api/now/table/incident');
    assert.equal(inc[0].query.get('sysparm_query'), `sys_updated_on>=${config.start_date} 00:00:00^ORDERBYsys_updated_on^ORDERBYsys_id`);
    assert.deepEqual([...new Set(inc.map((r) => r.query.get('sysparm_offset')))].slice(0, 3), ['0', '1000', '2000']);
    assert.equal(await n('SELECT count(*) AS n FROM raw.incidents'), 2301);
    const [r] = await warehouse("SELECT number, state, active, closed_at, typeof(sys_updated_on) AS ty FROM raw.incidents WHERE sys_id = 'inc00000000000000000000000000012'");
    assert.equal(r.number, 'INC0000013');
    assert.equal(r.state, '6');
    assert.equal(r.active, false);
    assert.equal(r.closed_at, null);
    assert.equal(r.ty, 'TIMESTAMP WITH TIME ZONE');
  },
});
