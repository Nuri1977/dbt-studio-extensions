'use strict';
// End to end against recorded Harvest responses (tests/recorded/harvestApi.js,
// sample data in the shape of Harvest's API reference, not captured from a
// real account): check, discover, a first sync of every stream into a DuckDB
// warehouse (with one rate limit answer on the way), then new and changed data
// and an incremental sync. Needs INLET_DUCKDB_NODE_API (see
// ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createHarvestApi } = require('./recorded/harvestApi');
const connector = require('../main');

const api = createHarvestApi();
const config = { account_id: ` ${api.account} `, access_token: api.token, start_date: '2025-01-01', lookback_minutes: 5 };

runRecordedApiSuite({
  name: 'Harvest',
  type: 'source-harvest',
  connector,
  api: { origins: { [api.origin]: api.handler }, advance: api.advance },
  config,
  badConfig: { ...config, access_token: 'wrong' },
  badMessage: /Harvest refused the personal access token: The access token provided is expired, revoked, malformed or invalid/,
  streams: ['clients', 'contacts', 'projects', 'tasks', 'users', 'task_assignments', 'time_entries', 'expenses', 'invoices', 'estimates'],
  // Clients: the 55 changed since the start date; the 5 last changed in 2024
  // are not asked for. Time entries come in three pages of 2000.
  first: { clients: 55, contacts: 90, projects: 120, tasks: 25, users: 18, task_assignments: 400, time_entries: 4500, expenses: 300, invoices: 240, estimates: 70 },
  // The new and changed records, and in each stream the record at the saved
  // cursor, read again (updated_since is inclusive, and the look-back).
  second: { clients: 5, contacts: 2, projects: 2, tasks: 1, users: 2, task_assignments: 3, time_entries: 28, expenses: 3, invoices: 3, estimates: 2 },
  after: async ({ n, warehouse, requests }) => {
    assert.equal(await n('SELECT count(*) AS n FROM raw.clients'), 58);
    assert.equal((await warehouse('SELECT name FROM raw.clients WHERE id = 5735010'))[0].name, 'Client 10 Renamed');
    assert.equal(await n('SELECT count(*) AS n FROM raw.time_entries'), 4525);
    const [t] = await warehouse("SELECT hours, notes, typeof(updated_at) AS ty, typeof(spent_date) AS sd, project_id, user_name, is_billed FROM raw.time_entries WHERE id = 636700012");
    assert.deepEqual(t, { hours: 7.5, notes: 'Corrected', ty: 'TIMESTAMP WITH TIME ZONE', sd: 'DATE', project_id: 14307012n, user_name: 'User 12', is_billed: false });
    const [b] = await warehouse('SELECT is_billed, invoice_id, invoice_number FROM raw.time_entries WHERE id = 636700013');
    assert.deepEqual(b, { is_billed: true, invoice_id: 13150240n, invoice_number: '1240' });
    assert.equal(await n("SELECT count(*) AS n FROM raw.time_entries WHERE json_extract_string(external_reference, '$.service') = 'tracker.example.com'"), 181);
    const [i] = await warehouse('SELECT state, due_amount, paid_date::VARCHAR AS paid, json_extract(line_items, \'$[0].quantity\')::DOUBLE AS qty FROM raw.invoices WHERE id = 13150001');
    assert.deepEqual([i.state, i.due_amount, i.qty], ['paid', 0, 2]);
    assert.match(i.paid, /^\d{4}-\d{2}-\d{2}$/);
    assert.equal((await warehouse('SELECT is_active FROM raw.projects WHERE id = 14307007'))[0].is_active, false);
    assert.equal((await warehouse('SELECT default_hourly_rate FROM raw.users WHERE id = 1782005'))[0].default_hourly_rate, 175);
    assert.equal((await warehouse('SELECT state FROM raw.estimates WHERE id = 1439800'))[0].state, 'accepted');
    const [e] = await warehouse('SELECT expense_category_name, receipt_file_name, total_cost FROM raw.expenses WHERE id = 15296000');
    assert.deepEqual(e, { expense_category_name: 'Transportation', receipt_file_name: 'receipt0.png', total_cost: 12.5 });

    const lists = requests.filter((r) => r.path !== '/v2/users/me');
    assert.ok(requests.some((r) => r.path === '/v2/users/me'), 'Test source asks who the token belongs to');
    assert.ok(requests.every((r) => r.headers['harvest-account-id'] === '1234567' && /Rosetta Studio Inlet/.test(r.headers['user-agent'])), 'every request names the account and the app');
    assert.ok(lists.every((r) => r.query.get('per_page') === '2000'), 'pages of 2000');
    assert.equal(lists.filter((r) => r.path === '/v2/time_entries' && r.query.has('cursor')).length >= 2, true, 'time entries followed links.next');
    assert.equal(lists.find((r) => r.path === '/v2/clients').query.get('updated_since'), '2025-01-01T00:00:00Z', 'the first sync starts at the start date');
    const second = lists.filter((r) => r.path === '/v2/clients').pop().query.get('updated_since');
    assert.match(second, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/, 'updated_since to the second, in UTC');
    assert.ok(Date.parse(second) > Date.parse('2025-02-20T00:00:00Z'), 'the incremental sync starts near the saved cursor');
  },
});
