'use strict';
// End to end against recorded Basecamp responses (tests/recorded/basecampApi.js,
// written by hand from Basecamp's API reference, not captured from a real
// account): Launchpad's token endpoint and the API. Check, discover, a first
// sync of every stream into a DuckDB warehouse (with one rate limit answer on
// the way), then new and changed data and an incremental sync. Needs
// INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createBasecampApi, API, LAUNCHPAD } = require('./recorded/basecampApi');
const hooks = require('../hooks');
const connector = require('../main');

const api = createBasecampApi();
// The account as the address of a signed-in page, pasted as it is.
const config = { account_id: ' https://3.basecamp.com/999999999/projects ', auth_type: 'oauth', client_id: api.clientId, client_secret: api.clientSecret, refresh_token: api.refreshToken, contact: 'data-team@example.com', start_date: '2025-01-01' };

runRecordedApiSuite({
  name: 'Basecamp',
  type: 'source-basecamp',
  connector,
  api: {
    origins: { [LAUNCHPAD]: api.launchpad, [API]: api.api },
    advance: () => {
      api.advance();
      hooks.forgetAccessTokens();
    },
  },
  config,
  badConfig: { ...config, refresh_token: 'recorded-basecamp-refresh-revoked' },
  badMessage: /Basecamp \(Launchpad\) refused the sign-in: The refresh token is not valid\. .*paste the new refresh token/,
  streams: ['projects', 'people', 'todolists', 'todos', 'messages', 'comments', 'documents', 'uploads', 'schedule_entries', 'card_table_cards', 'checkin_answers'],
  // Every project (12 active, 3 archived) and person; recordings changed on
  // or after the start date (the older ones of each kind are left out).
  first: { projects: 15, people: 40, todolists: 50, todos: 800, messages: 100, comments: 1300, documents: 70, uploads: 60, schedule_entries: 75, card_table_cards: 175, checkin_answers: 120 },
  // In each incremental stream the newest record of the first sync again
  // (the cursor is inclusive), and the new and changed ones: three new and
  // two changed to-dos, a new comment and a changed card. The message moved
  // to the trash leaves the active list, so it is not read. Projects and
  // people are read whole.
  second: { projects: 16, people: 41, todolists: 1, todos: 6, messages: 1, comments: 2, documents: 1, uploads: 1, schedule_entries: 1, card_table_cards: 2, checkin_answers: 1 },
  after: async ({ n, warehouse, requests }) => {
    assert.equal(await n('SELECT count(*) AS n FROM raw.todos'), 803);
    const [t] = await warehouse("SELECT completed, project_id::VARCHAR AS project_id, parent_type, typeof(updated_at) AS ty FROM raw.todos WHERE title = 'To-do 150'");
    assert.deepEqual(t, { completed: true, project_id: '2085958006', parent_type: 'Todolist', ty: 'TIMESTAMP WITH TIME ZONE' });
    assert.equal((await warehouse("SELECT content FROM raw.todos WHERE title = 'To-do 151'"))[0].content, 'To-do 151 (renamed)');
    const [todo] = await warehouse("SELECT json_array_length(assignee_ids)::INTEGER AS a, due_on::VARCHAR AS due, creator_name FROM raw.todos WHERE title = 'To-do 200'");
    assert.deepEqual(todo, { a: 1, due: '2025-06-30', creator_name: 'Person 0' });
    const [card] = await warehouse("SELECT completed, column_title FROM raw.card_table_cards WHERE title = 'Card 77'");
    assert.deepEqual(card, { completed: true, column_title: 'Done' });
    assert.equal(await n("SELECT count(*) AS n FROM raw.projects WHERE status = 'archived'"), 3);
    assert.equal((await warehouse("SELECT json_array_length(dock)::INTEGER AS d FROM raw.projects WHERE name = 'Project 0'"))[0].d, 3);
    assert.equal(await n('SELECT count(*) AS n FROM raw.people WHERE client'), 6);
    const [up] = await warehouse("SELECT filename, byte_size::INTEGER AS byte_size, width::INTEGER AS width FROM raw.uploads WHERE title = 'file-20.pdf'");
    assert.deepEqual(up, { filename: 'file-20.png', byte_size: 21504, width: 800 });

    const apiRequests = requests.filter((r) => r.path.startsWith('/999999999/'));
    assert.ok(apiRequests.every((r) => r.headers['user-agent'] === 'Rosetta Inlet (data-team@example.com)'), 'every request names the app and a contact');
    assert.ok(apiRequests.filter((r) => r.headers.authorization !== 'Bearer recorded-basecamp-pat').every((r) => /^Bearer recorded-basecamp-access-\d+$/.test(r.headers.authorization)));
    const todos = apiRequests.filter((r) => r.path === '/999999999/projects/recordings.json' && r.query.get('type') === 'Todo');
    assert.ok(todos.every((r) => r.query.get('sort') === 'updated_at' && r.query.get('direction') === 'desc' && r.query.get('status') === 'active' && !r.query.has('bucket')));
    assert.ok(todos.some((r) => r.query.get('page') === '9'), 'to-dos were paged with the Link header (geared pages)');
    assert.equal(todos.filter((r) => !r.query.has('page')).length, 2, 'one first page each sync');
    const secondSync = todos.slice(todos.findLastIndex((r) => !r.query.has('page')));
    assert.equal(secondSync.length, 1, 'the incremental sync stops after the first page that reaches back past the cursor');
    const tokens = requests.filter((r) => r.path === '/authorization/token' && r.body.refresh_token === api.refreshToken);
    assert.ok(tokens.length >= 2 && tokens.every((r) => r.body.grant_type === 'refresh_token' && r.body.client_id === api.clientId));
  },
});
