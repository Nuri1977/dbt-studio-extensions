'use strict';
// End to end against recorded Statuspage responses (tests/recorded/statuspageApi.js,
// sample data written by hand in the shape of Statuspage's API reference, not
// captured from a real account): check, discover, a first sync of every
// stream into a DuckDB warehouse (with a 420 and a 429 on the way), then new
// and changed data and an incremental sync. Needs INLET_DUCKDB_NODE_API (see
// ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createStatuspageApi } = require('./recorded/statuspageApi');
const connector = require('../main');

const api = createStatuspageApi();
// A key pasted with the OAuth word in front; subscribers and page access on.
const config = { api_key: ` OAuth ${api.apiKey} `, page_ids: '', lookback_minutes: 5, include_subscribers: true, subscriber_state: 'active', include_page_access: true };

runRecordedApiSuite({
  name: 'Statuspage',
  type: 'source-statuspage',
  connector,
  api: { origins: { [api.origin]: api.handler }, advance: api.advance },
  config,
  badConfig: { ...config, api_key: 'wrong' },
  badMessage: /Statuspage refused the API key \(Could not authenticate\)/,
  streams: ['pages', 'components', 'component_groups', 'incidents', 'incident_updates', 'subscribers', 'metrics', 'incident_templates', 'page_access_users', 'page_access_groups'],
  // Every page, component, group, metric, template and page access user and
  // group; incidents and their updates since nothing was saved; active
  // subscribers.
  first: { pages: 3, components: 148, component_groups: 5, incidents: 249, incident_updates: 496, subscribers: 273, metrics: 5, incident_templates: 10, page_access_users: 140, page_access_groups: 3 },
  // Full refresh streams again (a new component and two new subscribers);
  // incidents and updates: the new and the changed ones, and the one at the
  // saved cursor read again.
  second: { pages: 3, components: 149, component_groups: 5, incidents: 3, incident_updates: 3, subscribers: 275, metrics: 5, incident_templates: 10, page_access_users: 140, page_access_groups: 3 },
  after: async ({ n, requests }) => {
    assert.ok(requests.every((r) => r.headers.authorization === `OAuth ${api.apiKey}` || r.headers.authorization === 'OAuth wrong'), 'the key, trimmed, as OAuth on every request');
    assert.ok(requests.every((r) => r.method === 'GET'), 'only reads');
    assert.equal(await n('SELECT count(DISTINCT page_id) AS n FROM raw.incidents'), api.pageIds.length);
    assert.ok((await n("SELECT count(*) AS n FROM raw.incident_updates WHERE status = 'postmortem'")) >= 1, 'the new update is there');
  },
});
