'use strict';
// End to end against recorded GetResponse responses
// (tests/recorded/getresponseApi.js, sample data written by hand in the shape
// of GetResponse's API v3 reference, not captured from a real account): check,
// discover, a first sync of every stream into a DuckDB warehouse (with one
// rate limit answer on the way), then a new contact and an incremental sync.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createGetResponseApi, ORIGIN } = require('./recorded/getresponseApi');
const connector = require('../main');

const DAY = 86400000;
const api = createGetResponseApi();
const day = (t) => new Date(t).toISOString().slice(0, 10);
const config = { api_key: ` ${api.key} `, start_date: day(Date.now() - 90 * DAY), api_base: 'https://api.getresponse.com/v3/' };

runRecordedApiSuite({
  name: 'GetResponse',
  type: 'source-getresponse',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config,
  badConfig: { ...config, api_key: 'wrong' },
  badMessage: /GetResponse refused the API key \(Unable to authenticate request/,
  streams: ['campaigns', 'contacts', 'newsletters', 'autoresponders', 'custom_fields'],
  first: { campaigns: 2, contacts: 150, newsletters: 3, autoresponders: 2, custom_fields: 2 },
  // Contacts of the day before the newest one read, and the new one.
  second: { campaigns: 2, contacts: 4, newsletters: 3, autoresponders: 2, custom_fields: 2 },
  after: async ({ n, warehouse, requests }) => {
    const c = requests.filter((r) => r.path === '/v3/contacts');
    assert.equal(c[0].query.get('query[createdOn][from]'), config.start_date);
    assert.ok(c.some((r) => r.query.get('page') === '2'));
    assert.equal(await n('SELECT count(*) AS n FROM raw.contacts'), 151);
    const [r] = await warehouse("SELECT campaign_name AS c, day_of_cycle::INTEGER AS d, strftime(created_on, '%M') AS m FROM raw.contacts WHERE contact_id = 'c5'");
    assert.deepEqual(r, { c: 'leads', d: 5, m: '00' });
  },
});
