'use strict';
// End to end against recorded Businessmap answers (tests/recorded/businessmapApi.js,
// sample data written by hand in the shape of Businessmap's API v2 documentation,
// not captured from a real account): check, discover, a first sync of every
// stream into a DuckDB warehouse (with one rate limit answer on the way), then
// a changed and a new card and a second sync.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createBusinessmapApi, ORIGIN } = require('./recorded/businessmapApi');
const connector = require('../main');

const api = createBusinessmapApi();

runRecordedApiSuite({
  name: 'Businessmap',
  type: 'source-businessmap',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config: { subdomain: ' https://ACME.kanbanize.com ', api_key: ' bm_recorded_key ' },
  badConfig: { subdomain: 'acme', api_key: 'wrong' },
  badMessage: /Businessmap refused the API key \(Invalid API key\.\)/,
  streams: ['cards', 'boards', 'workspaces', 'users'],
  first: { cards: 420, boards: 2, workspaces: 1, users: 1 },
  // Cards from an hour before the last saved change: the last two of the
  // first sync again, and the changed and the new one.
  second: { cards: 4, boards: 2, workspaces: 1, users: 1 },
  after: async ({ n, warehouse, requests }) => {
    assert.ok(requests.some((r) => r.path === '/api/v2/cards' && r.query.get('page') === '3'));
    assert.equal(await n('SELECT count(*) AS n FROM raw.cards'), 421);
    const [c] = await warehouse('SELECT title AS t, board_id AS b, owner_user_id AS o, is_blocked AS bl FROM raw.cards WHERE card_id = 302');
    assert.deepEqual({ ...c }, { t: 'Card 2 moved', b: 1n, o: 7n, bl: false });
  },
});
