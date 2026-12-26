'use strict';
// End to end against recorded Instatus answers (tests/recorded/instatusApi.js,
// sample data written by hand in the shape of Instatus's API reference, not
// captured from a real account): check, discover, a first sync of every
// stream into a DuckDB warehouse (with one rate limit answer on the way),
// then a new incident and a second sync.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createInstatusApi, ORIGIN } = require('./recorded/instatusApi');
const connector = require('../main');

const api = createInstatusApi();

runRecordedApiSuite({
  name: 'Instatus',
  type: 'source-instatus',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config: { api_key: ' instatus_recorded_key ' },
  badConfig: { api_key: 'wrong' },
  badMessage: /Instatus refused the API key \(Invalid API key\)/,
  streams: ['pages', 'components', 'incidents', 'maintenances'],
  first: { pages: 2, components: 4, incidents: 215, maintenances: 1 },
  // No changed-since filter, so every stream is read whole again.
  second: { pages: 2, components: 4, incidents: 216, maintenances: 1 },
  after: async ({ n, warehouse, requests }) => {
    assert.ok(requests.some((r) => r.path === '/v1/pg1/incidents' && r.query.get('page') === '3'));
    assert.equal(await n('SELECT count(*) AS n FROM raw.incidents'), 216);
    const [i] = await warehouse("SELECT status AS s, impact AS im, resolved IS NULL AS open, page_id AS p, json_extract_string(updates, '$[0].status') AS u FROM raw.incidents WHERE id = 'inc0'");
    assert.deepEqual({ ...i }, { s: 'MONITORING', im: 'MAJOROUTAGE', open: true, p: 'pg1', u: 'INVESTIGATING' });
    assert.equal(await n("SELECT count(*) AS n FROM raw.components WHERE status = 'MAJOROUTAGE'"), 1);
  },
});
