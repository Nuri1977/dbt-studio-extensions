'use strict';
// End to end against recorded Shortcut responses (tests/recorded/shortcutApi.js,
// sample data written by hand in the shape of Shortcut's API reference, not
// captured from a real workspace): check, discover, a first sync of every
// stream into a DuckDB warehouse (with one rate limit answer on the way),
// then new and changed stories and an incremental sync. Needs
// INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createShortcutApi } = require('./recorded/shortcutApi');
const connector = require('../main');

const api = createShortcutApi();
const config = { api_token: ` ${api.token}\n`, start_date: '2025-01-01' };

runRecordedApiSuite({
  name: 'Shortcut',
  type: 'source-shortcut',
  connector,
  api: { origins: { [api.origin]: api.handler }, advance: api.advance },
  config,
  badConfig: { ...config, api_token: 'wrong' },
  badMessage: /Shortcut refused the API token \(Unauthorized\)/,
  streams: ['stories', 'epics', 'iterations', 'workflows', 'labels', 'members'],
  // 110 of 230 stories were updated on or after the start date.
  first: { stories: 110, epics: 15, iterations: 10, workflows: 2, labels: 8, members: 12 },
  // Stories: the one at the saved updated_at, read again, three new ones and
  // story 200, changed; the rest whole again with a new label and member.
  second: { stories: 5, epics: 15, iterations: 10, workflows: 2, labels: 9, members: 13 },
  after: async ({ n, warehouse, requests }) => {
    for (const r of requests) assert.ok([api.token, 'wrong'].includes(r.headers['shortcut-token']), r.path);
    assert.equal(await n('SELECT count(*) AS n FROM raw.stories'), 113);
    assert.equal(await n("SELECT count(*) AS n FROM raw.stories WHERE updated_at < TIMESTAMPTZ '2025-01-01 00:00:00+00'"), 0);
    const [s] = await warehouse('SELECT story_type, epic_id::INTEGER AS epic, iteration_id::INTEGER AS it, label_names::VARCHAR AS labels, estimate::INTEGER AS est, typeof(updated_at) AS ty FROM raw.stories WHERE id = 1121');
    assert.deepEqual(s, { story_type: 'bug', epic: 2001, it: 3001, labels: '["label-1"]', est: 2, ty: 'TIMESTAMP WITH TIME ZONE' });
    assert.equal((await warehouse('SELECT completed FROM raw.stories WHERE id = 1200'))[0].completed, true, 'the changed story, read again');
    const [e] = await warehouse('SELECT state, num_stories_total::INTEGER AS total, archived FROM raw.epics WHERE id = 2014');
    assert.deepEqual(e, { state: 'done', total: 24, archived: true });
    const [i] = await warehouse("SELECT status, start_date::VARCHAR AS d FROM raw.iterations WHERE name = 'Sprint 8'");
    assert.deepEqual(i, { status: 'started', d: '2025-04-09' });
    assert.equal(await n("SELECT json_array_length(states) AS n FROM raw.workflows WHERE name = 'Engineering'"), 4);
    const [m] = await warehouse("SELECT role, email_address, deactivated FROM raw.members WHERE mention_name = 'member11'");
    assert.deepEqual(m, { role: 'member', email_address: 'member11@example.com', deactivated: true });
    const search = requests.filter((r) => r.path === '/api/v3/search/stories');
    assert.equal(search[0].query.get('query'), 'updated:2025-01-01..*');
    assert.equal(search[0].query.get('page_size'), '25');
    assert.ok(search.some((r) => r.query.get('next') === '100'), 'paged with the next link');
    assert.equal(search[search.length - 1].query.get('query'), 'updated:2025-01-10..*', 'the incremental sync asks from the saved day');
  },
});
