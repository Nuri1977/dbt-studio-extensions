'use strict';
// End to end against recorded Buttondown answers (tests/recorded/buttondownApi.js,
// sample data written by hand in the shape of Buttondown's API reference, not
// captured from a real newsletter): check, discover, a first sync of every
// stream into a DuckDB warehouse (with one rate limit answer on the way), then
// a new subscriber and a second sync.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createButtondownApi, ORIGIN } = require('./recorded/buttondownApi');
const connector = require('../main');

const api = createButtondownApi();

runRecordedApiSuite({
  name: 'Buttondown',
  type: 'source-buttondown',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config: { api_key: ` ${api.key} ` },
  badConfig: { api_key: 'wrong' },
  badMessage: /Buttondown refused the API key \(Invalid token\.\)/,
  streams: ['subscribers', 'emails', 'tags'],
  first: { subscribers: 215, emails: 4, tags: 1 },
  // No changed-since filter, so every stream is read whole again.
  second: { subscribers: 216, emails: 4, tags: 1 },
  after: async ({ n, warehouse, requests }) => {
    assert.ok(requests.some((r) => r.path === '/v1/subscribers' && r.query.get('page') === '3'));
    assert.equal(await n('SELECT count(*) AS n FROM raw.subscribers'), 216);
    const [s] = await warehouse("SELECT email AS e, json_extract_string(metadata, '$.plan') AS p, utm_source AS u FROM raw.subscribers WHERE id = 's-1000'");
    assert.deepEqual({ ...s }, { e: 'reader0@mail.example', p: 'paid', u: 'twitter' });
  },
});
