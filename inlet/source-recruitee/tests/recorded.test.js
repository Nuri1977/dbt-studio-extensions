'use strict';
// End to end against recorded Recruitee responses
// (tests/recorded/recruiteeApi.js, sample data written by hand in the shape of
// Recruitee's API reference, not captured from a real company): check,
// discover, a first sync of every stream into a DuckDB warehouse (with one
// rate limit answer on the way), then changes and an incremental sync.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createRecruiteeApi, ORIGIN } = require('./recorded/recruiteeApi');
const connector = require('../main');

const DAY = 86400000;
const api = createRecruiteeApi();
const MIDNIGHT = Math.floor(Date.now() / DAY) * DAY;
const config = { company_id: ` ${api.company} `, api_token: api.token, start_date: new Date(MIDNIGHT - 30 * DAY).toISOString().slice(0, 10) };

runRecordedApiSuite({
  name: 'Recruitee',
  type: 'source-recruitee',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config,
  badConfig: { ...config, api_token: 'wrong' },
  badMessage: /Recruitee refused the API token \(Unauthorized\)/,
  streams: ['offers', 'candidates', 'placements', 'departments'],
  // Candidates changed in the last 30 days: 240 of 360 (three pages), with
  // 320 placements.
  first: { offers: 6, candidates: 240, placements: 320, departments: 2 },
  // From a minute before the newest one read: that one again, the new
  // candidate and the hired one.
  second: { offers: 6, candidates: 3, placements: 4, departments: 2 },
  after: async ({ n, warehouse, requests }) => {
    const c = requests.filter((r) => r.path === `/c/${api.company}/candidates`);
    assert.ok(c[0].query.get('updated_after').startsWith(config.start_date));
    assert.ok(c.some((r) => r.query.get('offset') === '200'));
    assert.equal(await n('SELECT count(*) AS n FROM raw.placements WHERE hired_at IS NOT NULL'), 1);
    const [r] = await warehouse('SELECT offer_id::INTEGER AS o, disqualify_reason AS d FROM raw.placements WHERE id = 70000 + 354 * 2 + 1');
    assert.deepEqual(r, { o: 904, d: 'not_a_fit' });
  },
});
