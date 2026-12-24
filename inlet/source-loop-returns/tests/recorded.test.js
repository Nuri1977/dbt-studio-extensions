'use strict';
// End to end against recorded Loop Returns responses (tests/recorded/loopApi.js,
// sample data written by hand in the shape of Loop's developer documentation,
// not captured from a real shop): check, discover, a first sync of every
// stream into a DuckDB warehouse (with one rate limit answer on the way), then
// a closed return, a new one and an incremental sync.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createLoopApi, ORIGIN } = require('./recorded/loopApi');
const connector = require('../main');

const DAY = 86400000;
const api = createLoopApi();
const day = (t) => new Date(t).toISOString().slice(0, 10);
const config = { api_key: ` ${api.key} `, start_date: day(Date.now() - 90 * DAY) };

runRecordedApiSuite({
  name: 'Loop Returns',
  type: 'source-loop-returns',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config,
  badConfig: { ...config, api_key: 'wrong' },
  badMessage: /Loop refused the API key \(Unauthenticated\.\)/,
  streams: ['returns', 'return_line_items', 'return_exchanges'],
  first: { returns: 120, return_line_items: 240, return_exchanges: 30 },
  // Changed from a day before the newest change read: three returns, the
  // closed one and the new one, with their items; exchanges from a day before
  // the newest exchange read (on an older return), so that one and the new one.
  second: { returns: 5, return_line_items: 10, return_exchanges: 2 },
  after: async ({ n, warehouse, requests }) => {
    const r = requests.filter((q) => q.path === '/api/v1/warehouse/return/list');
    assert.ok(r.some((q) => q.query.get('from') === `${config.start_date} 00:00:00`));
    assert.ok(r.filter((q) => q.query.get('pageSize') === '100').every((q) => q.query.get('filter') === 'updated_at'));
    assert.ok(r.some((q) => q.query.get('cursor') === '100'));
    assert.equal(await n('SELECT count(*) AS n FROM raw.return_line_items'), 242);
    const [row] = await warehouse("SELECT state AS s, outcome AS o FROM raw.returns WHERE id = '40005'");
    assert.deepEqual(row, { s: 'closed', o: 'refund' });
  },
});
