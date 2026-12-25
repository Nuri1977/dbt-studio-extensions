'use strict';
// End to end against recorded Smartlook answers (tests/recorded/smartlookApi.js,
// sample data written by hand in the shape of Smartlook's API reference, not
// captured from a real project): check, discover, a first sync of every stream
// into a DuckDB warehouse (with one rate limit answer on the way), then a new
// session and a second sync.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createSmartlookApi, ORIGIN } = require('./recorded/smartlookApi');
const connector = require('../main');

const api = createSmartlookApi();

runRecordedApiSuite({
  name: 'Smartlook',
  type: 'source-smartlook',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config: { api_token: ` ${api.token} `, region: 'eu' },
  badConfig: { api_token: 'wrong' },
  badMessage: /Smartlook refused the API token \(Invalid token\)/,
  streams: ['events', 'funnels', 'sessions'],
  first: { events: 130, funnels: 2, sessions: 160 },
  // Events and funnels are read whole; sessions from an hour before the last one (the two last and the new one).
  second: { events: 130, funnels: 2, sessions: 3 },
  after: async ({ n, warehouse, requests }) => {
    assert.ok(requests.some((r) => r.path === '/api/v1/events' && r.query.get('after') === '100'));
    assert.equal(await n('SELECT count(*) AS n FROM raw.sessions'), 161);
    const [s] = await warehouse("SELECT visitor_id AS v, properties AS p FROM raw.sessions WHERE id = 'ss-9'");
    assert.deepEqual({ ...s, p: JSON.parse(s.p) }, { v: 'vi-9', p: { plan: 'free' } });
    const [f] = await warehouse("SELECT steps AS s FROM raw.funnels WHERE id = 'fn-2'");
    assert.equal(JSON.parse(f.s).length, 2);
  },
});
