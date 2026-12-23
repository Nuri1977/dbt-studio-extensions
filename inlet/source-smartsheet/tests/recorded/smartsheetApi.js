'use strict';
// Recorded Smartsheet API 2.0 for the tests, written by hand in the shape of
// Smartsheet's own API reference; NOT captured from a real account.
//
// https://api.smartsheet.com/2.0 (the EU, Australia and Gov regions have
// their own hosts), signed in with a Bearer API access token. Sheets,
// columns, reports, users and groups page with page and pageSize (100 by
// default) and answer { pageNumber, pageSize, totalPages, totalCount, data };
// a page past the end gives the last page again, as the reference says.
// Workspaces and dashboards (sights) page with maxItems (at least 100) and
// lastKey, answering { data, lastKey } (lastKey only while more follow);
// dashboards refuse page, pageSize and includeAll (400) since those were
// removed. GET /sheets/{id} answers the sheet with its columns and a page
// of its rows (page, pageSize), only the rows changed on or after
// rowsModifiedSince when it is given, createdBy and modifiedBy with
// include=writerInfo, and empty cells left out with
// exclude=nonexistentCells; its totalRowCount counts every row of the
// sheet. Errors as { errorCode, message, refId }, and one 429 (errorCode
// 4003) on the way.

const ORIGIN = 'https://api.smartsheet.com';
const TOKEN = 'recordedsmartsheettoken0000000000000';
const HOUR = 3600 * 1000;
const DAY = 24 * HOUR;
const T0 = Date.parse('2025-01-01T00:00:00Z');

// Smartsheet writes times as 2025-01-01T00:00:00Z.
const ts = (t) => new Date(t).toISOString().replace('.000Z', 'Z');
const fail = (status, errorCode, message) => ({ status, json: { errorCode, message, refId: `ref${errorCode}x${status}` } });
const link = (kind, k) => `https://app.smartsheet.com/${kind}/${Buffer.from(`${kind}${k}`).toString('base64').replace(/[^A-Za-z0-9]/g, '').slice(0, 12)}`;
const user = (k) => ({ email: `user${k}@example.com`, name: `User ${k}` });

const sheetId = (k) => 4583173393803140 + k * 1000;
const colId = (sheet, k) => 7960873114331012 + sheet * 100 + k;
const rowId = (sheet, k) => 2331373580117892 + sheet * 100000 + k;

// The sheets: their columns and how many rows each has.
const SHEETS = [
  { name: 'Project Plan', rows: 1050, old: 50, cols: [['Task Name', 'TEXT_NUMBER', true], ['Status', 'PICKLIST'], ['Assigned To', 'CONTACT_LIST'], ['Start', 'DATE'], ['Finish', 'DATE'], ['Done', 'CHECKBOX'], ['% Complete', 'TEXT_NUMBER'], ['Row ID', 'TEXT_NUMBER', false, 'AUTO_NUMBER']] },
  { name: 'Budget', rows: 40, old: 0, cols: [['Item', 'TEXT_NUMBER', true], ['Amount', 'TEXT_NUMBER'], ['Approved', 'CHECKBOX'], ['Owner', 'CONTACT_LIST'], ['Due', 'DATE']] },
  { name: 'Hiring', rows: 0, old: 0, cols: [['Candidate', 'TEXT_NUMBER', true], ['Role', 'PICKLIST'], ['Stage', 'PICKLIST'], ['Recruiter', 'CONTACT_LIST'], ['Applied', 'DATE'], ['Notes', 'TEXT_NUMBER']] },
  { name: 'Old Tracker', rows: 30, old: 30, cols: [['Ticket', 'TEXT_NUMBER', true], ['Severity', 'PICKLIST'], ['Closed', 'CHECKBOX'], ['Closed On', 'DATE']] },
  { name: 'Archive', rows: 10, old: 0, cols: [['Name', 'TEXT_NUMBER', true], ['Year', 'TEXT_NUMBER']] },
];

const column = (s, k, [title, type, primary, systemColumnType]) => ({
  id: colId(s, k),
  version: 0,
  index: k,
  title,
  type,
  ...(primary ? { primary: true } : {}),
  ...(type === 'PICKLIST' ? { options: ['Not Started', 'In Progress', 'Complete'] } : {}),
  ...(type === 'CHECKBOX' ? { symbol: 'FLAG' } : {}),
  ...(systemColumnType ? { systemColumnType, autoNumberFormat: { prefix: 'R-', fill: '0000', startingNumber: 1 }, locked: true, lockedForUser: true } : {}),
  validation: type === 'PICKLIST',
  width: 150,
  ...(title === 'Notes' ? { hidden: true } : {}),
  ...(title === 'Done' ? { description: 'Ticked when the task is finished' } : {}),
});

// A cell of row k in column c, as the API writes it for that column type.
const cell = (col, k, edits = {}) => {
  if (edits[col.title] !== undefined) return { columnId: col.id, value: edits[col.title], displayValue: String(edits[col.title]) };
  if (col.title === 'Notes' && k % 3) return { columnId: col.id }; // never filled in
  switch (col.type) {
    case 'CHECKBOX':
      return { columnId: col.id, value: k % 2 === 0 };
    case 'DATE':
      return { columnId: col.id, value: new Date(T0 + (k % 200) * DAY).toISOString().slice(0, 10) };
    case 'CONTACT_LIST':
      return { columnId: col.id, value: `user${k % 7}@example.com`, displayValue: `User ${k % 7}` };
    case 'PICKLIST':
      return { columnId: col.id, value: ['Not Started', 'In Progress', 'Complete'][k % 3], displayValue: ['Not Started', 'In Progress', 'Complete'][k % 3] };
    default:
      if (col.systemColumnType === 'AUTO_NUMBER') return { columnId: col.id, value: `R-${String(k + 1).padStart(4, '0')}`, displayValue: `R-${String(k + 1).padStart(4, '0')}` };
      if (col.title === '% Complete' || col.title === 'Amount' || col.title === 'Year') return { columnId: col.id, value: col.title === '% Complete' ? (k % 5) / 4 : 100 * (k + 1), displayValue: col.title === '% Complete' ? `${(k % 5) * 25}%` : (100 * (k + 1)).toLocaleString('en-US') };
      return { columnId: col.id, value: `${col.title} ${k}`, displayValue: `${col.title} ${k}` };
  }
};

const createSmartsheetApi = () => {
  let data;
  let calls = 0;

  const row = (s, k, modified, edits) => {
    const cols = data.sheets[s].columns;
    return {
      id: rowId(s, k),
      rowNumber: k + 1,
      ...(k % 10 ? { parentId: rowId(s, k - (k % 10)) } : {}),
      ...(k % 10 > 1 ? { siblingId: rowId(s, k - 1) } : {}),
      expanded: true,
      locked: k === 3,
      lockedForUser: false,
      createdAt: ts(modified - 3 * DAY),
      modifiedAt: ts(modified),
      createdBy: user(k % 7),
      modifiedBy: user((k + 1) % 7),
      cells: cols.map((c) => cell(c, k, edits)),
    };
  };

  const build = () => {
    data = { sheets: [] };
    SHEETS.forEach((def, s) => {
      const sheet = {
        id: sheetId(s),
        name: def.name,
        version: 10 + s,
        accessLevel: s === 4 ? 'VIEWER' : 'OWNER',
        permalink: link('sheets', s),
        createdAt: ts(T0 - (400 - s) * DAY),
        modifiedAt: null,
        source: s === 1 ? { id: 1234567890, type: 'template' } : undefined,
        columns: def.cols.map((c, k) => column(s, k, c)),
        rows: [],
      };
      data.sheets.push(sheet);
      // Rows: the oldest `old` changed in 2024, then one every 6 hours from
      // January 2025 (each sheet a few minutes apart).
      sheet.rows = Array.from({ length: def.rows }, (_, k) => row(s, k, k < def.old ? T0 - (def.old - k) * HOUR - DAY : T0 + (k - def.old) * 6 * HOUR + s * 7 * 60 * 1000));
      const last = sheet.rows.reduce((m, r) => Math.max(m, Date.parse(r.modifiedAt)), def.name === 'Hiring' ? T0 + 30 * DAY : T0 - 300 * DAY);
      sheet.modifiedAt = ts(last + 60 * 1000);
    });
    data.workspaces = Array.from({ length: 130 }, (_, k) => ({ id: 1050000000000000 + k, name: `Workspace ${k}`, accessLevel: k % 4 ? 'EDITOR' : 'OWNER', permalink: link('workspaces', k) }));
    data.reports = Array.from({ length: 12 }, (_, k) => ({ id: 3030000000000000 + k, name: `Report ${k}`, accessLevel: 'OWNER', permalink: link('reports', k), isSummaryReport: k % 4 === 0 }));
    data.sights = Array.from({ length: 7 }, (_, k) => ({ id: 6060000000000000 + k, name: `Dashboard ${k}`, accessLevel: 'VIEWER', permalink: link('dashboards', k), createdAt: ts(T0 + k * DAY), modifiedAt: ts(T0 + (k + 10) * DAY) }));
    data.users = Array.from({ length: 130 }, (_, k) => ({ id: 9090000000000000 + k, email: `user${k}@example.com`, name: `User ${k}`, firstName: 'User', lastName: String(k), profileImage: { imageId: `img${k}`, height: 1050, width: 1050 }, status: k % 20 === 19 ? 'PENDING' : 'ACTIVE', admin: k === 0, groupAdmin: k < 3, licensedSheetCreator: k < 40, resourceViewer: false, sheetCount: -1 }));
    data.groups = Array.from({ length: 4 }, (_, k) => ({ id: 2020000000000000 + k, name: `Group ${k}`, description: k ? `Team ${k}` : null, owner: 'user0@example.com', ownerId: 9090000000000000, createdAt: ts(T0 - 100 * DAY), modifiedAt: ts(T0 + k * DAY) }));
  };
  build();

  // page and pageSize; a page past the end gives the last page.
  const pageOf = (req, rows) => {
    const size = Math.max(1, Number(req.query.get('pageSize') || 100));
    const totalPages = Math.max(1, Math.ceil(rows.length / size));
    const page = Math.min(totalPages, Math.max(1, Number(req.query.get('page') || 1)));
    return { pageNumber: page, pageSize: size, totalPages, totalCount: rows.length, data: rows.slice((page - 1) * size, page * size) };
  };

  // maxItems and lastKey: an opaque token (here the offset, base64).
  const tokenPageOf = (req, rows) => {
    for (const removed of ['page', 'pageSize', 'includeAll', 'paginationType']) if (req.query.has(removed)) return fail(400, 1018, `The value for query parameter ${removed} is not supported.`);
    const max = Math.max(100, Number(req.query.get('maxItems') || 100));
    const from = req.query.get('lastKey') ? Number(Buffer.from(req.query.get('lastKey'), 'base64').toString().slice(4)) : 0;
    const out = { data: rows.slice(from, from + max) };
    if (from + max < rows.length) out.lastKey = Buffer.from(`key:${from + max}`).toString('base64');
    return { json: out };
  };

  const sheetSummary = (sheet) => ({ id: sheet.id, name: sheet.name, accessLevel: sheet.accessLevel, permalink: sheet.permalink, createdAt: sheet.createdAt, modifiedAt: sheet.modifiedAt, ...(sheet.source ? { source: sheet.source } : {}) });

  const handler = (req) => {
    if (req.headers.authorization !== `Bearer ${TOKEN}`) return fail(401, 1002, 'Your Access Token is invalid.');
    calls += 1;
    if (calls === 4) return fail(429, 4003, 'Rate limit exceeded.');
    if (req.method !== 'GET') return fail(405, 1011, 'Method not allowed');
    const p = req.path.replace(/^\/2\.0/, '');
    if (p === '/users/me') return { json: { id: 9090000000000000, email: 'user0@example.com', firstName: 'User', lastName: '0', locale: 'en_US', timeZone: 'Europe/Skopje', admin: true, licensedSheetCreator: true, account: { id: 777, name: 'Rosetta Test' } } };
    if (p === '/sheets') return { json: pageOf(req, data.sheets.map(sheetSummary)) };
    if (p === '/workspaces') return tokenPageOf(req, data.workspaces);
    if (p === '/sights') return tokenPageOf(req, data.sights);
    if (p === '/reports') return { json: pageOf(req, data.reports) };
    if (p === '/users') return { json: pageOf(req, data.users) };
    if (p === '/groups') return { json: pageOf(req, data.groups) };
    const m = /^\/sheets\/(\d+)(\/columns)?$/.exec(p);
    if (!m) return fail(404, 1006, 'Not Found.');
    const sheet = data.sheets.find((x) => String(x.id) === m[1]);
    if (!sheet) return fail(404, 1006, 'Not Found.');
    if (m[2]) return { json: pageOf(req, sheet.columns) };
    let rows = sheet.rows;
    const since = req.query.get('rowsModifiedSince');
    if (since) {
      if (Number.isNaN(Date.parse(since))) return fail(400, 1018, `The value for rowsModifiedSince was not valid: ${since}`);
      rows = rows.filter((r) => Date.parse(r.modifiedAt) >= Date.parse(since));
    }
    const include = (req.query.get('include') || '').split(',');
    const exclude = (req.query.get('exclude') || '').split(',');
    rows = rows.map((r) => {
      const out = { ...r, cells: exclude.includes('nonexistentCells') ? r.cells.filter((c) => c.value !== undefined) : r.cells };
      if (!include.includes('writerInfo')) {
        delete out.createdBy;
        delete out.modifiedBy;
      }
      return out;
    });
    const page = req.query.has('page') || req.query.has('pageSize') ? pageOf(req, rows).data : rows;
    return { json: { id: sheet.id, name: sheet.name, version: sheet.version, totalRowCount: sheet.rows.length, accessLevel: sheet.accessLevel, effectiveAttachmentOptions: ['FILE'], ganttEnabled: false, dependenciesEnabled: false, resourceManagementEnabled: false, cellImageUploadEnabled: true, userSettings: { criticalPathEnabled: false, displaySummaryTasks: true }, permalink: sheet.permalink, createdAt: sheet.createdAt, modifiedAt: sheet.modifiedAt, isMultiPicklistEnabled: true, columns: sheet.columns, rows: page } };
  };

  return {
    token: TOKEN,
    sheetId,
    handler,
    reset: build,
    // Project Plan: two new rows and one changed; Hiring: its first row;
    // Budget: a new column (the sheet changes, its rows do not); a new user.
    advance: () => {
      const now = Date.now();
      const plan = data.sheets[0];
      plan.rows.push(row(0, 1050, now - 2 * HOUR), row(0, 1051, now - HOUR));
      const changed = plan.rows.find((r) => r.rowNumber === 101);
      Object.assign(changed, row(0, 100, now - 30 * 60 * 1000, { Status: 'Complete', Done: true }));
      plan.modifiedAt = ts(now - 20 * 60 * 1000);
      const hiring = data.sheets[2];
      hiring.rows.push(row(2, 0, now - 3 * HOUR));
      hiring.modifiedAt = ts(now - 3 * HOUR);
      const budget = data.sheets[1];
      budget.columns.push(column(1, 5, ['Notes', 'TEXT_NUMBER']));
      budget.modifiedAt = ts(now - 10 * 60 * 1000);
      data.users.push({ id: 9090000000000130, email: 'user130@example.com', name: 'User 130', firstName: 'User', lastName: '130', profileImage: null, status: 'PENDING', sheetCount: -1 });
    },
  };
};

module.exports = { createSmartsheetApi, ORIGIN };
