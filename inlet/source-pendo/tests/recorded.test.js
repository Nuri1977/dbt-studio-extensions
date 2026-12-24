'use strict';
// End to end against recorded Pendo responses (tests/recorded/pendoApi.js,
// written by hand from Pendo's API reference, not captured from a real
// subscription): check, discover, a first sync of every stream into a DuckDB
// warehouse (with one rate limit answer on the way), then a new day of
// activity and guide events and an incremental sync. Needs
// INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createPendoApi, ORIGIN } = require('./recorded/pendoApi');
const connector = require('../main');

const api = createPendoApi();
const config = { region: 'us', integration_key: ` ${api.key} `, start_date: api.firstDay, window_days: 7 };

runRecordedApiSuite({
  name: 'Pendo',
  type: 'source-pendo',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config,
  badConfig: { ...config, integration_key: 'wrong' },
  badMessage: /Pendo refused the integration key \(Forbidden: invalid integration key\)/,
  streams: ['pages', 'features', 'guides', 'track_types', 'visitors', 'accounts', 'visitor_activity', 'guide_events'],
  // 45 days of activity (20 visitors a day) and guide events (6 a day),
  // asked for seven days at a time; the lists and aggregations whole.
  first: { pages: 40, features: 60, guides: 12, track_types: 5, visitors: 300, accounts: 80, visitor_activity: 900, guide_events: 270 },
  // From the last day read on: that day again (20 rows, one changed, and 6
  // events) and today (21 visitors, 4 events); the rest whole.
  second: { pages: 40, features: 60, guides: 13, track_types: 5, visitors: 301, accounts: 80, visitor_activity: 41, guide_events: 10 },
  after: async ({ n, warehouse, requests }) => {
    assert.equal(await n("SELECT count(*) AS n FROM raw.visitor_activity"), 921, "the day read again replaced its rows");
    assert.equal(await n("SELECT count(*) AS n FROM raw.guide_events"), 274);
    const [y] = await warehouse("SELECT num_events::INTEGER AS e, account_id FROM raw.visitor_activity WHERE visitor_id = 'visitor-0' ORDER BY day DESC LIMIT 1 OFFSET 1");
    assert.ok(y.e > 100, "yesterday's changed count");
    assert.equal(await n("SELECT count(*) AS n FROM raw.visitor_activity WHERE account_id = ''"), (await n("SELECT count(*) AS n FROM raw.visitor_activity WHERE visitor_id IN ('visitor-4', 'visitor-9', 'visitor-14', 'visitor-19')")), "no account, an empty key part");
    const [v] = await warehouse("SELECT account_id, last_operating_system, agent_metadata->>'email' AS email, typeof(first_visit) AS ty FROM raw.visitors WHERE visitor_id = 'visitor-3'");
    assert.deepEqual(v, { account_id: "account-3", last_operating_system: "Mac OS X", email: "v3@example.com", ty: "TIMESTAMP WITH TIME ZONE" });
    assert.equal((await warehouse("SELECT step_count::INTEGER AS s FROM raw.guides WHERE id = 'gd0002'"))[0].s, 3);
    // Requests: the integration key header; aggregations by dayRange windows.
    assert.ok(requests.filter((r) => r.headers["x-pendo-integration-key"] !== "wrong").every((r) => r.headers["x-pendo-integration-key"] === api.key));
    const series = requests.filter((r) => r.path === "/api/v1/aggregation" && r.body.request.pipeline[0].source.events !== undefined).map((r) => r.body.request.pipeline[0].source.timeSeries);
    assert.equal(series[0].period, "dayRange");
    assert.equal(series[0].first, Date.parse(api.firstDay));
    assert.equal(series[0].count, 7);
    assert.ok(series.every((s) => s.count >= 1 && s.count <= 7));
  },
});
