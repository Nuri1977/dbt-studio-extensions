'use strict';
// End to end against recorded Trello responses (tests/recorded/trelloApi.js):
// check, discover, a first sync of every stream of the open boards into a
// DuckDB warehouse (with one rate limit answer on the way), then new actions
// and cards and an incremental sync. Needs INLET_DUCKDB_NODE_API (see
// ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createTrelloApi } = require('./recorded/trelloApi');
const connector = require('../main');

const api = createTrelloApi();
const config = { api_key: api.key, token: api.token, start_date: '2025-01-01' };

runRecordedApiSuite({
  name: 'Trello',
  type: 'source-trello',
  connector,
  api: { origins: { 'https://api.trello.com': api.handler }, advance: api.advance },
  config,
  badConfig: { api_key: api.key, token: 'wrong' },
  badMessage: /Trello refused the API key and token: invalid key/,
  streams: ['boards', 'lists', 'cards', 'checklists', 'labels', 'members', 'actions'],
  // The two open boards; actions 2300 (three pages) + 200.
  first: { boards: 2, lists: 8, cards: 170, checklists: 23, labels: 12, members: 6, actions: 2500 },
  second: { boards: 2, lists: 8, cards: 172, checklists: 23, labels: 12, members: 6, actions: 5 },
  after: async ({ n, warehouse, requests }) => {
    assert.equal(await n('SELECT count(*) AS n FROM raw.actions'), 2505);
    assert.equal(await n("SELECT count(*) AS n FROM raw.actions WHERE type = 'commentCard' AND text IS NOT NULL"), 626);
    const [c] = await warehouse("SELECT name, comments::INTEGER AS comments, check_items::INTEGER AS items, json_array_length(label_ids)::INTEGER AS labels, due IS NOT NULL AS has_due FROM raw.cards WHERE name = 'Card 30 on Product roadmap'");
    assert.deepEqual(c, { name: 'Card 30 on Product roadmap', comments: 2, items: 4, labels: 1, has_due: true });
    assert.equal(await n("SELECT count(*) AS n FROM raw.boards WHERE closed"), 0);
    assert.ok(requests.filter((r) => /\/actions$/.test(r.path) && r.query.get('before')).length >= 2, 'actions were paged with before');
  },
});
