'use strict';
// End to end against recorded Twilio responses (tests/recorded/twilioApi.js):
// check (with the Auth Token and with an API key), discover, a first sync of
// every stream into a DuckDB warehouse (with one rate limit answer on the
// way), then new messages and calls and an incremental sync. Needs
// INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createTwilioApi } = require('./recorded/twilioApi');
const connector = require('../main');

const api = createTwilioApi();
// Twilio's date filters are by day, so the incremental sync also reads again
// what was sent on the day of the newest record of the first sync.
const again = api.again();

runRecordedApiSuite({
  name: 'Twilio',
  type: 'source-twilio',
  connector,
  api: { origins: { 'https://api.twilio.com': api.handler }, advance: api.advance },
  config: api.keyConfig,
  badConfig: { ...api.config, secret: 'wrong' },
  badMessage: /Twilio refused the request: Authenticate\. Check the Account SID/,
  streams: ['messages', 'calls', 'recordings', 'incoming_phone_numbers', 'usage_records'],
  // Usage: 61 days × 5 categories.
  first: { messages: 2600, calls: 700, recordings: 150, incoming_phone_numbers: 4, usage_records: 305 },
  // Usage: the last two days again and today, 3 × 5.
  second: { messages: again.messages + 4, calls: again.calls + 2, recordings: again.recordings, incoming_phone_numbers: 4, usage_records: 15 },
  after: async ({ n, warehouse, requests }) => {
    assert.equal(await n('SELECT count(*) AS n FROM raw.messages'), 2604);
    const [m] = await warehouse("SELECT status, error_code::INTEGER AS code, num_segments::INTEGER AS segments, price IS NULL AS free FROM raw.messages WHERE sid = 'SM00000000000000000000000000000050'");
    assert.deepEqual(m, { status: 'undelivered', code: 30003, segments: 1, free: false });
    assert.equal(await n('SELECT count(*) AS n FROM raw.messages WHERE price < 0'), 1953);
    assert.equal(await n("SELECT count(*) AS n FROM raw.usage_records WHERE category = 'sms'"), 61);
    assert.ok(requests.some((r) => r.path.endsWith('/Messages.json') && r.query.get('Page') === '2'), 'next_page_uri was followed');
    assert.ok(requests.some((r) => r.query.get('DateSent>')), 'messages are filtered by day');
  },
});
