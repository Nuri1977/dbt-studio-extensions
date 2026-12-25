'use strict';
// End to end against recorded Cal.com responses (tests/recorded/calComApi.js,
// sample data written by hand in the shape of Cal.com's API reference, not
// captured from a real account): check, discover, a first sync of every
// stream into a DuckDB warehouse (with one rate limit answer on the way), then
// a new booking and an incremental sync.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createCalComApi, ORIGIN } = require('./recorded/calComApi');
const connector = require('../main');

const DAY = 86400000;
const api = createCalComApi();
const day = (t) => new Date(t).toISOString().slice(0, 10);
const config = { api_key: ` ${api.key} `, start_date: day(Date.now() - 90 * DAY) };

runRecordedApiSuite({
  name: 'Cal.com',
  type: 'source-cal-com',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config,
  badConfig: { ...config, api_key: 'wrong' },
  badMessage: /Cal\.com \(api\.cal\.com\) refused the API key \(Invalid API key\)/,
  streams: ['bookings', 'event_types', 'schedules', 'teams', 'webhooks'],
  first: { bookings: 160, event_types: 2, schedules: 1, teams: 1, webhooks: 1 },
  // Changed in the day up to the newest one read (three), and the new one.
  second: { bookings: 4, event_types: 2, schedules: 1, teams: 1, webhooks: 1 },
  after: async ({ n, warehouse, requests }) => {
    const b = requests.filter((r) => r.path === '/v2/bookings');
    assert.equal(Date.parse(b[0].query.get('afterUpdatedAt')), Date.parse(config.start_date));
    assert.ok(b.some((r) => r.query.get('skip') === '100'));
    assert.equal(await n('SELECT count(*) AS n FROM raw.bookings'), 161);
    const [r] = await warehouse("SELECT status AS s, cancellation_reason AS c, event_type_slug AS e FROM raw.bookings WHERE id = 1003");
    assert.deepEqual(r, { s: 'cancelled', c: 'Moved', e: 'demo' });
  },
});
