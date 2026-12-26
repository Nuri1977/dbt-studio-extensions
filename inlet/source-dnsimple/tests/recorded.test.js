'use strict';
// End to end against recorded DNSimple answers (tests/recorded/dnsimpleApi.js,
// sample data written by hand in the shape of DNSimple's API reference, not
// captured from a real account): check, discover, a first sync of every
// stream into a DuckDB warehouse (with one rate limit answer on the way),
// then a new domain and a second sync.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createDnsimpleApi, ORIGIN } = require('./recorded/dnsimpleApi');
const connector = require('../main');

const api = createDnsimpleApi();

runRecordedApiSuite({
  name: 'DNSimple',
  type: 'source-dnsimple',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config: { access_token: ' dnsimple_recorded_token ', account_id: ' 1385 ' },
  badConfig: { access_token: 'wrong', account_id: '1385' },
  badMessage: /DNSimple refused the access token \(Authentication failed\)/,
  streams: ['domains', 'zones', 'zone_records', 'certificates'],
  first: { domains: 150, zones: 2, zone_records: 110, certificates: 1 },
  // No changed-since filter, so every stream is read whole again.
  second: { domains: 151, zones: 2, zone_records: 110, certificates: 1 },
  after: async ({ n, warehouse, requests }) => {
    assert.ok(requests.some((r) => r.path === '/v2/1385/zones/site0.example/records' && r.query.get('page') === '2'));
    assert.ok(requests.some((r) => r.path === '/v2/1385/domains/site150.example/certificates'));
    assert.equal(await n('SELECT count(*) AS n FROM raw.domains'), 151);
    const [d] = await warehouse("SELECT state AS s, expires_at IS NULL AS e, auto_renew AS a FROM raw.domains WHERE id = 109");
    assert.deepEqual({ ...d }, { s: 'hosted', e: true, a: true });
    const [c] = await warehouse("SELECT common_name AS c, json_extract_string(alternate_names, '$[0]') AS alt FROM raw.certificates WHERE id = 77");
    assert.deepEqual({ ...c }, { c: 'www.site0.example', alt: 'site0.example' });
  },
});
