'use strict';
// End to end against recorded Segment responses (tests/recorded/segmentApi.js,
// sample data written by hand in the shape of Segment's API reference, not
// captured from a real workspace): check, discover, a first sync of every
// stream into a DuckDB warehouse (with one rate limit answer on the way),
// then new data and an incremental sync. Needs INLET_DUCKDB_NODE_API (see
// ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createSegmentApi } = require('./recorded/segmentApi');
const connector = require('../main');

const api = createSegmentApi();
const config = { token: ` ${api.token} `, region: 'us', audit_events: true, start_date: '2025-01-01' };

runRecordedApiSuite({
  name: 'Segment',
  type: 'source-segment',
  connector,
  api: { origins: { [api.origin]: api.handler }, advance: api.advance },
  config,
  badConfig: { ...config, token: 'wrong' },
  badMessage: /Segment refused the Public API token \(Unauthorized\)/,
  streams: ['sources', 'destinations', 'warehouses', 'tracking_plans', 'users', 'audit_events'],
  // 480 of 600 audit events are on or after the start date.
  first: { sources: 7, destinations: 15, warehouses: 2, tracking_plans: 4, users: 260, audit_events: 480 },
  // Audit events: the one at the saved timestamp, read again, and the five new.
  second: { sources: 7, destinations: 16, warehouses: 2, tracking_plans: 4, users: 261, audit_events: 6 },
  after: async ({ n, warehouse, requests }) => {
    for (const table of ['sources', 'destinations', 'warehouses']) {
      const cols = (await warehouse(`SELECT column_name FROM information_schema.columns WHERE table_schema = 'raw' AND table_name = '${table}'`)).map((r) => r.column_name);
      assert.ok(!cols.some((c) => /setting|write_?key|password/i.test(c)), `${table} keeps no settings or keys`);
    }
    const [s] = await warehouse("SELECT catalog_name, enabled, labels::VARCHAR AS labels FROM raw.sources WHERE id = 'src0'");
    assert.deepEqual(s, { catalog_name: 'Javascript', enabled: true, labels: '[{"key":"env","value":"prod"}]' });
    assert.equal(await n("SELECT count(*) AS n FROM raw.destinations WHERE catalog_slug = 'amplitude'"), 6);
    assert.deepEqual(await warehouse('SELECT name, catalog_name FROM raw.warehouses ORDER BY id'), [{ name: 'Main Snowflake', catalog_name: 'Snowflake' }, { name: 'Analytics BQ', catalog_name: 'BigQuery' }]);
    assert.equal((await warehouse("SELECT type FROM raw.tracking_plans WHERE id = 'tp3'"))[0].type, 'TEMPLATE');
    assert.equal(await n('SELECT count(*) AS n FROM raw.audit_events'), 485);
    const [a] = await warehouse("SELECT type, actor_email, resource_name FROM raw.audit_events WHERE id = 'ae00000200'");
    assert.deepEqual(a, { type: 'Source Created', actor_email: 'user2@example.com', resource_name: 'Source 4' });
    const users = requests.filter((r) => r.path === '/users');
    assert.ok(users.every((r) => r.query.get('pagination.count') === '200'));
    assert.equal(users.filter((r) => r.query.get('pagination.cursor')).length >= 1, true, 'the second page by its cursor');
    assert.equal(requests.find((r) => r.path === '/audit-events').query.get('startTime'), '2025-01-01T00:00:00.000Z');
  },
});
