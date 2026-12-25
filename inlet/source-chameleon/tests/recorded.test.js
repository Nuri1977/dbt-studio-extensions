'use strict';
// End to end against recorded Chameleon answers (tests/recorded/chameleonApi.js,
// sample data written by hand in the shape of Chameleon's developer docs, not
// captured from a real account): check, discover, a first sync of every stream
// into a DuckDB warehouse (with one rate limit answer on the way), then a new
// tour and a second sync.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createChameleonApi, ORIGIN } = require('./recorded/chameleonApi');
const connector = require('../main');

const api = createChameleonApi();

runRecordedApiSuite({
  name: 'Chameleon',
  type: 'source-chameleon',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config: { account_secret: ` ${api.secret} ` },
  badConfig: { account_secret: 'wrong' },
  badMessage: /Chameleon refused the API secret \(Unauthorized: bad account secret\)/,
  streams: ['tours', 'microsurveys', 'launchers', 'segments'],
  first: { tours: 130, microsurveys: 4, launchers: 1, segments: 1 },
  // No changed-since filter, so every stream is read whole again.
  second: { tours: 131, microsurveys: 4, launchers: 1, segments: 1 },
  after: async ({ n, warehouse, requests }) => {
    assert.ok(requests.some((r) => r.path === '/v3/edit/tours' && r.query.get('before') === '5f000030'));
    assert.equal(await n('SELECT count(*) AS n FROM raw.tours'), 131);
    const [t] = await warehouse("SELECT segment_id AS s, published_at AS p, stats AS st FROM raw.tours WHERE id = '5f000003'");
    assert.deepEqual({ s: t.s, p: t.p, c: JSON.parse(t.st).completed_count }, { s: 'seg-1', p: null, c: 3 });
  },
});
