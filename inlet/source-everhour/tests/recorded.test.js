'use strict';
// End to end against recorded Everhour responses
// (tests/recorded/everhourApi.js, sample data written by hand in the shape of
// Everhour's API reference, not captured from a real account): check,
// discover, a first sync of every stream into a DuckDB warehouse (with one
// rate limit answer on the way), then new data and a second sync. Needs
// INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createEverhourApi, ORIGIN } = require('./recorded/everhourApi');
const connector = require('../main');

const api = createEverhourApi();

runRecordedApiSuite({
  name: 'Everhour',
  type: 'source-everhour',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config: { api_key: ` ${api.key} `, start_date: '2025-01-01' },
  badConfig: { api_key: 'wrong', start_date: '2025-01-01' },
  badMessage: /Everhour refused the API key \(Invalid API key\)/,
  streams: ['time_records', 'projects', 'tasks', 'clients', 'users'],
  first: { time_records: 600, projects: 4, tasks: 320, clients: 2, users: 3 },
  second: { time_records: 27, projects: 4, tasks: 320, clients: 2, users: 3 },
  after: async ({ n, warehouse, requests }) => {
    const [t] = await warehouse("SELECT strftime(date, '%Y-%m-%d') AS d, seconds, \"user\" AS u, task_id AS task, project_id AS p, comment, is_locked AS l FROM raw.time_records WHERE id = 500010");
    assert.deepEqual(t, { d: '2025-01-04', seconds: 2700n, u: 11n, task: 'ev:91000010', p: 'ev:9100', comment: 'Note 10', l: true });
    assert.equal(await n('SELECT count(*) AS n FROM raw.time_records'), 603);
    assert.equal(await n("SELECT count(*) AS n FROM raw.tasks WHERE project_id = 'ev:9100'"), 260);
    assert.equal(await n("SELECT count(*) AS n FROM raw.projects WHERE status = 'archived'"), 1);
    const time = requests.filter((r) => r.path === '/team/time');
    assert.ok(time.some((r) => r.query.get('page') === '2'), 'reads every page');
    assert.ok(time.some((r) => r.query.get('from') === '2025-07-12'), 'reads the last week again');
  },
});
