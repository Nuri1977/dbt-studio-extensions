'use strict';
// End to end against a recorded Expensify Integration Server
// (tests/recorded/expensifyApi.js, sample data written by hand in the shape
// of Expensify's documentation, not captured from a real account): check,
// discover, a first sync of every stream into a DuckDB warehouse (with one
// rate limit answer on the way), then new data and an incremental sync.
// Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createExpensifyApi, ORIGIN } = require('./recorded/expensifyApi');
const connector = require('../main');

const DAY = 86400000;
const api = createExpensifyApi();
const day = (t) => new Date(t).toISOString().slice(0, 10);
const config = { partner_user_id: api.id, partner_user_secret: ` ${api.secret} `, start_date: day(Date.now() - 90 * DAY) };

runRecordedApiSuite({
  name: 'Expensify',
  type: 'source-expensify',
  connector,
  api: { origins: { [ORIGIN]: api.handler }, advance: api.advance },
  config,
  badConfig: { ...config, partner_user_secret: 'wrong' },
  badMessage: /Expensify refused the partner credentials \(407: Authentication error\)/,
  streams: ['policies', 'reports', 'expenses'],
  // The reports created in the last 90 days, three expenses each.
  first: { policies: 2, reports: 90, expenses: 270 },
  // Reports from 30 days before the newest one read, and today's.
  second: { policies: 2, reports: 32, expenses: 96 },
  after: async ({ n, warehouse, requests }) => {
    const jobs = requests.map((r) => JSON.parse(r.body.requestJobDescription));
    const file = jobs.find((j) => j.type === 'file');
    assert.equal(file.inputSettings.filters.startDate, config.start_date);
    const [r] = await warehouse("SELECT status, total::DOUBLE AS total, policy_name AS p FROM raw.reports WHERE report_id = '80000119'");
    assert.deepEqual(r, { status: 'Approved', total: 40.5, p: 'Acme Travel' });
    assert.equal(await n('SELECT count(*) AS n FROM raw.expenses WHERE billable'), 91);
    assert.equal(await n('SELECT count(*) AS n FROM raw.reports'), 91);
  },
});
