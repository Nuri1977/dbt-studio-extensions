'use strict';
// End to end against recorded Twenty answers (tests/recorded/twentyApi.js,
// sample data written by hand in the shape of Twenty's API reference, not
// captured from a real workspace): check, discover, a first sync of every
// stream into a DuckDB warehouse (with one rate limit answer on the way),
// then a new company and a second sync.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createTwentyApi, ORIGIN } = require('./recorded/twentyApi');
const connector = require('../main');

const api = createTwentyApi();

runRecordedApiSuite({
  name: 'Twenty',
  type: 'source-twenty',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config: { api_key: ' twenty_recorded_key ' },
  badConfig: { api_key: 'wrong' },
  badMessage: /Twenty refused the API key \(Token invalid.\)/,
  streams: ['companies', 'people', 'opportunities', 'tasks', 'notes'],
  first: { companies: 130, people: 70, opportunities: 1, tasks: 1, notes: 1 },
  // Every stream is read whole again.
  second: { companies: 131, people: 70, opportunities: 1, tasks: 1, notes: 1 },
  after: async ({ n, warehouse, requests }) => {
    assert.equal(requests.filter((r) => r.path === '/rest/companies' && r.query.get('starting_after')).length >= 2, true);
    assert.equal(await n('SELECT count(*) AS n FROM raw.companies'), 131);
    const [c] = await warehouse("SELECT domain AS d, linkedin_url AS l, arr_micros::BIGINT AS a, arr_currency AS cur, ideal_customer_profile AS i FROM raw.companies WHERE name = 'Company 0'");
    assert.deepEqual({ ...c }, { d: 'https://company0.example', l: 'https://www.linkedin.com/company/c0', a: 120000000000n, cur: 'USD', i: true });
    const [p] = await warehouse("SELECT first_name AS f, email AS e, phone_country_code AS cc FROM raw.people WHERE id = 'p-3'");
    assert.deepEqual({ ...p }, { f: 'Ana3', e: 'ana3@company3.example', cc: '+351' });
    const [t] = await warehouse("SELECT body AS b, status AS s FROM raw.tasks");
    assert.deepEqual({ ...t }, { b: 'Ask about **pricing**', s: 'TODO' });
  },
});
