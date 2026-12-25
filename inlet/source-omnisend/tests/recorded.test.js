'use strict';
// End to end against recorded Omnisend responses (tests/recorded/omnisendApi.js,
// sample data written by hand in the shape of Omnisend's API reference, not
// captured from a real store): check, discover, a first sync of every stream
// into a DuckDB warehouse (with one rate limit answer on the way), then new
// data and a second sync. Needs INLET_DUCKDB_NODE_API (see
// ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createOmnisendApi, ORIGIN } = require('./recorded/omnisendApi');
const connector = require('../main');

const api = createOmnisendApi();
const config = { api_key: ` ${api.key} ` };

runRecordedApiSuite({
  name: 'Omnisend',
  type: 'source-omnisend',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config,
  badConfig: { api_key: 'wrong' },
  badMessage: /Omnisend refused the API key \(Unauthorized: wrong API key\)/,
  streams: ['contacts', 'campaigns', 'products', 'orders'],
  first: { contacts: 600, campaigns: 9, products: 30, orders: 260 },
  second: { contacts: 605, campaigns: 9, products: 30, orders: 262 },
  after: async ({ n, warehouse, requests }) => {
    const [c] = await warehouse("SELECT email, phone, status, birthdate::VARCHAR AS b, custom_properties->>'size' AS size FROM raw.contacts WHERE contact_id = '5d5be5635c3762bd644e94715'");
    assert.deepEqual(c, { email: 'shopper15@example.com', phone: '+38970000015', status: 'unsubscribed', b: '1990-05-17', size: 'M' });
    const [o] = await warehouse("SELECT order_sum::INTEGER AS s, payment_status AS p, fulfillment_status AS f FROM raw.orders WHERE order_id = 'o5010'");
    assert.deepEqual(o, { s: 2509, p: 'awaitingPayment', f: 'fulfilled' });
    assert.equal(await n("SELECT count(*) AS n FROM raw.campaigns WHERE status = 'draft'"), 3);
    const contacts = requests.filter((r) => r.path === '/v3/contacts');
    assert.ok(contacts.every((r) => r.query.get('limit') === '250' || r.query.get('limit') === '1'));
    assert.ok(contacts.some((r) => r.query.get('offset') === '500'), 'follows paging.next');
  },
});
