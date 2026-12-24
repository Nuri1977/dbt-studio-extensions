'use strict';
// End to end against recorded FullStory responses (tests/recorded/fullstoryApi.js,
// sample data written by hand in the shape of FullStory's API reference, not
// captured from a real org): check, discover, a first sync of every stream
// into a DuckDB warehouse (with one rate limit answer on the way), then new
// data and a second sync. Needs INLET_DUCKDB_NODE_API (see
// ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createFullstoryApi } = require('./recorded/fullstoryApi');
const connector = require('../main');

const api = createFullstoryApi();
const config = { api_key: ` ${api.key} `, region: 'us' };

runRecordedApiSuite({
  name: 'FullStory',
  type: 'source-fullstory',
  connector,
  api: { origins: { [api.origin]: api.handler }, advance: api.advance },
  config,
  badConfig: { ...config, api_key: 'wrong' },
  badMessage: /FullStory refused the API key \(Unauthorized\)/,
  streams: ['segments', 'users', 'sessions'],
  // Sessions of the 46 identified users of 70 (1 to 4 each).
  first: { segments: 130, users: 70, sessions: 113 },
  // All full refresh: a new segment, a new user with three sessions and one
  // more session for cust-1.
  second: { segments: 131, users: 71, sessions: 117 },
  after: async ({ n, warehouse, requests }) => {
    for (const r of requests) assert.ok([`Basic ${api.key}`, 'Basic wrong'].includes(r.headers.authorization), r.path);
    assert.equal(await n("SELECT count(*) AS n FROM raw.users WHERE uid = ''"), 24);
    const [u] = await warehouse("SELECT display_name, email, properties->>'plan' AS plan FROM raw.users WHERE uid = 'cust-5'");
    assert.deepEqual(u, { display_name: 'Customer 5', email: 'cust5@example.com', plan: 'pro' });
    const [s] = await warehouse("SELECT uid, user_id, created_time::VARCHAR AS t, fs_url FROM raw.sessions WHERE session_id = '5000000000501'");
    assert.deepEqual(s, { uid: 'cust-5', user_id: '4800000005', t: '2025-01-06 01:00:00+00', fs_url: 'https://app.fullstory.com/ui/o-1ABC-na1/session/4800000005:5000000000501' });
    assert.equal(await n("SELECT count(*) AS n FROM raw.segments WHERE creator = 'FullStory'"), 4);
    const sessions = requests.filter((r) => r.path === '/sessions/v2');
    assert.ok(sessions.every((r) => /^cust-\d+$/.test(r.query.get('uid'))), 'only identified users, by uid');
    assert.deepEqual([...new Set(requests.filter((r) => r.path === '/v2/users').map((r) => r.query.get('page_token')))], [null, '25', '50'], 'users in pages of 25 by token');
  },
});
