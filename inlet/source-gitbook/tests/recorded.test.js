'use strict';
// End to end against recorded GitBook answers (tests/recorded/gitbookApi.js,
// sample data written by hand in the shape of GitBook's API reference, not
// captured from a real account): check, discover, a first sync of every stream
// into a DuckDB warehouse (with one rate limit answer on the way), then a new
// change request and a second sync.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createGitbookApi, ORIGIN } = require('./recorded/gitbookApi');
const connector = require('../main');

const api = createGitbookApi();

runRecordedApiSuite({
  name: 'GitBook',
  type: 'source-gitbook',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config: { api_token: ` ${api.token} ` },
  badConfig: { api_token: 'wrong' },
  badMessage: /GitBook refused the access token \(Invalid access token\)/,
  streams: ['organizations', 'spaces', 'collections', 'members', 'change_requests'],
  first: { organizations: 1, spaces: 3, collections: 1, members: 6, change_requests: 121 },
  // No changed-since filter, so every stream is read whole again.
  second: { organizations: 1, spaces: 3, collections: 1, members: 6, change_requests: 122 },
  after: async ({ n, warehouse, requests }) => {
    assert.ok(requests.some((r) => r.path === '/v1/spaces/sp0/change-requests' && r.query.get('page') === 'p100'));
    assert.equal(await n('SELECT count(*) AS n FROM raw.change_requests'), 122);
    const [s] = await warehouse("SELECT organization_id AS o, visibility AS v, parent AS p FROM raw.spaces WHERE id = 'sp2'");
    assert.deepEqual(s, { o: 'org1', v: 'public', p: 'col1' });
    const [m] = await warehouse("SELECT role, email FROM raw.members WHERE id = 'u0'");
    assert.deepEqual(m, { role: 'admin', email: 'kim0@acme.example' });
  },
});
