'use strict';
// End to end against recorded ConfigCat answers (tests/recorded/configcatApi.js,
// sample data written by hand in the shape of ConfigCat's API reference, not
// captured from a real organization): check, discover, a first sync of every
// stream into a DuckDB warehouse (with one rate limit answer on the way), then
// a new audit log entry and a second sync that reads the log from where the
// first one stopped.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createConfigcatApi, ORIGIN } = require('./recorded/configcatApi');
const connector = require('../main');

const api = createConfigcatApi();

runRecordedApiSuite({
  name: 'ConfigCat',
  type: 'source-configcat',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config: { username: ' cc_user_recorded ', password: 'cc_pass_recorded' },
  badConfig: { username: 'cc_user_recorded', password: 'wrong' },
  badMessage: /ConfigCat refused the credentials \(Unauthorized\)/,
  streams: ['products', 'environments', 'configs', 'settings', 'tags', 'audit_logs'],
  first: { products: 2, environments: 3, configs: 3, settings: 62, tags: 1, audit_logs: 40 },
  // The audit log from an hour before the newest entry saved: that one and the new one.
  second: { products: 2, environments: 3, configs: 3, settings: 62, tags: 1, audit_logs: 2 },
  after: async ({ n, warehouse, requests }) => {
    assert.ok(requests.some((r) => r.path === '/v1/configs/c-3/settings'));
    assert.equal(await n('SELECT count(*) AS n FROM raw.audit_logs'), 41);
    const [s] = await warehouse("SELECT key AS k, setting_type AS t, config_id AS c, json_extract_string(tags, '$[0].name') AS tag FROM raw.settings WHERE setting_id = 100");
    assert.deepEqual({ ...s }, { k: 'flag_0', t: 'string', c: 'c-1', tag: 'beta' });
    const [p] = await warehouse("SELECT organization_id AS o, reason_required AS r FROM raw.products WHERE product_id = 'p-1'");
    assert.deepEqual({ ...p }, { o: 'org-1', r: true });
  },
});
