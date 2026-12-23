'use strict';
// End to end against recorded BambooHR responses (tests/recorded/bamboohrApi.js,
// sample data written from BambooHR's API docs, not captured from a real
// account): check, discover, a first sync of every stream into a DuckDB
// warehouse (with one rate limit answer on the way), then hires, a
// promotion, a termination, a deletion and new time off, and an incremental
// sync. Needs INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createBambooHrApi } = require('./recorded/bamboohrApi');
const connector = require('../main');

const api = createBambooHrApi();
const config = { company_domain: `https://${api.domain}.bamboohr.com/`, api_key: ` ${api.apiKey} `, include_ats: true, lookback_minutes: 10 };

runRecordedApiSuite({
  name: 'BambooHR',
  type: 'source-bamboohr',
  connector,
  api: { origins: { [api.origin]: api.handler }, advance: api.advance },
  config,
  badConfig: { ...config, api_key: 'wrong' },
  badMessage: /BambooHR refused the API key for rosetta\.bamboohr\.com\. Check the key/,
  streams: ['employees', 'employee_changes', 'job_info', 'employment_status', 'compensation', 'time_off_requests', 'users', 'fields', 'job_openings', 'job_applications'],
  // No start date: every employee and change (4 employees already deleted
  // show only in the changes), every row of the three tables (read from
  // /employees/all/tables), all time off.
  first: { employees: 600, employee_changes: 604, job_info: 800, employment_status: 630, compensation: 750, time_off_requests: 400, users: 30, fields: 40, job_openings: 12, job_applications: 230 },
  // Changes: the 5 new ones and the one at the saved cursor again; the
  // tables: every row of the 4 employees changed since the first sync (two
  // hires, one promoted, one terminated; the deleted one has no rows); time
  // off: 3 new, 1 approved and the one at the cursor; the rest full refresh.
  second: { employees: 601, employee_changes: 6, job_info: 5, employment_status: 5, compensation: 5, time_off_requests: 5, users: 31, fields: 40, job_openings: 12, job_applications: 233 },
  after: async ({ n, warehouse, requests }) => {
    assert.equal(await n('SELECT count(*) AS n FROM raw.employees'), 601);
    const [e] = await warehouse("SELECT first_name, work_email, department_name, hire_date IS NULL AS no_hire, typeof(hire_date) AS ty, reports_to_id FROM raw.employees WHERE employee_id = '157'");
    assert.deepEqual(e, { first_name: 'Employee', work_email: 'employee57@rosetta.example', department_name: 'Support', no_hire: true, ty: 'DATE', reports_to_id: '105' });
    assert.equal(await n("SELECT count(*) AS n FROM raw.employees WHERE status = 'Inactive'"), 31);
    assert.equal(await n("SELECT count(*) AS n FROM raw.employee_changes WHERE action = 'Deleted'"), 5);
    assert.equal((await warehouse("SELECT action FROM raw.employee_changes WHERE employee_id = '108'"))[0].action, 'Deleted');
    assert.equal(await n("SELECT count(*) AS n FROM raw.job_info WHERE employee_id = '105'"), 2);
    assert.equal(await n("SELECT count(*) AS n FROM raw.job_info WHERE employee_id = '105' AND job_title = 'Senior Engineer'"), 1);
    const [t] = await warehouse("SELECT employment_status, termination_reason_id FROM raw.employment_status WHERE employee_id = '107' ORDER BY date DESC, id DESC LIMIT 1");
    assert.deepEqual(t, { employment_status: 'Terminated', termination_reason_id: '1' });
    const [c] = await warehouse("SELECT json_extract_string(rate, '$.value') AS value, json_extract_string(rate, '$.currency') AS cur, typeof(start_date) AS ty FROM raw.compensation WHERE employee_id = '105' AND reason = 'Promotion'");
    assert.deepEqual(c, { value: '70000.00', cur: 'USD', ty: 'DATE' });
    assert.equal(await n('SELECT count(*) AS n FROM raw.job_info WHERE last_changed IS NULL'), 0);
    const [o] = await warehouse("SELECT status, type_name, amount, unit, typeof(updated) AS ty, typeof(start) AS sty FROM raw.time_off_requests WHERE id = '5004'");
    assert.deepEqual(o, { status: 'canceled', type_name: 'Sick', amount: 16, unit: 'hours', ty: 'TIMESTAMP WITH TIME ZONE', sty: 'DATE' });
    assert.equal((await warehouse("SELECT status FROM raw.time_off_requests WHERE id = '5002'"))[0].status, 'approved');
    assert.equal(await n('SELECT count(*) AS n FROM raw.users WHERE employee_id IS NULL'), 5, 'employeeId 0 means no employee');
    assert.equal(await n("SELECT count(*) AS n FROM raw.fields WHERE id LIKE '4340.%'"), 4);
    assert.equal(await n('SELECT count(*) AS n FROM raw.fields WHERE deprecated'), 1);
    assert.equal((await warehouse('SELECT hiring_lead_name FROM raw.job_openings WHERE id = 300'))[0].hiring_lead_name, 'Employee 0');
    assert.equal(await n('SELECT count(*) AS n FROM raw.job_applications WHERE applicant_email IS NOT NULL'), 233);

    const lists = requests.filter((r) => r.query.get('page[limit]') !== '1');
    const emp = lists.filter((r) => r.path === '/api/v1/employees');
    assert.ok(emp.every((r) => r.query.get('page[limit]') === '500' && r.query.get('fields').includes('workEmail')));
    assert.ok(emp.some((r) => r.query.has('page[after]')), 'employees were paged with nextCursor');
    const changes = requests.filter((r) => r.path === '/api/v1/employees/changed');
    assert.equal(changes[0].query.get('since'), '1970-01-01T00:00:00.000Z');
    assert.match(changes[changes.length - 1].query.get('since'), /^2025-04-1/);
    assert.ok(requests.some((r) => r.path === '/api/v1/employees/all/tables/jobInfo'), 'the first sync reads all rows');
    const jobChanged = requests.filter((r) => r.path === '/api/v1/employees/changed/tables/jobInfo');
    assert.equal(jobChanged.length, 1, 'the second sync asks only for changed rows');
    assert.ok(Date.now() - Date.parse(jobChanged[0].query.get('since')) < 15 * 60 * 1000);
    const off = requests.filter((r) => r.path === '/api/v1/time_off/requests');
    assert.equal(off[0].query.get('updatedSince'), '1970-01-01T00:00:00.000Z');
    assert.ok(requests.filter((r) => r.path === '/api/v1/applicant_tracking/applications').some((r) => r.query.get('page') === '3'), 'nextPageUrl was followed');
  },
});
