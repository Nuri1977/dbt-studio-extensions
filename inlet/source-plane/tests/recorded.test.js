'use strict';
// End to end against recorded Plane answers (tests/recorded/planeApi.js,
// sample data written by hand in the shape of Plane's API reference, not
// captured from a real workspace): check, discover, a first sync of every
// stream into a DuckDB warehouse (with one rate limit answer on the way),
// then a changed and a new work item and a second sync.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createPlaneApi, ORIGIN } = require('./recorded/planeApi');
const connector = require('../main');

const api = createPlaneApi();

runRecordedApiSuite({
  name: 'Plane',
  type: 'source-plane',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config: { workspace: ' https://app.plane.so/acme/projects/ ', api_key: ' plane_api_recorded ' },
  badConfig: { workspace: 'acme', api_key: 'wrong' },
  badMessage: /Plane refused the API token \(Invalid api key\)/,
  streams: ['projects', 'work_items', 'states', 'labels', 'cycles'],
  first: { projects: 2, work_items: 208, states: 4, labels: 1, cycles: 1 },
  // No changed-since filter, so every stream is read whole again.
  second: { projects: 2, work_items: 209, states: 4, labels: 1, cycles: 1 },
  after: async ({ n, warehouse, requests }) => {
    assert.ok(requests.some((r) => r.path.endsWith('/p-web/work-items/') && r.query.get('cursor') === '100:2:0'));
    assert.equal(await n('SELECT count(*) AS n FROM raw.work_items'), 209);
    const [w] = await warehouse("SELECT name AS n, priority AS p, state AS s, json_extract_string(assignees, '$[0]') AS a, project AS pr FROM raw.work_items WHERE id = 'p-web-wi-1'");
    assert.deepEqual({ ...w }, { n: 'Work item 1 renamed', p: 'high', s: 's-todo', a: 'u-dana', pr: 'p-web' });
  },
});
