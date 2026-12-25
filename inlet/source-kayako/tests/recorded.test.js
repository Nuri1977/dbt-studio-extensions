'use strict';
// End to end against recorded Kayako responses (tests/recorded/kayakoApi.js,
// sample data written by hand in the shape of Kayako's developer reference,
// not captured from a real help desk): check, discover, a first sync of every
// stream into a DuckDB warehouse (with one rate limit answer on the way), then
// new data and a second sync. Needs INLET_DUCKDB_NODE_API (see
// ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createKayakoApi, ORIGIN } = require('./recorded/kayakoApi');
const connector = require('../main');

const api = createKayakoApi();

runRecordedApiSuite({
  name: 'Kayako',
  type: 'source-kayako',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config: { subdomain: ' https://Acme.kayako.com/agent ', email: ` ${api.email} `, password: api.password },
  badConfig: { subdomain: 'acme', email: api.email, password: 'wrong' },
  badMessage: /Kayako \(acme\.kayako\.com\) refused the sign-in \(Used authentication credentials are invalid\)/,
  streams: ['cases', 'users', 'organizations', 'teams', 'brands'],
  first: { cases: 275, users: 86, organizations: 12, teams: 3, brands: 1 },
  second: { cases: 277, users: 86, organizations: 12, teams: 3, brands: 1 },
  after: async ({ n, warehouse, requests }) => {
    const [c] = await warehouse("SELECT subject, status_id AS s, priority_id AS p, channel, requester_id AS r, assigned_agent_id AS a, organization_id AS o, tags->>'$[0]' AS tag, rating FROM raw.cases WHERE id = 10063");
    assert.deepEqual(c, { subject: 'Case 63', s: 4n, p: 4n, channel: 'MAIL', r: 263n, a: 4n, o: 303n, tag: 'vip', rating: 'GOOD' });
    assert.equal(await n('SELECT assigned_agent_id AS n FROM raw.cases WHERE id = 10006'), 3);
    assert.equal(await n("SELECT count(*) AS n FROM raw.users WHERE role_type = 'CUSTOMER'"), 80);
    assert.equal(await n("SELECT count(*) AS n FROM raw.users WHERE email = 'agent2@acme.example.com'"), 1);
    const cases = requests.filter((r) => r.path === '/api/v1/cases.json');
    assert.ok(cases.some((r) => r.query.get('offset') === '200'), 'follows next_url');
  },
});
