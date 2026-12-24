'use strict';
// End to end against recorded NetSuite responses
// (tests/recorded/netsuiteApi.js, sample data written by hand in the shape of
// NetSuite's REST web services documentation, not captured from a real
// account): the certificate sign-in, check, discover, a first sync of every
// stream into a DuckDB warehouse (with one rate limit answer on the way),
// then new data and an incremental sync.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createNetsuiteApi, ORIGIN } = require('./recorded/netsuiteApi');
const connector = require('../main');
const hooks = require('../hooks');

const DAY = 86400000;
const api = createNetsuiteApi();
hooks.forgetAccessTokens();
const day = (t) => new Date(t).toISOString().slice(0, 10);
const config = { ...api.config, start_date: day(Date.now() - 90 * DAY) };
const otherKey = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs8', format: 'pem' });

runRecordedApiSuite({
  name: 'NetSuite',
  type: 'source-netsuite',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config,
  badConfig: { ...config, private_key: otherKey },
  badMessage: /NetSuite refused the sign-in \(invalid_client\)/,
  streams: ['customers', 'vendors', 'employees', 'items', 'accounts', 'transactions'],
  // Transactions changed in the last 90 days (of 104), over five pages of
  // 1,000; accounts changed before the start date.
  first: { customers: 400, vendors: 60, employees: 25, items: 90, accounts: 0, transactions: 4317 },
  // From a day before the newest one read (the account's time zone is not
  // known): the last day again, and the changed and new ones.
  second: { customers: 8, vendors: 3, employees: 2, items: 25, accounts: 0, transactions: 50 },
  after: async ({ n, warehouse, requests }) => {
    const q = requests.filter((r) => r.path === '/services/rest/query/v1/suiteql' && / FROM transaction /.test(r.body.q));
    assert.match(q[0].body.q, new RegExp(`TO_TIMESTAMP\\('${config.start_date} 00:00:00'`));
    assert.deepEqual([...new Set(q.slice(0, 6).map((r) => r.query.get('offset')))], ['0', '1000', '2000', '3000', '4000']);
    assert.equal(await n('SELECT count(*) AS n FROM raw.transactions'), 4318);
    const [r] = await warehouse('SELECT status, type, entity_id::INTEGER AS e, foreign_total::DOUBLE AS t FROM raw.transactions WHERE id = 24996');
    assert.deepEqual(r, { status: 'B', type: 'CustInvc', e: 296, t: 5096 });
    assert.equal(await n('SELECT count(*) AS n FROM raw.customers WHERE is_inactive'), 13);
  },
});
