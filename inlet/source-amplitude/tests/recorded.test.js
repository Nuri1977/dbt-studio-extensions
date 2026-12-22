'use strict';
// End to end against recorded Amplitude responses (tests/recorded/amplitudeApi.js):
// check, refused credentials, discover, a first sync of every stream into a
// DuckDB warehouse (events from zip archives of gzipped files, hours without
// data answered 404, one rate limit answer on the way), then newly uploaded
// events (some that happened days before) and an incremental sync. Needs
// INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createAmplitudeApi } = require('./recorded/amplitudeApi');
const connector = require('../main');

const api = createAmplitudeApi();
const HOUR = 3600000;

runRecordedApiSuite({
  name: 'Amplitude',
  type: 'source-amplitude',
  connector,
  api: { origins: { 'https://amplitude.com': api.handler }, advance: api.advance },
  config: api.config,
  badConfig: { ...api.config, secret_key: 'wrong' },
  badMessage: /Amplitude refused the API key and secret key: Invalid API key or secret key/,
  streams: ['events', 'event_types', 'annotations', 'cohorts', 'active_users', 'new_users', 'average_session_length'],
  // Events: 60 hours, 8 to 26 an hour, in 24-hour windows (the windows after
  // the last upload answer 404); daily figures: the start day to today.
  first: { events: 1002, event_types: 6, annotations: 3, cohorts: 2, active_users: 5, new_users: 5, average_session_length: 5 },
  // Events: the hour of the newest upload again (17), 72 new and 5 that
  // happened two days before they were uploaded; daily figures: three days
  // read again and today.
  second: { events: 94, event_types: 7, annotations: 3, cohorts: 2, active_users: 4, new_users: 4, average_session_length: 4 },
  after: async ({ n, warehouse, requests }) => {
    assert.equal(await n('SELECT count(*) AS n FROM raw.events'), 1079);
    assert.equal(await n("SELECT count(*) AS n FROM raw.events WHERE server_upload_time - event_time > INTERVAL 1 DAY"), 112 + 5, 'late events are read by when they were uploaded');
    const [e] = await warehouse("SELECT event_type, user_id, json_extract_string(user_properties, '$.plan') AS plan, strftime(server_upload_time, '%Y-%m-%d %H:%M:%S.%g') AS uploaded, insert_id FROM raw.events WHERE event_id = 1");
    assert.equal(e.event_type, 'Song Played');
    assert.equal(e.plan, 'premium');
    assert.match(e.uploaded, /^\d{4}-\d{2}-\d{2} 00:\d{2}:\d{2}\.\d{3}$/);
    assert.match(e.insert_id, /^ins-1-/);
    const [today] = await warehouse('SELECT users::INTEGER AS users FROM raw.active_users ORDER BY date DESC LIMIT 1');
    assert.equal(today.users, 171);
    const [c] = await warehouse("SELECT name, size::INTEGER AS size, archived FROM raw.cohorts WHERE id = 'coh_premium'");
    assert.deepEqual([c.name, c.size, c.archived], ['Premium listeners', 412, true]);
    const exports = requests.filter((q) => q.path === '/api/2/export');
    const latest = Math.floor((Date.now() - 2 * HOUR) / HOUR) * HOUR - HOUR;
    for (const q of exports) {
      const end = q.query.get('end');
      assert.ok(Date.UTC(+end.slice(0, 4), +end.slice(4, 6) - 1, +end.slice(6, 8), +end.slice(9, 11)) <= latest, `no export asks for the last two hours (${end})`);
    }
    assert.ok(new Set(exports.map((q) => q.query.toString())).size < exports.length, 'the 429 was waited out and the export asked for again');
    assert.ok(exports.some((q) => q.query.get('start').endsWith('T00') && q.query.get('end').endsWith('T23')), 'a whole day is T00 to T23');
  },
});
