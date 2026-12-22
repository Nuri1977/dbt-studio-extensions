'use strict';
// End to end against recorded Google Analytics Data API responses
// (tests/recorded/ga4Api.js): a service account key signed in by JWT, check,
// discover (with a custom report checked against the property's metadata),
// a first sync of the last 14 days of two properties into a DuckDB
// warehouse, then yesterday's numbers changed and an incremental sync.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createGa4Api } = require('./recorded/ga4Api');
const { REPORTS } = require('../lib/ga4Source');
const connector = require('../main');

const DAY = 86400000;
const iso = (t) => new Date(t).toISOString().slice(0, 10);
const today = iso(Date.now());
const start = iso(Date.now() - 13 * DAY);
const again = iso(Date.now() - 2 * DAY);
const api = createGa4Api();
const custom = { name: 'plans_by_landing_page', dimensions: ['landingPage', 'customEvent:plan'], metrics: ['sessions', 'keyEvents', 'customEvent:credits_used'] };
const config = {
  credentials: { auth_type: 'service_account', service_account_key: JSON.stringify(api.serviceAccount) },
  property_ids: ['123456789', 'properties/987654321'],
  start_date: start,
  lookback_days: 2,
  window_days: 7,
  custom_reports: [custom],
};
const all = [...REPORTS, custom];
const counts = (from) => Object.fromEntries(all.map((r) => [r.name, api.count(r.dimensions, from, today)]));
const yesterday = iso(Date.now() - DAY);

runRecordedApiSuite({
  name: 'Google Analytics 4',
  type: 'source-google-analytics',
  connector,
  api: { origins: api.origins, advance: api.advance },
  config,
  badConfig: { ...config, property_ids: ['555'] },
  badMessage: /sufficient permissions for this property.*add inlet-reader@rosetta-recorded\.iam\.gserviceaccount\.com as a Viewer/,
  streams: all.map((r) => r.name),
  first: counts(start),
  second: counts(again),
  after: async ({ warehouse, n }) => {
    assert.equal(await n('SELECT count(*) AS n FROM raw.traffic_sources'), api.count(REPORTS[1].dimensions, start, today), 'the days read again are kept once');
    const cols = (await warehouse("SELECT column_name, data_type FROM information_schema.columns WHERE table_schema = 'raw' AND table_name = 'plans_by_landing_page' ORDER BY ordinal_position")).map((r) => `${r.column_name}:${r.data_type}`);
    assert.deepEqual(cols.slice(0, 7), ['property_id:VARCHAR', 'date:DATE', 'landing_page:VARCHAR', 'custom_event_plan:VARCHAR', 'sessions:BIGINT', 'key_events:DOUBLE', 'custom_event_credits_used:BIGINT']);
    const [before] = await warehouse(`SELECT sessions FROM raw.daily_overview WHERE property_id = '123456789' AND date = DATE '${yesterday}'`);
    assert.ok(before && Number(before.sessions) > 0);
    assert.equal(await n("SELECT count(DISTINCT property_id) AS n FROM raw.events"), 2);
  },
});
