'use strict';
// End to end against recorded Mouseflow answers (tests/recorded/mouseflowApi.js,
// sample data written by hand in the shape of Mouseflow's API documentation,
// not captured from a real account): check, discover, a first sync of every
// stream into a DuckDB warehouse (with one rate limit answer on the way), then
// a new recording and a second sync.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createMouseflowApi, ORIGIN } = require('./recorded/mouseflowApi');
const connector = require('../main');

const api = createMouseflowApi();

runRecordedApiSuite({
  name: 'Mouseflow',
  type: 'source-mouseflow',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config: { email: api.email, api_key: ` ${api.key} `, region: 'us' },
  badConfig: { email: api.email, api_key: 'wrong' },
  badMessage: /Mouseflow refused the email and API key \(Invalid credentials\)/,
  streams: ['websites', 'recordings', 'pages', 'forms'],
  first: { websites: 2, recordings: 150, pages: 3, forms: 1 },
  // Recordings from the last one of each website less an hour; the page stats
  // and forms are read whole again.
  second: { websites: 2, recordings: 3, pages: 3, forms: 1 },
  after: async ({ n, warehouse, requests }) => {
    assert.ok(requests.some((r) => r.path === '/websites/w-a1/recordings' && r.query.get('offset') === '100'));
    assert.equal(await n('SELECT count(*) AS n FROM raw.recordings'), 151);
    const [r] = await warehouse("SELECT website_id AS w, tags AS t, variables AS v, starred AS s FROM raw.recordings WHERE id = 'w-a1-r5'");
    assert.deepEqual({ ...r, t: JSON.parse(r.t), v: JSON.parse(r.v) }, { w: 'w-a1', t: ['converted'], v: { plan: 'pro' }, s: false });
    const [p] = await warehouse("SELECT views::INTEGER AS v FROM raw.pages WHERE website_id = 'w-a1' AND display_url = '/shoes'");
    assert.equal(p.v, 70);
  },
});
