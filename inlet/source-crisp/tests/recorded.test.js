'use strict';
// End to end against recorded Crisp responses (tests/recorded/crispApi.js,
// sample data written by hand in the shape of Crisp's REST API v1 reference,
// not captured from a real website): check, discover, a first sync of every
// stream into a DuckDB warehouse (with one rate limit answer on the way), then
// a new conversation and profile and a second sync.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createCrispApi, ORIGIN } = require('./recorded/crispApi');
const connector = require('../main');

const api = createCrispApi();

runRecordedApiSuite({
  name: 'Crisp',
  type: 'source-crisp',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  // The website ID pasted in capitals.
  config: { identifier: api.identifier, key: ` ${api.key} `, website_id: api.website.toUpperCase(), tier: 'plugin' },
  badConfig: { identifier: api.identifier, key: 'wrong', website_id: api.website },
  badMessage: /Crisp refused the token \(invalid_session\)/,
  streams: ['website', 'operators', 'conversations', 'messages', 'people'],
  first: { website: 1, operators: 2, conversations: 45, messages: 202, people: 30 },
  // Crisp has no changed-since filter, so every stream is read whole again.
  second: { website: 1, operators: 2, conversations: 46, messages: 205, people: 31 },
  after: async ({ n, warehouse, requests }) => {
    assert.ok(requests.some((r) => r.path.endsWith('/conversation/session_0000/messages') && r.query.get('timestamp_before')));
    assert.equal(await n("SELECT count(*) AS n FROM raw.messages WHERE session_id = 'session_0000'"), 70);
    const [f] = await warehouse("SELECT content AS c, content_text AS x, type AS t FROM raw.messages WHERE fingerprint = 5001");
    assert.equal(f.t, 'file');
    assert.equal(f.x, null);
    assert.equal(JSON.parse(f.c).name, 'invoice.pdf');
    const [m] = await warehouse("SELECT content AS c, content_text AS x FROM raw.messages WHERE fingerprint = 7002");
    assert.deepEqual(m, { c: null, x: 'Message 2 of 7' });
    const [c] = await warehouse("SELECT email AS e, unread_visitor::INTEGER AS u, assigned_user_id AS a FROM raw.conversations WHERE session_id = 'session_0007'");
    assert.deepEqual(c, { e: 'v7@mail.example', u: 1, a: 'op-1' });
  },
});
