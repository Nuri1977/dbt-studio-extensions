'use strict';
// End to end against recorded Kit responses (tests/recorded/kitApi.js, sample
// data written by hand in the shape of Kit's API v4 documentation, not captured
// from a real account): check, discover, a first sync of every stream into a
// DuckDB warehouse (with one rate limit answer on the way), then new data and
// an incremental sync. Needs INLET_DUCKDB_NODE_API (see
// ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createKitApi, ORIGIN } = require('./recorded/kitApi');
const connector = require('../main');

const api = createKitApi();
const config = { api_key: ` ${api.key}`, start_date: '2025-01-01' };

runRecordedApiSuite({
  name: 'Kit',
  type: 'source-kit',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config,
  badConfig: { ...config, api_key: 'wrong' },
  badMessage: /Kit refused the API key \(The API key is invalid\)/,
  streams: ['subscribers', 'tags', 'forms', 'sequences', 'broadcasts'],
  // 1,160 of 1,200 subscribers joined on or after the start date, over three pages.
  first: { subscribers: 1160, tags: 8, forms: 5, sequences: 3, broadcasts: 20 },
  // The newest one read again, and the six new ones.
  second: { subscribers: 7, tags: 8, forms: 5, sequences: 3, broadcasts: 21 },
  after: async ({ n, warehouse, requests }) => {
    assert.equal(await n('SELECT count(*) AS n FROM raw.subscribers'), 1166);
    assert.equal(await n("SELECT count(*) AS n FROM raw.subscribers WHERE created_at < TIMESTAMPTZ '2025-01-01 00:00:00+00'"), 0);
    const [s] = await warehouse("SELECT email_address AS e, state, fields->>'company' AS c FROM raw.subscribers WHERE id = 3045");
    assert.deepEqual(s, { e: 'reader45@example.com', state: 'inactive', c: 'Acme' });
    const [b] = await warehouse('SELECT email_template_id::INTEGER AS t, public FROM raw.broadcasts WHERE id = 94');
    assert.deepEqual(b, { t: 2, public: true });
    const subs = requests.filter((r) => r.path === '/v4/subscribers');
    assert.ok(subs.every((r) => r.query.get('status') === 'all' && r.query.get('per_page') === '500'));
    assert.equal(subs[0].query.get('created_after'), '2025-01-01T00:00:00.000Z');
  },
});
