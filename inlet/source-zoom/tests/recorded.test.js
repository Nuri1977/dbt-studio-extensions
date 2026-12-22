'use strict';
// End to end against recorded Zoom responses (tests/recorded/zoomApi.js):
// the Server-to-Server OAuth token, check, discover, a first sync of every
// stream into a DuckDB warehouse (with one rate limit answer on the way),
// then new recordings and an incremental sync. Needs INLET_DUCKDB_NODE_API
// (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createZoomApi } = require('./recorded/zoomApi');
const connector = require('../main');

const api = createZoomApi();

runRecordedApiSuite({
  name: 'Zoom',
  type: 'source-zoom',
  connector,
  api: { origins: { 'https://zoom.us': api.oauth, 'https://api.zoom.us': api.api }, advance: api.advance },
  config: api.config,
  badConfig: { ...api.config, client_secret: 'wrong' },
  badMessage: /Zoom refused the request: Invalid client_id or client_secret/,
  streams: ['users', 'groups', 'meetings', 'recordings'],
  // Meetings: 310 (two pages of 300) + 9 × 3; recordings: 5 users × 6.
  first: { users: 40, groups: 3, meetings: 337, recordings: 30 },
  // 2 new recordings, and the newest recording of the last sync again (the
  // read starts on its day).
  second: { users: 40, groups: 3, meetings: 337, recordings: 3 },
  after: async ({ n, warehouse, requests }) => {
    assert.equal(await n('SELECT count(*) AS n FROM raw.recordings'), 32);
    const [r] = await warehouse("SELECT host_id, recording_count::INTEGER AS files, json_extract_string(recording_files, '$[1].file_type') AS audio FROM raw.recordings WHERE uuid = 'r1x10=='");
    assert.deepEqual(r, { host_id: 'zU00000001', files: 2, audio: 'M4A' });
    const ranges = requests.filter((q) => /\/recordings$/.test(q.path)).map((q) => (Date.parse(q.query.get('to')) - Date.parse(q.query.get('from'))) / 86400000);
    assert.ok(ranges.length && ranges.every((d) => d <= 30), 'recordings are asked for a month at most at a time');
    assert.ok(requests.some((q) => /\/meetings$/.test(q.path) && q.query.get('next_page_token')), 'next_page_token was followed');
  },
});
