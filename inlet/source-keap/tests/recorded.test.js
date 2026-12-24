'use strict';
// End to end against recorded Keap responses (tests/recorded/keapApi.js,
// sample data written by hand in the shape of Keap's API documentation, not
// captured from a real account): check, discover, a first sync of every
// stream into a DuckDB warehouse (with one rate limit answer on the way),
// then new data and an incremental sync.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createKeapApi, ORIGIN } = require('./recorded/keapApi');
const connector = require('../main');

const DAY = 86400000;
const api = createKeapApi();
const day = (t) => new Date(t).toISOString().slice(0, 10);
const config = { api_key: ` ${api.key} `, start_date: day(Date.now() - 365 * DAY) };

runRecordedApiSuite({
  name: 'Keap',
  type: 'source-keap',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config,
  badConfig: { ...config, api_key: 'wrong' },
  badMessage: /Keap refused the API key \(Invalid Access Token\)/,
  streams: ['contacts', 'companies', 'opportunities', 'orders', 'products', 'tags'],
  // Contacts updated since the start date (not the 60 older ones), three
  // pages of 1,000; everything else.
  first: { contacts: 2400, companies: 40, opportunities: 75, orders: 350, products: 14, tags: 25 },
  // Updated since a minute before the newest one read: that one again and
  // the changed ones.
  second: { contacts: 4, companies: 40, opportunities: 75, orders: 2, products: 14, tags: 25 },
  after: async ({ n, warehouse, requests }) => {
    const c = requests.filter((r) => r.path === '/crm/rest/v1/contacts');
    assert.equal(c[0].query.get('since'), `${config.start_date}T00:00:00.000Z`);
    assert.deepEqual([...new Set(c.map((r) => r.query.get('offset')))].slice(0, 3), ['0', '1000', '2000']);
    assert.equal(await n('SELECT count(*) AS n FROM raw.contacts'), 2401);
    const [r] = await warehouse('SELECT email, company_id::INTEGER AS company, tag_ids::VARCHAR AS tags FROM raw.contacts WHERE id = 15');
    assert.deepEqual(r, { email: 'cust5@example.com', company: 505, tags: '[91,92]' });
    const [o] = await warehouse('SELECT status, total_due FROM raw.orders WHERE id = 9000 ORDER BY modification_date DESC LIMIT 1');
    assert.deepEqual(o, { status: 'PAID', total_due: 0 });
  },
});
