'use strict';
// End to end against recorded Appcues answers (tests/recorded/appcuesApi.js,
// sample data written by hand in the shape of Appcues' API reference, not
// captured from a real account): check, discover, a first sync of every stream
// into a DuckDB warehouse (with one rate limit answer on the way), then a new
// flow and a second sync.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createAppcuesApi, ORIGIN } = require('./recorded/appcuesApi');
const connector = require('../main');

const api = createAppcuesApi();

runRecordedApiSuite({
  name: 'Appcues',
  type: 'source-appcues',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config: { account_id: api.account, api_key: api.key, api_secret: ` ${api.secret} `, region: 'us' },
  badConfig: { account_id: api.account, api_key: api.key, api_secret: 'wrong' },
  badMessage: /Appcues refused the API key and secret \(Invalid API key or secret\)/,
  streams: ['flows', 'checklists', 'pins', 'segments'],
  first: { flows: 24, checklists: 2, pins: 3, segments: 1 },
  // The lists have no changed-since filter or paging, so they are read whole.
  second: { flows: 25, checklists: 2, pins: 3, segments: 1 },
  after: async ({ n, warehouse }) => {
    assert.equal(await n('SELECT count(*) AS n FROM raw.flows'), 25);
    const [f] = await warehouse("SELECT state AS s, published AS p, tags AS t FROM raw.flows WHERE id = 'flow-4'");
    assert.deepEqual({ ...f, t: JSON.parse(f.t) }, { s: 'PUBLISHED', p: true, t: [{ id: 't1', name: 'onboarding' }] });
    const [s] = await warehouse("SELECT conditions AS c FROM raw.segments WHERE id = 'seg-1'");
    assert.equal(JSON.parse(s.c).and.length, 1);
  },
});
