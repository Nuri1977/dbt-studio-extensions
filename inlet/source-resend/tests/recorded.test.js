'use strict';
// End to end against recorded Resend answers (tests/recorded/resendApi.js,
// sample data written by hand in the shape of Resend's API reference, not
// captured from a real team): check, discover, a first sync of every stream
// into a DuckDB warehouse (with one rate limit answer on the way), then a new
// email and a second sync.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createResendApi, ORIGIN } = require('./recorded/resendApi');
const connector = require('../main');

const api = createResendApi();

runRecordedApiSuite({
  name: 'Resend',
  type: 'source-resend',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config: { api_key: ' re_recorded_key ' },
  badConfig: { api_key: 're_wrong' },
  badMessage: /Resend refused the API key \(API key is invalid\)/,
  streams: ['emails', 'domains', 'audiences', 'contacts', 'broadcasts'],
  first: { emails: 230, domains: 2, audiences: 2, contacts: 121, broadcasts: 1 },
  // No changed-since filter, so every stream is read whole again.
  second: { emails: 231, domains: 2, audiences: 2, contacts: 121, broadcasts: 1 },
  after: async ({ n, warehouse, requests }) => {
    assert.ok(requests.some((r) => r.path === '/emails' && r.query.get('after') === 'em_09870'));
    assert.equal(await n('SELECT count(*) AS n FROM raw.emails'), 231);
    const [e] = await warehouse("SELECT last_event AS l, json_extract_string(\"to\", '$[0]') AS t, created_at IS NOT NULL AS c FROM raw.emails WHERE id = 'em_10000'");
    assert.deepEqual({ ...e }, { l: 'bounced', t: 'reader0@example.org', c: true });
    assert.equal(await n("SELECT count(*) AS n FROM raw.contacts WHERE audience_id = 'aud_1' AND unsubscribed"), 12);
  },
});
