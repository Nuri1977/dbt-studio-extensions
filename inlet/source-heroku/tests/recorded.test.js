'use strict';
// End to end against recorded Heroku responses (tests/recorded/herokuApi.js,
// sample data written by hand in the shape of Heroku's Platform API reference,
// not captured from a real account): check, discover, a first sync of every
// stream into a DuckDB warehouse (with one rate limit answer on the way), then
// a new release and an incremental sync.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createHerokuApi, ORIGIN } = require('./recorded/herokuApi');
const connector = require('../main');

const api = createHerokuApi();
const config = { api_key: ` ${api.key} `, start_date: '2020-01-01' };

runRecordedApiSuite({
  name: 'Heroku',
  type: 'source-heroku',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config,
  badConfig: { ...config, api_key: 'wrong' },
  badMessage: /Heroku refused the API key \(Invalid credentials provided\.\)/,
  streams: ['apps', 'releases', 'dynos', 'addons', 'pipelines', 'teams'],
  first: { apps: 4, releases: 2001, dynos: 12, addons: 5, pipelines: 1, teams: 1 },
  // The releases from a day before the newest one read (four per app) again, and the new one.
  second: { apps: 4, releases: 17, dynos: 12, addons: 5, pipelines: 1, teams: 1 },
  after: async ({ n, warehouse, requests }) => {
    assert.ok(requests.some((r) => (r.headers.range || '').startsWith('id ]rel-0-')));
    assert.equal(await n('SELECT count(*) AS n FROM raw.releases'), 2002);
    const [r] = await warehouse("SELECT app_id AS a, version::INTEGER AS v FROM raw.releases WHERE id = 'rel-2-0007'");
    assert.deepEqual(r, { a: 'app-0002', v: 7 });
  },
});
