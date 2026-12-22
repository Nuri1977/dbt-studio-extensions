'use strict';
// Recorded Airtable Web API for the tests: three bases, their tables with
// fields and views, and records, in the shape of Airtable's API reference,
// served the way the endpoints answer: /v0/meta/whoami, /v0/meta/bases and
// /v0/meta/bases/{baseId}/tables, records with pageSize (at most 100) and
// offset, a bearer token, and one 429 (Airtable waits 30 seconds; Retry-After
// 1 here). Not captured from a real account.

const TOKEN = 'patRecorded0000.0000000000000000000000000000000000000000000000000000';
const T0 = Date.parse('2025-01-01T00:00:00Z');
const iso = (ms) => new Date(ms).toISOString();

const LAYOUT = [
  { id: 'appSales00000001', name: 'Sales', tables: [['tblDeals00000001', 'Deals', 250], ['tblContacts00001', 'Contacts', 40], ['tblArchive000001', 'Archive', 0]] },
  { id: 'appOps0000000002', name: 'Operations', tables: [['tblTasks00000002', 'Tasks', 130], ['tblVendors000002', 'Vendors', 7]] },
  { id: 'appPrivate000003', name: 'Private notes', tables: [['tblNotes00000003', 'Notes', 15]] },
];

const fieldsOf = (table) => [
  { id: 'fldName', name: 'Name', type: 'singleLineText' },
  { id: 'fldAmount', name: 'Amount', type: 'currency', options: { precision: 2, symbol: '€' } },
  { id: 'fldStage', name: 'Stage', type: 'singleSelect', options: { choices: [{ id: 'sel1', name: 'Open', color: 'blueLight2' }, { id: 'sel2', name: 'Won', color: 'greenLight2' }] } },
  { id: 'fldOwner', name: 'Owner', type: 'singleCollaborator', description: `Who owns the ${table.toLowerCase()} row` },
];

const record = (tableId, i) => ({
  id: `rec${tableId.slice(3, 8)}${String(i).padStart(9, '0')}`,
  createdTime: iso(T0 + i * 3600000),
  fields: { Name: `${tableId.slice(3, 8)} ${i}`, ...(i % 3 ? { Amount: (i * 37) % 900 + 0.5 } : {}), Stage: i % 4 ? 'Open' : 'Won', ...(i % 5 ? { Owner: { id: 'usrA', email: 'owner@example.com', name: 'Owner' } } : {}) },
});

const createAirtableApi = () => {
  let rows;
  let calls = 0;
  const build = () => {
    rows = {};
    for (const base of LAYOUT) for (const [id, , n] of base.tables) rows[id] = Array.from({ length: n }, (_, k) => record(id, k + 1));
  };
  build();
  const refused = { status: 401, json: { error: { type: 'AUTHENTICATION_REQUIRED', message: 'Authentication required' } } };
  const handler = (req) => {
    if (req.headers.authorization !== `Bearer ${TOKEN}`) return refused;
    calls += 1;
    if (calls === 5) return { status: 429, headers: { 'retry-after': '1' }, json: { errors: [{ error: 'RATE_LIMIT_REACHED', message: 'Rate limit exceeded. Please try again later' }] } };
    if (req.path === '/v0/meta/whoami') return { json: { id: 'usrRecorded00001', email: 'owner@example.com', scopes: ['data.records:read', 'schema.bases:read', 'user.email:read'] } };
    if (req.path === '/v0/meta/bases') {
      // One base per page here, so the offset is followed.
      const from = req.query.get('offset') ? Number(req.query.get('offset').slice(3)) : 0;
      const bases = LAYOUT.slice(from, from + 1).map((b) => ({ id: b.id, name: b.name, permissionLevel: b.id === 'appPrivate000003' ? 'read' : 'create' }));
      return { json: { bases, ...(from + 1 < LAYOUT.length ? { offset: `itr${from + 1}` } : {}) } };
    }
    let m = /^\/v0\/meta\/bases\/([^/]+)\/tables$/.exec(req.path);
    if (m) {
      const base = LAYOUT.find((b) => b.id === m[1]);
      if (!base) return { status: 404, json: { error: { type: 'NOT_FOUND', message: 'Could not find what you are looking for' } } };
      return { json: { tables: base.tables.map(([id, name]) => ({ id, name, primaryFieldId: 'fldName', description: name === 'Deals' ? 'Open and won deals' : undefined, fields: fieldsOf(name), views: [{ id: `viw${id.slice(3, 10)}`, name: 'Grid view', type: 'grid' }] })) } };
    }
    m = /^\/v0\/([^/]+)\/([^/]+)$/.exec(req.path);
    if (m && rows[m[2]]) {
      const size = Math.min(Number(req.query.get('pageSize') || 100), 100);
      const from = req.query.get('offset') ? Number(req.query.get('offset').split('/')[1]) : 0;
      const page = rows[m[2]].slice(from, from + size);
      return { json: { records: page, ...(from + size < rows[m[2]].length ? { offset: `itr${m[2].slice(3, 8)}/${from + size}` } : {}) } };
    }
    return { status: 404, json: { error: { type: 'NOT_FOUND', message: 'Could not find what you are looking for' } } };
  };
  return {
    token: TOKEN,
    handler,
    reset: build,
    // Five new deals, one deal won, two new tasks.
    advance: () => {
      for (let k = 1; k <= 5; k += 1) rows.tblDeals00000001.push(record('tblDeals00000001', 250 + k));
      rows.tblDeals00000001[0].fields.Stage = 'Won';
      rows.tblDeals00000001[0].fields.Amount = 1200;
      for (let k = 1; k <= 2; k += 1) rows.tblTasks00000002.push(record('tblTasks00000002', 130 + k));
    },
  };
};

module.exports = { createAirtableApi, TOKEN };
