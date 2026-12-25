'use strict';
// End to end against recorded Breezy HR responses
// (tests/recorded/breezyApi.js, sample data written by hand in the shape of
// Breezy's API reference, not captured from a real company): check, discover,
// a first sync of every stream into a DuckDB warehouse (with one rate limit
// answer on the way), then a new candidate and a second sync.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createBreezyApi, ORIGIN } = require('./recorded/breezyApi');
const connector = require('../main');
const hooks = require('../hooks');

const api = createBreezyApi();
hooks.forgetAccessTokens();
const config = { email: ` ${api.email} `, password: api.password, company_id: ` ${api.company} ` };

runRecordedApiSuite({
  name: 'Breezy HR',
  type: 'source-breezy-hr',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config,
  badConfig: { ...config, password: 'wrong' },
  badMessage: /Breezy HR refused the sign-in \(Invalid email or password\)/,
  streams: ['positions', 'candidates', 'pipelines'],
  // Published, closed and archived positions (not the draft), and their candidates.
  first: { positions: 4, candidates: 166, pipelines: 1 },
  second: { positions: 4, candidates: 167, pipelines: 1 },
  after: async ({ n, warehouse, requests }) => {
    assert.ok(requests.some((r) => r.path.endsWith('/pos0/candidates') && r.query.get('page') === '3'));
    assert.ok(api.signins() <= 2);
    assert.equal(await n("SELECT count(*) AS n FROM raw.positions WHERE state = 'archived'"), 1);
    const [r] = await warehouse("SELECT stage_name AS s, position_id AS p, location_country AS c FROM raw.candidates c JOIN raw.positions p ON p.id = c.position_id WHERE c.id = 'c0x3'");
    assert.deepEqual(r, { s: 'Hired', p: 'pos0', c: 'Germany' });
  },
});
