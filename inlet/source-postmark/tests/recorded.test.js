'use strict';
// End to end against recorded Postmark responses
// (tests/recorded/postmarkApi.js, sample data written by hand in the shape of
// Postmark's API documentation, not captured from a real account): check,
// discover, a first sync of every stream into a DuckDB warehouse (with one
// rate limit answer on the way), then new data and an incremental sync.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createPostmarkApi, ORIGIN } = require('./recorded/postmarkApi');
const connector = require('../main');

const DAY = 86400000;
const api = createPostmarkApi();
const day = (t) => new Date(t).toISOString().slice(0, 10);
const config = { server_token: ` ${api.token} `, start_date: day(Date.now() - 10 * DAY) };

runRecordedApiSuite({
  name: 'Postmark',
  type: 'source-postmark',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config,
  badConfig: { ...config, server_token: 'wrong' },
  badMessage: /Postmark refused the server API token \(Request does not contain a valid Server token\.\)/,
  streams: ['server', 'message_streams', 'templates', 'outbound_messages', 'bounces', 'suppressions'],
  // The server, three streams, 12 templates; messages and bounces day by
  // day from the start date (one day takes two pages of 500), none of the
  // 50 older messages; suppressions of the two streams that send.
  first: { server: 1, message_streams: 3, templates: 12, outbound_messages: 1297, bounces: 29, suppressions: 13 },
  // Messages and bounces from the day before the newest one read; of those,
  // only the newest one again and the new ones are kept. The rest whole.
  second: { server: 1, message_streams: 3, templates: 13, outbound_messages: 4, bounces: 2, suppressions: 13 },
  after: async ({ n, warehouse, requests }) => {
    assert.ok(requests.every((r) => [api.token, 'wrong'].includes(r.headers['x-postmark-server-token'])), 'the token, trimmed, on every request');
    const out = requests.filter((r) => r.path === '/messages/outbound');
    assert.equal(out[0].query.get('fromdate'), day(Date.parse(config.start_date) - DAY), 'one day before the start date, for Postmark\'s time zone');
    assert.ok(out.every((r) => r.query.get('count') === '500' && r.query.get('fromdate') === r.query.get('todate')), 'one day at a time');
    assert.ok(out.some((r) => r.query.get('offset') === '500'), 'a second page');
    assert.ok(!requests.some((r) => r.path === '/message-streams/inbound/suppressions/dump'), 'no suppressions for the inbound stream');
    assert.equal(await n('SELECT count(*) AS n FROM raw.outbound_messages'), 1300);
    const [m] = await warehouse("SELECT message_stream, tag, status, received_at FROM raw.outbound_messages WHERE message_id = '0a1b2c3d-0000-4000-8000-000000000010'");
    assert.equal(m.message_stream, 'broadcast');
    assert.equal(m.tag, 'welcome');
    const [b] = await warehouse('SELECT type, type_code::INTEGER AS code, inactive FROM raw.bounces WHERE id = 700004');
    assert.deepEqual(b, { type: 'SoftBounce', code: 4096, inactive: false });
  },
});
