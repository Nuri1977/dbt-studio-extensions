'use strict';
// End to end against recorded Teamwork.com responses
// (tests/recorded/teamworkApi.js, sample data written by hand in the shape of
// Teamwork's API documentation, not captured from a real site): check,
// discover, a first sync of every stream into a DuckDB warehouse (with one
// rate limit answer on the way), then new data and an incremental sync.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createTeamworkApi, ORIGIN } = require('./recorded/teamworkApi');
const connector = require('../main');

const DAY = 86400000;
const api = createTeamworkApi();
const day = (t) => new Date(t).toISOString().slice(0, 10);
const config = { site: 'acme', api_key: ` ${api.key} `, start_date: day(Date.now() - 90 * DAY) };

runRecordedApiSuite({
  name: 'Teamwork',
  type: 'source-teamwork',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config,
  badConfig: { ...config, api_key: 'wrong' },
  badMessage: /Teamwork \(acme\.teamwork\.com\) refused the API key \(Invalid API key\)/,
  streams: ['projects', 'tasks', 'milestones', 'time_entries', 'people', 'companies'],
  // 25 of the 30 projects (the rest were updated before the start date);
  // 1,200 tasks over three pages of 500; 800 time entries over two.
  first: { projects: 25, tasks: 1200, milestones: 25, time_entries: 800, people: 40, companies: 8 },
  // Updated after a minute before the newest one read: that one again and
  // the changed ones.
  second: { projects: 2, tasks: 4, milestones: 25, time_entries: 2, people: 40, companies: 8 },
  after: async ({ n, warehouse, requests }) => {
    const t = requests.filter((r) => r.path === '/projects/api/v3/tasks.json');
    assert.equal(t[0].query.get('updatedAfter'), `${config.start_date}T00:00:00Z`);
    assert.ok(t.every((r) => r.query.get('includeCompletedTasks') === 'true' && r.query.get('pageSize') === '500'));
    assert.equal(await n('SELECT count(*) AS n FROM raw.tasks'), 1201);
    const [r] = await warehouse('SELECT status, project_id::INTEGER AS p, parent_task_id::INTEGER AS parent, json_extract(assignees, \'$[0].id\')::INTEGER AS who FROM raw.tasks WHERE id = 5009');
    assert.deepEqual(r, { status: 'completed', p: 109, parent: 5008, who: 10 });
    const [p] = await warehouse('SELECT company_id::INTEGER AS c, tag_ids::VARCHAR AS tags FROM raw.projects WHERE id = 101');
    assert.deepEqual(p, { c: 11, tags: '[55]' });
  },
});
