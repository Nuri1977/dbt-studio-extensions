'use strict';
// End to end against recorded Wistia responses (tests/recorded/wistiaApi.js,
// sample data written by hand in the shape of Wistia's Data API documentation,
// not captured from a real account): check, discover, a first sync of every
// stream into a DuckDB warehouse (with one rate limit answer on the way), then
// new data and an incremental sync. Needs INLET_DUCKDB_NODE_API (see
// ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createWistiaApi, ORIGIN } = require('./recorded/wistiaApi');
const connector = require('../main');

const api = createWistiaApi();
const config = { api_token: ` ${api.token} `, start_date: '2025-01-01' };

runRecordedApiSuite({
  name: 'Wistia',
  type: 'source-wistia',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config,
  badConfig: { ...config, api_token: 'wrong' },
  badMessage: /Wistia refused the API token \(Invalid credentials\)/,
  streams: ['medias', 'projects', 'events'],
  // 178 of 250 events came on or after the start date (the first 72 came the day before).
  first: { medias: 130, projects: 3, events: 178 },
  // The newest one read again (its day is asked for again), and the seven new ones.
  second: { medias: 131, projects: 3, events: 8 },
  after: async ({ n, warehouse, requests }) => {
    assert.equal(await n('SELECT count(*) AS n FROM raw.events'), 185);
    assert.equal(await n("SELECT count(*) AS n FROM raw.events WHERE received_at < TIMESTAMPTZ '2025-01-01 00:00:00+00'"), 0);
    const [m] = await warehouse("SELECT name, project_id::INTEGER AS p, duration, thumbnail_url AS t FROM raw.medias WHERE hashed_id = 'h7abc'");
    assert.deepEqual(m, { name: 'Lesson 7', p: 11, duration: 67.5, t: 'https://embed-ssl.example.com/7.jpg' });
    const [e] = await warehouse("SELECT media_id, percent_viewed AS pv, user_agent_details->>'browser' AS b FROM raw.events WHERE event_key = 'ev_000123'");
    assert.deepEqual(e, { media_id: 'h3abc', pv: 0.3, b: 'Chrome' });
    const ev = requests.filter((r) => r.path === '/v1/stats/events.json');
    assert.equal(ev[0].query.get('start_date'), '2025-01-01');
    assert.ok(requests.filter((r) => r.path === '/v1/medias.json').every((r) => r.query.get('per_page') === '100'));
  },
});
