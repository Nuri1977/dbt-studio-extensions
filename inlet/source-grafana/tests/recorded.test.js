'use strict';
// End to end against recorded Grafana responses (tests/recorded/grafanaApi.js,
// sample data written by hand in the shape of Grafana's HTTP API reference,
// not captured from a real Grafana): check, discover, a first sync of every
// stream into a DuckDB warehouse (with one rate limit answer on the way),
// then new and changed data and an incremental sync. Needs
// INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createGrafanaApi } = require('./recorded/grafanaApi');
const connector = require('../main');

const api = createGrafanaApi();
// The address typed with the sub-path and a slash at the end; an Admin
// token; annotations from the start date.
const config = { url: `${api.origin}/grafana/`, token: ` ${api.token} `, include_admin_streams: true, start_date: '2025-01-01', annotation_type: 'all', lookback_minutes: 60 };

runRecordedApiSuite({
  name: 'Grafana',
  type: 'source-grafana',
  connector,
  api: { origins: { [api.origin]: api.handler }, advance: api.advance },
  config,
  badConfig: { ...config, token: 'glsa_wrong' },
  badMessage: /Grafana at grafana\.example\.com\/grafana refused the token \(Invalid API key\)/,
  streams: ['organization', 'org_users', 'teams', 'folders', 'dashboards', 'library_panels', 'data_sources', 'service_accounts', 'alert_rules', 'contact_points', 'mute_timings', 'annotations'],
  // Everything once; annotations from the start date (2,640 of 3,000, one
  // every 20 minutes), paged back 1,000 at a time.
  first: { organization: 1, org_users: 40, teams: 12, folders: 30, dashboards: 1240, library_panels: 130, data_sources: 8, service_accounts: 5, alert_rules: 45, contact_points: 6, mute_timings: 3, annotations: 2640 },
  // Full refresh streams again (a new user, dashboard and alert rule);
  // annotations: the last hour before the saved cursor read again (4) and
  // the five new ones.
  second: { organization: 1, org_users: 41, teams: 12, folders: 30, dashboards: 1241, library_panels: 130, data_sources: 8, service_accounts: 5, alert_rules: 46, contact_points: 6, mute_timings: 3, annotations: 9 },
  after: async ({ n, requests }) => {
    assert.ok(requests.every((r) => r.path.startsWith('/grafana/api/')), 'every request under the sub-path');
    assert.ok(requests.every((r) => r.method === 'GET'), 'only reads');
    assert.equal(await n('SELECT count(*) AS n FROM raw.alert_rules WHERE is_paused'), 6, 'five paused, and one paused since');
    assert.equal(await n("SELECT count(*) AS n FROM raw.alert_rules WHERE for_duration IS NOT NULL"), 46);
  },
});
