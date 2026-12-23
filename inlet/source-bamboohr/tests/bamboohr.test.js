'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { fakeApi } = require('../../core/tests/support/studio');
const { startApi, redirect } = require('../../core/tests/support/apiServer');
const core = require('../../core/main');
const { validateDefinition, loadConfigSource, selectRecords } = require('../../core/lib/declarative');
const expr = require('../../core/lib/expr');
const connector = require('../main');
const definition = require('../connector.json');
const hooks = require('../hooks');
const { createBambooHrApi } = require('./recorded/bamboohrApi');

const source = () => loadConfigSource(path.join(__dirname, '..', 'connector.json'), { hooks });
const config = { company_domain: 'acme', api_key: 'k', lookback_minutes: 10 };
const CORE = ['employees', 'employee_changes', 'job_info', 'employment_status', 'compensation', 'time_off_requests', 'users', 'fields'];

const varsOf = (cfg) => {
  const scope = { config: cfg, vars: {} };
  for (const [name, template] of Object.entries(definition.vars)) scope.vars[name] = expr.render(template, scope, hooks);
  return scope.vars;
};
const streamsOf = async (cfg) => source().streams(cfg);
const withApi = async (handler, fn) => {
  const api = createBambooHrApi();
  const server = await startApi(handler || api.handler);
  redirect({ [api.origin]: server, 'https://acme.bamboohr.com': server });
  try {
    return await fn({ api, server });
  } finally {
    await server.close();
    delete process.env.INLET_HTTP_REDIRECT;
  }
};

test('the connector config has no problems', () => {
  assert.deepEqual(validateDefinition(definition, { hooks }), []);
});

test('the company domain is the first part of the address, typed either way', () => {
  for (const d of ['acme', 'ACME', 'acme.bamboohr.com', 'https://acme.bamboohr.com/', ' https://acme.bamboohr.com/employees/directory.php ']) assert.equal(varsOf({ company_domain: d }).domain, 'acme', d);
  assert.equal(varsOf({ company_domain: 'acme.example.com' }).domain, null);
  assert.equal(definition.requester.base, 'https://{{ vars.domain }}.bamboohr.com/api/v1');
});

test('sign-in: the API key as the Basic user name with any password, and a secret', () => {
  assert.deepEqual(definition.requester.auth, { type: 'basic', username: '{{ config.api_key | trim }}', password: 'x' });
  assert.equal(definition.spec.properties.api_key.secret, true);
  assert.deepEqual(definition.spec.required, ['company_domain', 'api_key']);
});

test('tableRows: the changed-table answer becomes one row per table row, with the employee ID from its key', () => {
  const body = { table: 'jobInfo', employees: { 123: { lastChanged: '2026-11-20T14:05:00Z', rows: [{ id: '1', jobTitle: 'Engineer' }, { id: '2', jobTitle: 'Lead', employeeId: '123' }] }, 124: { lastChanged: '2026-11-21T09:00:00Z', rows: [] }, 125: { lastChanged: '2026-11-22T09:00:00Z' } } };
  assert.deepEqual(hooks.tableRows(body, {}), [
    { id: '1', jobTitle: 'Engineer', employeeId: '123', lastChanged: '2026-11-20T14:05:00Z' },
    { id: '2', jobTitle: 'Lead', employeeId: '123', lastChanged: '2026-11-20T14:05:00Z' },
  ]);
  assert.deepEqual(hooks.tableRows({ table: 'jobInfo', employees: {} }, {}), []);
  assert.deepEqual(hooks.tableRows('', {}), []);
  // All rows (no saved cursor): each row has its employeeId; lastChanged is the sync's time.
  assert.deepEqual(hooks.tableRows([{ id: '9', employeeId: '5' }], { now: '2026-12-23T10:00:00.000Z' }), [{ id: '9', employeeId: '5', lastChanged: '2026-12-23T10:00:00.000Z' }]);
});

test('day: 0000-00-00 and empty text are no date', () => {
  assert.equal(hooks.day('0000-00-00'), null);
  assert.equal(hooks.day(''), null);
  assert.equal(hooks.day(null), null);
  assert.equal(hooks.day('2025-02-03'), '2025-02-03');
});

test('tables read all rows without a cursor, then only employees changed since it', async () => {
  const jobInfo = (await streamsOf(config)).find((s) => s.name === 'job_info');
  assert.equal(expr.render(jobInfo.def.request.path, { start: null }), '/employees/all/tables/jobInfo');
  assert.equal(expr.render(jobInfo.def.request.path, { start: '2025-01-01' }), '/employees/changed/tables/jobInfo');
  assert.equal(expr.render(jobInfo.def.request.query.since, { start: null }), null);
  assert.equal(expr.render(jobInfo.def.request.query.since, { start: '2025-01-01' }), '2025-01-01T00:00:00.000Z');
  assert.deepEqual(jobInfo.def.primaryKey, ['employee_id', 'id']);
  assert.equal(jobInfo.def.incremental.cursor, 'last_changed');
  const found = selectRecords({ table: 'jobInfo', employees: { 42: { lastChanged: '2026-01-02T03:04:05Z', rows: [{ id: 7, date: '2025-06-01', jobTitle: 'Lead', reportsTo: 'Ann' }] } } }, jobInfo.def.records, {}, hooks, hooks);
  const row = jobInfo.toRow(found[0].record, jobInfo.scope({}));
  assert.deepEqual([row.id, row.employee_id, row.date, row.job_title, row.reports_to, row.last_changed], ['7', '42', '2025-06-01', 'Lead', 'Ann', '2026-01-02T03:04:05.000Z']);
});

test('employee changes and time off always send a since time (BambooHR requires one)', async () => {
  const streams = await streamsOf(config);
  const changes = streams.find((s) => s.name === 'employee_changes');
  assert.equal(expr.render(changes.def.request.query.since, { start: null, vars: varsOf(config) }), '1970-01-01T00:00:00.000Z');
  assert.equal(expr.render(changes.def.request.query.since, { start: '2025-02-01T10:00:00Z', vars: varsOf(config) }), '2025-02-01T10:00:00.000Z');
  const off = streams.find((s) => s.name === 'time_off_requests');
  assert.equal(expr.render(off.def.request.query.updatedSince, { start: null, vars: varsOf(config) }), '1970-01-01T00:00:00.000Z');
  assert.equal(off.def.incremental.cursor, 'updated');
  assert.equal(off.def.incremental.sorted, true);
});

test('rows: IDs as text, nested time off fields, users without an employee', async () => {
  const streams = await streamsOf(config);
  const employees = streams.find((s) => s.name === 'employees');
  const e = employees.toRow({ employeeId: 123, firstName: 'Ava', status: 'Active', hireDate: '0000-00-00', departmentId: 7, reportsToId: null, _restrictedFields: ['ssn'], ssn: 'x' }, employees.scope({}));
  assert.deepEqual([e.employee_id, e.first_name, e.hire_date, e.department_id, e.reports_to_id, e.restricted_fields], ['123', 'Ava', null, '7', null, ['ssn']]);
  assert.equal('ssn' in e, false);
  const off = streams.find((s) => s.name === 'time_off_requests');
  const o = off.toRow({ id: '1348', employeeId: '5', start: '2026-05-04', end: '2026-05-06', updated: '2026-04-20T19:45:00Z', status: { lastChanged: '2026-04-20', lastChangedByUserId: '1', status: 'approved' }, type: { id: '2', name: 'Vacation' }, amount: { unit: 'days', amount: '3' }, notes: { employee: 'Family trip', manager: '' } }, off.scope({}));
  assert.deepEqual([o.status, o.type_id, o.type_name, o.amount, o.unit, o.employee_note, o.updated], ['approved', '2', 'Vacation', 3, 'days', 'Family trip', '2026-04-20T19:45:00.000Z']);
  const users = streams.find((s) => s.name === 'users');
  const list = selectRecords({ 1: { id: 1, employeeId: 0, firstName: 'A' }, 2: { id: 2, employeeId: 56 } }, users.def.records, {}, hooks, hooks);
  assert.deepEqual(list.map(({ record }) => users.toRow(record, users.scope({})).employee_id), [null, '56']);
});

test('applicant tracking streams only when asked for', async () => {
  assert.deepEqual((await streamsOf(config)).map((s) => s.name), CORE);
  assert.deepEqual((await streamsOf({ ...config, include_ats: true })).map((s) => s.name), [...CORE, 'job_openings', 'job_applications']);
});

test('Test source: no such company, a forbidden key, and a domain that is not one', async () => {
  await withApi(() => ({ status: 404, text: '', headers: { 'x-bamboohr-error-message': 'Company not found' } }), async () => {
    const s = await source().check(config);
    assert.equal(s.connectionStatus.status, 'FAILED');
    assert.match(s.connectionStatus.message, /There is no BambooHR company acme\. Check the company domain\./);
  });
  await withApi(() => ({ status: 403, text: '' }), async ({ server }) => {
    const s = await source().check(config);
    assert.match(s.connectionStatus.message, /would not let the key read employees\. The key's user must be enabled/);
    assert.equal(server.requests[0].query.get('page[limit]'), '1');
    assert.equal(server.requests[0].headers.accept, 'application/json', 'BambooHR answers XML without it');
  });
  const bad = await source().check({ ...config, company_domain: 'not a domain' });
  assert.equal(bad.connectionStatus.status, 'FAILED');
  assert.match(bad.connectionStatus.message, /first part of your BambooHR address/);
});

test('the connector registers with the core; changes, tables and time off are incremental', async () => {
  const coreApi = fakeApi();
  const inlet = core.activate(coreApi);
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', inlet);
  connector.activate(api);
  assert.ok(inlet.listConnectors().some((c) => c.type === 'source-bamboohr'));
  const catalog = await coreApi.invoke('inlet:discover', 'source-bamboohr', config);
  assert.deepEqual(catalog.streams.map((s) => s.name), CORE);
  assert.deepEqual(catalog.streams.filter((s) => s.sourceDefinedCursor).map((s) => s.name), ['employee_changes', 'job_info', 'employment_status', 'compensation', 'time_off_requests']);
  api.dispose();
  coreApi.dispose();
});

test('without core 0.2.0 the connector says what to install', () => {
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', { apiVersion: 1, registerSource() {} });
  assert.throws(() => connector.activate(api), /0\.2\.0 or later/);
});

test('the package is an ingestion extension that needs the Inlet core', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'package.json'), 'utf8'));
  assert.equal(pkg.name, 'inlet-source-bamboohr');
  assert.equal(pkg.displayName, 'Inlet source: BambooHR');
  assert.equal(pkg.category, 'ingestion');
  assert.deepEqual(pkg.extensionDependencies, ['rosetta-studio.inlet']);
  assert.equal(pkg.main, 'main.js');
});

test('text: IDs become text, and null stays null', () => {
  assert.equal(hooks.text(7), '7');
  assert.equal(hooks.text('7'), '7');
  assert.equal(hooks.text(null), null);
  assert.equal(hooks.text(undefined), null);
  assert.equal(hooks.text(''), null);
});
