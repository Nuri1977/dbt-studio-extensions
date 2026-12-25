'use strict';
// End to end against recorded Moosend responses (tests/recorded/moosendApi.js,
// sample data written by hand in the shape of Moosend's API v3 reference, not
// captured from a real account): check, discover, a first sync of every
// stream into a DuckDB warehouse (with one rate limit answer on the way), then
// a new member and a second sync.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createMoosendApi, ORIGIN } = require('./recorded/moosendApi');
const connector = require('../main');

const api = createMoosendApi();
const config = { api_key: ` ${api.key} ` };

runRecordedApiSuite({
  name: 'Moosend',
  type: 'source-moosend',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config,
  badConfig: { api_key: 'wrong' },
  badMessage: /Moosend refused the API key \(API key is invalid or does not exist\)/,
  streams: ['mailing_lists', 'subscribers', 'campaigns'],
  first: { mailing_lists: 3, subscribers: 150, campaigns: 4 },
  // Moosend has no changed-since filter, so every stream is read whole again.
  second: { mailing_lists: 3, subscribers: 151, campaigns: 4 },
  after: async ({ n, warehouse, requests }) => {
    assert.ok(requests.some((r) => r.path === '/v3/lists/list-0/subscribers/Subscribed.json' && r.query.get('Page') === '2'));
    assert.equal(await n('SELECT count(*) AS n FROM raw.subscribers'), 151);
    const [r] = await warehouse("SELECT list_id AS l, email AS e, strftime(created_on, '%Y-%m-%d %H:%M') AS c FROM raw.subscribers WHERE id = 'm-1-3'");
    assert.deepEqual(r, { l: 'list-1', e: 'r3@mail.example', c: '2026-06-01 03:00' });
    const [c] = await warehouse("SELECT delivered_on IS NULL AS d FROM raw.campaigns WHERE id = 'camp-3'");
    assert.deepEqual(c, { d: true });
  },
});
