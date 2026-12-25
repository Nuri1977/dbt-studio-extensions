'use strict';
// End to end against recorded Kajabi responses (tests/recorded/kajabiApi.js,
// sample data written by hand in the shape of Kajabi's Public API reference,
// not captured from a real account): sign-in with client credentials, check,
// discover, a first sync of every stream of one site into a DuckDB warehouse
// (with one rate limit answer on the way), then new customers and a second
// sync.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createKajabiApi, ORIGIN } = require('./recorded/kajabiApi');
const connector = require('../main');

const api = createKajabiApi();
const config = { client_id: ` ${api.clientId} `, client_secret: api.clientSecret, site_id: ' site-1 ' };

runRecordedApiSuite({
  name: 'Kajabi',
  type: 'source-kajabi',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config,
  badConfig: { ...config, client_secret: 'wrong' },
  badMessage: /Client authentication failed due to unknown client/,
  streams: ['sites', 'products', 'offers', 'customers', 'purchases', 'contacts'],
  // Every site, and the rest of site-1 only.
  first: { sites: 2, products: 3, offers: 2, customers: 125, purchases: 60, contacts: 30 },
  // Kajabi has no changed-since filter, so every stream is read whole again.
  second: { sites: 2, products: 3, offers: 2, customers: 126, purchases: 60, contacts: 30 },
  after: async ({ n, warehouse, requests }) => {
    const c = requests.filter((r) => r.path === '/v1/customers');
    assert.ok(c.every((r) => r.query.get('filter[site_id]') === 'site-1'));
    assert.ok(c.some((r) => r.query.get('page[number]') === '2'));
    assert.equal(await n('SELECT count(*) AS n FROM raw.customers'), 126);
    const [o] = await warehouse("SELECT price_in_cents::INTEGER AS p, site_id AS s, product_ids AS ids FROM raw.offers WHERE id = 'off-2'");
    assert.deepEqual({ ...o, ids: JSON.parse(o.ids) }, { p: 6900, s: 'site-1', ids: ['prod-2', 'prod-4'] });
    const [p] = await warehouse("SELECT customer_id AS c, offer_id AS o FROM raw.purchases WHERE id = 'pur-10'");
    assert.deepEqual(p, { c: 'cus-10', o: 'off-2' });
  },
});
