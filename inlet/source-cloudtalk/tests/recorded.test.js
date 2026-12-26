'use strict';
// End to end against recorded CloudTalk answers (tests/recorded/cloudtalkApi.js,
// sample data written by hand in the shape of CloudTalk's API reference, not
// captured from a real account): check, discover, a first sync of every stream
// into a DuckDB warehouse (with one rate limit answer on the way), then a new
// call and a second sync.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createCloudtalkApi, ORIGIN } = require('./recorded/cloudtalkApi');
const connector = require('../main');

const api = createCloudtalkApi();

runRecordedApiSuite({
  name: 'CloudTalk',
  type: 'source-cloudtalk',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config: { key_id: ' ct_id_recorded ', key_secret: 'ct_secret_recorded' },
  badConfig: { key_id: 'ct_id_recorded', key_secret: 'wrong' },
  badMessage: /CloudTalk refused the API key \(Unauthorized\)/,
  streams: ['calls', 'contacts', 'agents'],
  first: { calls: 140, contacts: 5, agents: 2 },
  // Calls from a day before the last one read: that one again and the new
  // one; contacts and agents whole.
  second: { calls: 2, contacts: 5, agents: 2 },
  after: async ({ n, warehouse, requests }) => {
    assert.ok(requests.some((r) => r.path === '/api/calls/index.json' && r.query.get('page') === '2'));
    assert.equal(await n('SELECT count(*) AS n FROM raw.calls'), 141);
    const [c] = await warehouse("SELECT type AS t, contact_id::INTEGER AS k, agent_id::INTEGER AS a, recorded AS r FROM raw.calls WHERE id = 6001");
    assert.deepEqual({ ...c }, { t: 'incoming', k: 401, a: 2, r: false });
    const [k] = await warehouse("SELECT json_extract_string(emails, '$[0].email') AS e FROM raw.contacts WHERE id = 402");
    assert.equal(k.e, 'client2@mail.example');
  },
});
