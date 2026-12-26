'use strict';
// End to end against recorded Dixa answers (tests/recorded/dixaApi.js, sample
// data written by hand in the shape of Dixa's API reference, not captured
// from a real organization): check, discover, a first sync of every stream
// into a DuckDB warehouse (with one rate limit answer on the way), then a new
// conversation and a second sync that reads conversations again from one day
// before the newest one saved.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createDixaApi, DEV, EXPORTS } = require('./recorded/dixaApi');
const connector = require('../main');

const api = createDixaApi();
const day = (t) => new Date(t).toISOString().slice(0, 10);
const start = day(api.today - 35 * 24 * 3600 * 1000);

runRecordedApiSuite({
  name: 'Dixa',
  type: 'source-dixa',
  connector,
  api: { origins: { [DEV]: api.dev, [EXPORTS]: api.exportsApi }, advance: api.advance },
  config: { api_token: ' dixa_recorded_token ', start_date: start },
  badConfig: { api_token: 'wrong', start_date: start },
  badMessage: /Dixa refused the API token \(Unauthorized\)/,
  streams: ['conversations', 'agents', 'end_users', 'queues', 'teams', 'tags'],
  first: { conversations: 120, agents: 130, end_users: 50, queues: 1, teams: 2, tags: 1 },
  // Conversations from the day before the newest one saved: 8 old and the new one.
  second: { conversations: 9, agents: 130, end_users: 50, queues: 1, teams: 2, tags: 1 },
  after: async ({ n, warehouse, requests }) => {
    assert.ok(requests.some((r) => r.path === '/v1/conversation_export' && r.query.get('created_after') === start));
    assert.ok(requests.some((r) => r.path === '/v1/agents' && r.query.get('pageKey') === '100'));
    assert.equal(await n('SELECT count(*) AS n FROM raw.conversations'), 121);
    const [c] = await warehouse("SELECT status AS s, json_extract_string(tags, '$[0]') AS t, closed_at IS NULL AS o FROM raw.conversations WHERE id = 5000");
    assert.deepEqual({ ...c }, { s: 'open', t: 'refund', o: true });
  },
});
