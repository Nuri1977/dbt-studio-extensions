'use strict';
// End to end against recorded Hotjar responses (tests/recorded/hotjarApi.js,
// sample data written by hand in the shape of Hotjar's API reference, not
// captured from a real site): check, discover, a first sync of every stream
// into a DuckDB warehouse (with one rate limit answer on the way), then new
// data and an incremental sync. Needs INLET_DUCKDB_NODE_API (see
// ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createHotjarApi } = require('./recorded/hotjarApi');
const connector = require('../main');

const api = createHotjarApi();
const config = { client_id: ` ${api.clientId}`, client_secret: `${api.clientSecret} `, site_id: ` ${api.siteId} `, start_date: '2025-01-01' };

runRecordedApiSuite({
  name: 'Hotjar',
  type: 'source-hotjar',
  connector,
  api: { origins: { [api.origin]: api.handler }, advance: api.advance },
  config,
  badConfig: { ...config, client_secret: 'wrong' },
  badMessage: /Client authentication failed|invalid_client/,
  streams: ['surveys', 'survey_responses'],
  // 430 responses over 6 surveys, 12 of each older than the start date.
  first: { surveys: 6, survey_responses: 358 },
  // Responses: the one at the saved created_time, read again, and the five
  // new over three surveys (one of them new).
  second: { surveys: 7, survey_responses: 6 },
  after: async ({ n, warehouse, requests }) => {
    assert.equal(await n('SELECT count(*) AS n FROM raw.survey_responses'), 363);
    assert.equal(await n("SELECT count(*) AS n FROM raw.survey_responses WHERE created_time < TIMESTAMPTZ '2025-01-01 00:00:00+00'"), 0);
    assert.deepEqual(await warehouse('SELECT survey_id::INTEGER AS s, count(*)::INTEGER AS n FROM raw.survey_responses GROUP BY 1 ORDER BY 1'), [
      { s: 880000, n: 30 }, { s: 880001, n: 38 }, { s: 880002, n: 48 }, { s: 880003, n: 59 }, { s: 880004, n: 68 }, { s: 880005, n: 118 }, { s: 880006, n: 2 },
    ], 'every survey keeps its own responses after the start date');
    const [r] = await warehouse("SELECT survey_id::INTEGER AS s, is_complete, user_id, country, answers->0->>'answer' AS nps, json_array_length(tags)::INTEGER AS tags FROM raw.survey_responses WHERE id = 'r-2-20'");
    assert.deepEqual(r, { s: 880002, is_complete: true, user_id: 'cust-20', country: 'US', nps: '9', tags: 1 });
    const [s] = await warehouse('SELECT site_id::INTEGER AS site, type, is_enabled, json_array_length(questions)::INTEGER AS q FROM raw.surveys WHERE id = 880004');
    assert.deepEqual(s, { site: api.siteId, type: 'popover', is_enabled: false, q: 2 });
    assert.ok(requests.some((r) => r.path === '/v1/oauth/token'), 'signed in with the client credentials');
    for (const x of requests.filter((r) => r.path !== '/v1/oauth/token')) assert.match(x.headers.authorization, /^Bearer recorded-access-token-\d+$/, x.path);
    const s5 = requests.filter((r) => r.path === `/v1/sites/${api.siteId}/surveys/880005/responses`);
    assert.ok(s5.some((r) => r.query.get('cursor') === '100'), 'the second page by next_cursor');
  },
});
