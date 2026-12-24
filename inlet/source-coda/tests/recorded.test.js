'use strict';
// End to end against recorded Coda responses (tests/recorded/codaApi.js,
// sample data written by hand in the shape of Coda's API reference, not
// captured from a real account): check, discover, a first sync of every
// stream into a DuckDB warehouse (with one rate limit answer on the way),
// then new and changed data and an incremental sync. Needs
// INLET_DUCKDB_NODE_API (see ../../core/tests/support/studio.js).
const assert = require('node:assert/strict');
const { runRecordedApiSuite } = require('../../core/tests/support/recordedApiSource');
const { createCodaApi } = require('./recorded/codaApi');
const connector = require('../main');

const api = createCodaApi();
// The token pasted with spaces around it; five of the seven docs, given
// with spaces; values keyed by column name; permissions on.
const docs = [0, 1, 2, 3, 4].map(api.docId).join(', ');
const config = { api_token: ` ${api.token} `, doc_ids: docs, use_column_names: true, lookback_minutes: 60, include_permissions: true };

runRecordedApiSuite({
  name: 'Coda',
  type: 'source-coda',
  connector,
  api: { origins: { [api.origin]: api.handler }, advance: api.advance },
  config,
  badConfig: { ...config, api_token: 'wrong' },
  badMessage: /Coda refused the API token \(Unauthorized\)/,
  streams: ['docs', 'pages', 'tables', 'columns', 'rows', 'formulas', 'controls', 'permissions'],
  // The five chosen docs, their pages, tables and views (with their
  // columns), the rows of every table (views left out: their rows are the
  // table's), formulas, controls and permissions.
  first: { docs: 5, pages: 30, tables: 20, columns: 110, rows: 2400, formulas: 10, controls: 15, permissions: 15 },
  // Full refresh streams again in full (a new page); rows: only those
  // changed from an hour before the saved cursor (the newest old row, a new
  // row and a changed row).
  second: { docs: 5, pages: 31, tables: 20, columns: 110, rows: 3, formulas: 10, controls: 15, permissions: 15 },
  after: async ({ n, warehouse, requests }) => {
    assert.ok(requests.filter((r) => r.headers.authorization !== 'Bearer wrong').every((r) => r.headers.authorization === `Bearer ${api.token}`), 'the token on every request, trimmed');

    assert.equal(await n("SELECT count(*) AS n FROM raw.docs WHERE id = 'Doc05AbCdE' OR id = 'Doc06AbCdE'"), 0, 'docs not chosen are left out');
    const [d] = await warehouse("SELECT name, owner, folder_name, workspace_name, source_doc_id, total_row_count::INTEGER AS rows, typeof(updated_at) AS ty FROM raw.docs WHERE id = 'Doc03AbCdE'");
    assert.deepEqual(d, { name: 'Doc 3', owner: 'reader@example.com', folder_name: 'Team', workspace_name: 'Example Co', source_doc_id: 'Doc00AbCdE', rows: 0, ty: 'TIMESTAMP WITH TIME ZONE' });
    const [p] = await warehouse("SELECT name, parent_page_id, content_type, is_hidden FROM raw.pages WHERE doc_id = 'Doc04AbCdE' AND id = 'canvas-d4p5'");
    assert.deepEqual(p, { name: 'Page 5', parent_page_id: 'canvas-d4p0', content_type: 'canvas', is_hidden: true });
    assert.equal(await n("SELECT count(*) AS n FROM raw.tables WHERE table_type = 'view'"), 5);
    const [c] = await warehouse("SELECT name, calculated, formula, format_type, is_array FROM raw.columns WHERE table_id = 'grid-t4' AND id = 'c-t4k3'");
    assert.deepEqual(c, { name: 'Estimate', calculated: true, formula: 'thisRow.Hours / 8', format_type: 'number', is_array: false });
    assert.equal(await n('SELECT count(*) AS n FROM raw.rows'), 2401);
    const [r] = await warehouse("SELECT table_name, name, \"values\"->>'Status' AS status, \"values\"->'Tags'->>0 AS tag FROM raw.rows WHERE table_id = 'grid-t3' AND id = 'i-t3r5'");
    assert.deepEqual(r, { table_name: 'Table 3', name: 'Item 3-5', status: 'Done', tag: null });
    const [t] = await warehouse("SELECT \"values\"->'Tags'->>1 AS tag FROM raw.rows WHERE table_id = 'grid-t2' AND id = 'i-t2r8'");
    assert.equal(t.tag, 'q1', 'lists stay lists (simpleWithArrays)');
    const [perm] = await warehouse("SELECT access, principal_type, principal_domain FROM raw.permissions WHERE id = 'perm-d2b'");
    assert.deepEqual(perm, { access: 'readonly', principal_type: 'domain', principal_domain: 'example.com' });
    assert.equal(await n("SELECT count(*) AS n FROM raw.controls WHERE control_type = 'slider'"), 5);

    const rows = requests.filter((r) => /\/rows$/.test(r.path));
    assert.ok(rows.every((r) => r.query.get('sortBy') === 'updatedAt' && r.query.get('valueFormat') === 'simpleWithArrays' && r.query.get('useColumnNames') === 'true' && r.query.get('limit') === '200'));
    assert.ok(!rows.some((r) => r.path.includes('/tables/table-v')), 'the rows of views are not read');
    assert.ok(rows.some((r) => r.query.get('pageToken')), 'rows were paged');
    const lists = requests.filter((r) => r.path === '/apis/v1/docs');
    assert.ok(lists.every((r) => r.query.get('limit') === '100'));
  },
});
