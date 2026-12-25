'use strict';
// End to end against recorded Userflow answers (tests/recorded/userflowApi.js,
// sample data written by hand in the shape of Userflow's API reference, not
// captured from a real environment): check, discover, a first sync of every
// stream into a DuckDB warehouse (with one rate limit answer on the way), then
// a new user and content session and a second sync.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createUserflowApi, ORIGIN } = require('./recorded/userflowApi');
const connector = require('../main');

const api = createUserflowApi();

runRecordedApiSuite({
  name: 'Userflow',
  type: 'source-userflow',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config: { api_key: ` ${api.key} ` },
  badConfig: { api_key: 'wrong' },
  badMessage: /Userflow refused the API key \(Invalid API key\)/,
  streams: ['users', 'groups', 'content', 'content_sessions'],
  first: { users: 140, groups: 3, content: 3, content_sessions: 90 },
  // No changed-since filter, so every stream is read whole again.
  second: { users: 141, groups: 3, content: 3, content_sessions: 91 },
  after: async ({ n, warehouse, requests }) => {
    assert.ok(requests.some((r) => r.path === '/users' && r.query.get('starting_after') === 'user-99'));
    assert.equal(await n('SELECT count(*) AS n FROM raw.users'), 141);
    const [u] = await warehouse("SELECT email AS e, attributes AS a FROM raw.users WHERE id = 'user-4'");
    assert.deepEqual({ ...u, a: JSON.parse(u.a).plan }, { e: 'sam4@app.example', a: 'team' });
    const [c] = await warehouse("SELECT published_version_id AS p FROM raw.content WHERE id = 'cnt-2'");
    assert.equal(c.p, null);
  },
});
