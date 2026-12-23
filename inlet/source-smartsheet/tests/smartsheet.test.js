'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { fakeApi } = require('../../core/tests/support/studio');
const { startApi, redirect } = require('../../core/tests/support/apiServer');
const core = require('../../core/main');
const { validateDefinition, loadConfigSource, selectRecords } = require('../../core/lib/declarative');
const expr = require('../../core/lib/expr');
const connector = require('../main');
const hooks = require('../hooks');
const definition = require('../connector.json');
const { createSmartsheetApi, ORIGIN } = require('./recorded/smartsheetApi');

const source = () => loadConfigSource(path.join(__dirname, '..', 'connector.json'));
const config = { token: 't', region: 'us', start_date: '2025-01-01' };
const STREAMS = ['sheets', 'columns', 'rows', 'workspaces', 'reports', 'dashboards', 'users', 'groups'];

// The connector's vars for a config, worked out in order as the engine does.
const varsOf = (cfg) => {
  const scope = { config: cfg, vars: {} };
  for (const [name, template] of Object.entries(definition.vars)) scope.vars[name] = expr.render(template, scope, hooks);
  return scope.vars;
};

const withApi = async (fn) => {
  const api = createSmartsheetApi();
  const server = await startApi(api.handler);
  redirect({ [ORIGIN]: server });
  try {
    await fn(api, server);
  } finally {
    await server.close();
    delete process.env.INLET_HTTP_REDIRECT;
  }
};

test('the connector config has no problems', () => {
  assert.deepEqual(validateDefinition(definition, { hooks }), []);
});

test('the region picks the API host; a Bearer token, trimmed and secret', () => {
  const base = (region) => varsOf({ token: 't', region }).base;
  assert.equal(base('us'), 'https://api.smartsheet.com/2.0');
  assert.equal(base(undefined), 'https://api.smartsheet.com/2.0');
  assert.equal(base('EU'), 'https://api.smartsheet.eu/2.0');
  assert.equal(base('au'), 'https://api.smartsheet.au/2.0');
  assert.equal(base('gov'), 'https://api.smartsheetgov.com/2.0');
  assert.deepEqual(definition.spec.properties.region.enum, ['us', 'eu', 'au', 'gov']);
  assert.equal(varsOf({ token: ' abc ' }).token, 'abc');
  assert.deepEqual(definition.requester.auth, { type: 'bearer', token: '{{ vars.token }}' });
  assert.equal(definition.spec.properties.token.secret, true);
});

test('sheets: by name (any case) or ID, separated by commas; empty for all', async () => {
  assert.deepEqual(varsOf({ sheets: ' Project Plan, BUDGET ,, 4583173393803140' }).sheets, ['project plan', 'budget', '4583173393803140']);
  assert.deepEqual(varsOf({}).sheets, []);
  const sheets = (await source().streams(config)).find((s) => s.name === 'sheets');
  const body = { data: [{ id: 4583173393803140, name: 'Project Plan' }, { id: 4583173393804140, name: 'Budget ' }, { id: 1, name: 'Archive' }] };
  const pick = (cfg) => selectRecords(body, sheets.def.records, { vars: varsOf(cfg) }, hooks, hooks).map((f) => f.record.id);
  assert.deepEqual(pick({ sheets: 'budget, 4583173393803140' }), [4583173393803140, 4583173393804140]);
  assert.deepEqual(pick({}), [4583173393803140, 4583173393804140, 1]);
});

test('error text: the message with its error code', () => {
  const [withCode, message] = definition.requester.error;
  assert.equal(expr.render(withCode, { response: { errorCode: 4003, message: 'Rate limit exceeded.', refId: 'x' } }), 'Rate limit exceeded. (error 4003)');
  assert.equal(expr.render(withCode, { response: { message: 'Oops' } }), null);
  assert.equal(expr.render(message, { response: { message: 'Oops' } }), 'Oops');
});

test('cellValues and cellDisplayValues: a row\'s cells keyed by column title', () => {
  const columns = [{ id: 1, title: 'Task' }, { id: 2, title: 'Done' }, { id: 3, title: 'Owner' }, { id: 4, title: 'Cost' }];
  const cells = [{ columnId: 1, value: 'Plan', displayValue: 'Plan' }, { columnId: 2, value: true }, { columnId: 3, value: 'a@example.com', displayValue: 'Ana' }, { columnId: 4, value: 1250.5, displayValue: '$1,250.50' }, { columnId: 9, value: 'x' }];
  assert.deepEqual(hooks.cellValues(cells, columns), { Task: 'Plan', Done: true, Owner: 'a@example.com', Cost: 1250.5, 9: 'x' });
  assert.deepEqual(hooks.cellDisplayValues(cells, columns), { Task: 'Plan', Done: true, Owner: 'Ana', Cost: '$1,250.50', 9: 'x' });
  assert.deepEqual(hooks.cellValues([{ columnId: 1 }], columns), { Task: null }, 'a cell with no value is null');
  assert.deepEqual(hooks.cellValues([], columns), {});
  assert.equal(hooks.cellValues(undefined, columns), null);
  assert.deepEqual(hooks.cellValues([{ columnId: 2, value: false }], undefined), { 2: false });
});

test('rows: changed since the cursor with rowsModifiedSince, 500 a page, only sheets changed since the start', async () => {
  const streams = await source().streams(config);
  assert.deepEqual(streams.map((s) => s.name), STREAMS);
  const rows = streams.find((s) => s.name === 'rows');
  const q = rows.def.request.query;
  assert.equal(expr.render(q.rowsModifiedSince, { start: '2025-01-01' }), '2025-01-01T00:00:00.000Z');
  assert.equal(expr.render(q.rowsModifiedSince, { start: null }), null);
  assert.equal(q.pageSize, 500);
  assert.equal(q.include, 'writerInfo');
  assert.equal(q.exclude, 'nonexistentCells');
  assert.equal(rows.def.incremental.cursor, 'modified_at');
  assert.deepEqual(rows.def.primaryKey, ['sheet_id', 'id']);
  assert.equal(rows.def.dedupe, true);
  const sheetChanged = (modified, start) => expr.truthy(expr.render(rows.def.slices.where, { start, record: { modified_at: modified } }));
  assert.equal(sheetChanged('2024-12-31T23:59:59Z', '2025-01-01'), false);
  assert.equal(sheetChanged('2025-01-01T00:00:00Z', '2025-01-01'), true);
  assert.equal(sheetChanged('2001-01-01T00:00:00Z', null), true);
  assert.equal(sheetChanged(null, '2025-01-01'), true);
  // A page past the end gives the last page again, so the read also stops
  // when the pages cover the sheet's totalRowCount.
  const stop = (number, total) => expr.truthy(expr.render(rows.def.paginate.stop, { page: { number }, response: { totalRowCount: total } }));
  assert.equal(stop(2, 1050), false);
  assert.equal(stop(3, 1050), true);
  assert.equal(stop(1, 500), true);
  assert.equal(stop(1, undefined), false);
  assert.equal(rows.def.paginate.size, 500);
});

test('row values: the sheet from the answer, users as emails, cells by title', async () => {
  const rows = (await source().streams(config)).find((s) => s.name === 'rows');
  const response = { id: 77, name: 'Plan', totalRowCount: 1, columns: [{ id: 1, title: 'Task' }, { id: 2, title: 'Done' }] };
  const row = rows.toRow({ id: 5, rowNumber: 1, parentId: 4, expanded: true, createdBy: { email: 'a@example.com', name: 'Ana' }, modifiedBy: { email: 'b@example.com' }, createdAt: '2025-01-01T00:00:00Z', modifiedAt: '2025-01-02T03:04:05Z', cells: [{ columnId: 1, value: 'Plan' }, { columnId: 2, value: true }] }, { response, slice: { parent: { id: 77, name: 'Plan' } } });
  assert.deepEqual([row.sheet_id, row.sheet_name, row.id, row.row_number, row.parent_id, row.sibling_id, row.created_by, row.modified_by], [77, 'Plan', 5, 1, 4, null, 'a@example.com', 'b@example.com']);
  assert.deepEqual(row.values, { Task: 'Plan', Done: true });
  assert.equal(row.modified_at, '2025-01-02T03:04:05.000Z');
  assert.equal(row.cells.length, 2);
  const columns = (await source().streams(config)).find((s) => s.name === 'columns');
  const col = columns.toRow({ id: 9, index: 0, title: 'Row ID', type: 'TEXT_NUMBER', systemColumnType: 'AUTO_NUMBER', autoNumberFormat: { prefix: 'R-' }, options: ['a'] }, { slice: { parent: { id: 77, name: 'Plan' } } });
  assert.deepEqual([col.sheet_id, col.system_column_type, col.auto_number_format, col.options], [77, 'AUTO_NUMBER', { prefix: 'R-' }, ['a']]);
});

test('paging: page and pageSize to totalPages, or maxItems and lastKey for workspaces and dashboards', async () => {
  const streams = await source().streams(config);
  for (const name of ['sheets', 'columns', 'reports', 'users', 'groups']) {
    const s = streams.find((x) => x.name === name);
    assert.equal(s.def.paginate.type, 'page_number', name);
    assert.equal(s.def.request.query.pageSize, 100);
    assert.equal(expr.truthy(expr.render(s.def.paginate.stop, { page: { number: 2 }, response: { totalPages: 2 } })), true);
    assert.equal(expr.truthy(expr.render(s.def.paginate.stop, { page: { number: 1 }, response: { totalPages: 2 } })), false);
  }
  for (const name of ['workspaces', 'dashboards']) {
    const s = streams.find((x) => x.name === name);
    assert.equal(s.def.paginate.type, 'token', name);
    assert.deepEqual(Object.keys(s.def.request.query), ['maxItems', 'lastKey']);
    assert.equal(expr.render(s.def.paginate.token, { response: { lastKey: 'abc' } }), 'abc');
  }
  assert.deepEqual(streams.filter((s) => s.def.incremental).map((s) => s.name), ['rows']);
});

test('Test source: signed in, a refused token, bad settings', async () => {
  await withApi(async (api, server) => {
    const ok = await source().check({ token: api.token });
    assert.equal(ok.connectionStatus.status, 'SUCCEEDED', ok.connectionStatus.message);
    assert.equal(ok.connectionStatus.message, 'Signed in to Smartsheet (us region) as user0@example.com; every sheet you can see will be read.');
    assert.equal(server.requests[0].path, '/2.0/users/me');
    assert.equal(server.requests[0].headers.authorization, `Bearer ${api.token}`);
    const refused = await source().check({ token: 'nope', region: 'us' });
    assert.equal(refused.connectionStatus.status, 'FAILED');
    assert.match(refused.connectionStatus.message, /refused the token \(Your Access Token is invalid\. \(error 1002\)\)\. A token works only in its own region/);
    const noToken = await source().check({ token: ' ' });
    assert.match(noToken.connectionStatus.message, /Paste a Smartsheet API access token/);
    const badRegion = await source().check({ token: 't', region: 'mars' });
    assert.match(badRegion.connectionStatus.message, /The region is us, eu, au or gov/);
  });
});

test('the recorded API answers like Smartsheet: the last page past the end, removed paging refused, rows changed since', () => {
  const api = createSmartsheetApi();
  const req = (p, q = {}) => ({ method: 'GET', path: `/2.0${p}`, query: new URLSearchParams(q), headers: { authorization: `Bearer ${api.token}` } });
  assert.equal(api.handler(req('/users', { page: '9' })).json.pageNumber, 2);
  assert.equal(api.handler(req('/sights', { page: '1' })).status, 400);
  const changed = api.handler(req(`/sheets/${api.sheetId(0)}`, { rowsModifiedSince: '2025-09-01T00:00:00Z' })).json;
  assert.ok(changed.rows.length > 0 && changed.rows.length < 100 && changed.totalRowCount === 1050);
  assert.equal(api.handler(req('/users/me')).status, 429, 'the fourth request is rate limited');
  assert.equal(api.handler(req(`/sheets/${api.sheetId(0)}`, { pageSize: '500', page: '3' })).json.rows[0].rowNumber, 1001);
  assert.equal(api.handler({ ...req('/users/me'), headers: {} }).status, 401);
  assert.equal(api.handler(req('/sheets/1')).status, 404);
});

test('the connector registers with the core and lists its streams', async () => {
  const coreApi = fakeApi();
  const inlet = core.activate(coreApi);
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', inlet);
  connector.activate(api);
  assert.ok(inlet.listConnectors().some((c) => c.type === 'source-smartsheet'));
  const catalog = await coreApi.invoke('inlet:discover', 'source-smartsheet', config);
  assert.deepEqual(catalog.streams.map((s) => s.name), STREAMS);
  assert.deepEqual(catalog.streams.filter((s) => s.sourceDefinedCursor).map((s) => s.name), ['rows']);
  api.dispose();
  coreApi.dispose();
});

test('without core 0.2.0 the connector says what to install', () => {
  const api = fakeApi();
  api.exportsById.set('rosetta-studio.inlet', { apiVersion: 1, registerSource() {} });
  assert.throws(() => connector.activate(api), /0\.2\.0 or later/);
});
