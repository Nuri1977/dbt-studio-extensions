'use strict';
// Recorded Coda API (v1, https://coda.io/apis/v1) for the tests, written by
// hand from Coda's own API reference (coda.io/developers/apis/v1), in the
// shape it documents. NOT captured from a real account: every record here is
// sample data made up for the tests.
//
// Signed in with Authorization: Bearer <token>; a wrong token answers 401
// with Coda's error object { statusCode, statusMessage, message }. Lists
// answer { items, href, nextPageToken, nextPageLink }, the next page asked
// for with pageToken (nextPageToken is there only while more follow), limit
// as asked, at most 100 here (200 for rows). GET /docs lists the docs the
// token can see; pages, tables (tables and views), formulas, controls and
// sharing permissions (acl/permissions) are listed per doc, columns and rows
// per table. Rows come oldest first by creation time unless sortBy is
// updatedAt; valueFormat=simpleWithArrays keeps lists as lists, and
// useColumnNames=true keys values by column name instead of column ID. One
// 429 on the way.

const ORIGIN = 'https://coda.io';
const TOKEN = 'recorded-coda-token-not-a-real-one-00000000';
const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const T0 = Date.parse('2025-03-01T08:00:00Z');
const DOCS = 7;
const BASE = `${ORIGIN}/apis/v1`;

const iso = (t) => new Date(t).toISOString().replace('.000Z', 'Z');
const fail = (status, statusMessage, message) => ({ status, json: { statusCode: status, statusMessage, message } });
const tokenOf = (offset) => Buffer.from(`o:${offset}`).toString('base64url');
const offsetOf = (token) => Number(Buffer.from(String(token), 'base64url').toString().slice(2));
const docId = (d) => `Doc${String(d).padStart(2, '0')}AbCdE`;

const createCodaApi = () => {
  let data;
  let calls = 0;
  const NOW = Date.now();
  // Rows were last changed two hours apart, the newest at END (UTC midnight
  // today, less a minute).
  const END = Math.floor(NOW / DAY) * DAY - MINUTE;

  const pageRef = (d, k) => ({ id: `canvas-d${d}p${k}`, type: 'page', href: `${BASE}/docs/${docId(d)}/pages/canvas-d${d}p${k}`, browserLink: `https://coda.io/d/_d${docId(d)}/_su${k}`, name: `Page ${k}` });
  const person = (k) => ({ '@context': 'http://schema.org/', '@type': 'Person', name: `Writer ${k}`, email: `writer${k}@example.com` });

  const doc = (d) => ({
    id: docId(d),
    type: 'doc',
    href: `${BASE}/docs/${docId(d)}`,
    browserLink: `https://coda.io/d/_d${docId(d)}`,
    icon: d % 2 ? { name: 'rocket', type: 'image/png', browserLink: 'https://cdn.coda.io/icons/rocket.png' } : null,
    name: `Doc ${d}`,
    owner: d === 6 ? 'someone@example.com' : 'reader@example.com',
    ownerName: d === 6 ? 'Someone Else' : 'Sam Reader',
    docSize: { totalRowCount: 0, tableAndViewCount: 4, pageCount: 4 + d, overApiSizeLimit: false },
    ...(d === 3 ? { sourceDoc: { id: docId(0), type: 'doc', browserLink: `https://coda.io/d/_d${docId(0)}`, href: `${BASE}/docs/${docId(0)}` } } : {}),
    createdAt: iso(T0 + d * DAY),
    updatedAt: iso(T0 + d * DAY + 20 * DAY),
    published: d === 1 ? { description: 'Our public roadmap', browserLink: 'https://coda.io/@sam/roadmap', imageLink: null, discoverable: true, earnCredit: false, mode: 'view', categories: [{ name: 'Product' }] } : null,
    folder: { id: `fl-${d % 2}`, type: 'folder', browserLink: `https://coda.io/docs?folderId=fl-${d % 2}`, name: d % 2 ? 'Team' : 'Personal' },
    workspace: { id: 'ws-Abc123', type: 'workspace', browserLink: 'https://coda.io/docs?workspaceId=ws-Abc123', name: 'Example Co' },
    workspaceId: 'ws-Abc123',
    folderId: `fl-${d % 2}`,
  });

  const page = (d, k, at) => ({
    ...pageRef(d, k),
    subtitle: k % 2 ? `About page ${k}` : '',
    icon: k === 0 ? { name: 'house', type: 'image/png', browserLink: 'https://cdn.coda.io/icons/house.png' } : null,
    image: null,
    contentType: k % 5 === 4 ? 'embed' : 'canvas',
    isHidden: k % 6 === 5,
    isEffectivelyHidden: k % 6 === 5,
    ...(k > 1 ? { parent: pageRef(d, 0) } : {}),
    children: k === 0 ? [pageRef(d, 2)] : [],
    authors: [person(k % 3)],
    createdAt: iso(at),
    createdBy: person(k % 3),
    updatedAt: iso(at + HOUR),
    updatedBy: person((k + 1) % 3),
  });

  const COLS = [
    { name: 'Task', format: { type: 'text', isArray: false } },
    { name: 'Owner', format: { type: 'person', isArray: false } },
    { name: 'Status', format: { type: 'select', isArray: false } },
    { name: 'Estimate', format: { type: 'number', isArray: false, precision: 1 } },
    { name: 'Due', format: { type: 'date', isArray: false, format: 'YYYY-MM-DD' } },
    { name: 'Tags', format: { type: 'select', isArray: true } },
  ];
  const colId = (g, c) => `c-t${g}k${c}`;

  // Doc d has tables 3d, 3d+1, 3d+2 and one view of the first; table g has
  // 20 + 20g rows.
  data = { docs: Array.from({ length: DOCS }, (_, d) => doc(d)), pages: {}, tables: {}, columns: {}, rows: {}, formulas: {}, controls: {}, acl: {} };
  let rowCounter = 0;
  for (let d = 0; d < DOCS; d += 1) {
    const id = docId(d);
    data.pages[id] = Array.from({ length: 4 + d }, (_, k) => page(d, k, T0 + d * DAY + k * HOUR));
    data.tables[id] = [];
    for (let j = 0; j < 3; j += 1) {
      const g = 3 * d + j;
      const tid = `grid-t${g}`;
      data.tables[id].push({ id: tid, type: 'table', tableType: 'table', href: `${BASE}/docs/${id}/tables/${tid}`, browserLink: `https://coda.io/d/_d${id}#_tu${tid}`, name: `Table ${g}`, parent: pageRef(d, j % (4 + d)) });
      data.columns[`${id}/${tid}`] = COLS.map((c, k) => ({ id: colId(g, k), type: 'column', href: `${BASE}/docs/${id}/tables/${tid}/columns/${colId(g, k)}`, name: c.name, ...(k === 0 ? { display: true } : {}), calculated: k === 3, ...(k === 3 ? { formula: 'thisRow.Hours / 8' } : {}), ...(k === 2 ? { defaultValue: 'Open' } : {}), format: c.format }));
      const count = 20 + 20 * g;
      data.rows[`${id}/${tid}`] = Array.from({ length: count }, (_, r) => {
        const i = rowCounter;
        rowCounter += 1;
        return {
          id: `i-t${g}r${r}`, type: 'row', href: `${BASE}/docs/${id}/tables/${tid}/rows/i-t${g}r${r}`, name: `Item ${g}-${r}`, index: r,
          browserLink: `https://coda.io/d/_d${id}#_tu${tid}/_rui-t${g}r${r}`,
          createdAt: iso(T0 + r * HOUR), updatedAt: iso(END - i * 2 * HOUR), _seq: i,
          cells: [`Item ${g}-${r}`, `writer${r % 3}@example.com`, ['Open', 'Doing', 'Done'][r % 3], r % 7 === 0 ? null : (r % 10) / 2, `2027-01-${String((r % 28) + 1).padStart(2, '0')}`, r % 4 === 0 ? ['urgent', 'q1'] : []],
          g,
        };
      });
    }
    const vid = `table-v${d}`;
    data.tables[id].push({ id: vid, type: 'table', tableType: 'view', href: `${BASE}/docs/${id}/tables/${vid}`, browserLink: `https://coda.io/d/_d${id}#_tu${vid}`, name: `View of table ${3 * d}`, parent: pageRef(d, 1) });
    data.columns[`${id}/${vid}`] = data.columns[`${id}/grid-t${3 * d}`].slice(0, 4).map((c) => ({ ...c, href: c.href.replace(`grid-t${3 * d}`, vid) }));
    data.rows[`${id}/${vid}`] = data.rows[`${id}/grid-t${3 * d}`];
    data.formulas[id] = [0, 1].map((k) => ({ id: `f-d${d}k${k}`, type: 'formula', href: `${BASE}/docs/${id}/formulas/f-d${d}k${k}`, name: `Total${k}`, parent: pageRef(d, 0) }));
    data.controls[id] = ['button', 'slider', 'select'].map((t, k) => ({ id: `ctrl-d${d}k${k}`, type: 'control', href: `${BASE}/docs/${id}/controls/ctrl-d${d}k${k}`, name: `${t}${k}`, controlType: t, parent: pageRef(d, 1) }));
    data.acl[id] = [
      { id: `perm-d${d}a`, principal: { type: 'email', email: 'teammate1@example.com' }, access: 'write' },
      { id: `perm-d${d}b`, principal: { type: 'domain', domain: 'example.com' }, access: 'readonly' },
      { id: `perm-d${d}c`, principal: { type: 'anyone' }, access: d === 1 ? 'readonly' : 'none' },
    ];
  }

  const list = (req, rows, href, max = 100, map = (x) => x) => {
    const limit = req.query.has('limit') ? Number(req.query.get('limit')) : 25;
    if (!Number.isInteger(limit) || limit < 1) return fail(400, 'Bad Request', 'limit must be a positive integer');
    const size = Math.min(limit, max);
    const offset = req.query.get('pageToken') ? offsetOf(req.query.get('pageToken')) : 0;
    const items = rows.slice(offset, offset + size).map(map);
    const more = offset + size < rows.length;
    return { json: { items, href, ...(more ? { nextPageToken: tokenOf(offset + size), nextPageLink: `${href}?pageToken=${tokenOf(offset + size)}` } : {}) } };
  };

  const handler = (req) => {
    if (req.headers.authorization !== `Bearer ${TOKEN}`) return fail(401, 'Unauthorized', 'Unauthorized');
    calls += 1;
    if (calls === 4) return { status: 429, headers: { 'retry-after': '1' }, json: { statusCode: 429, statusMessage: 'Too Many Requests', message: 'Too Many Requests' } };
    if (req.method !== 'GET') return fail(405, 'Method Not Allowed', 'Method Not Allowed');
    if (!req.path.startsWith('/apis/v1/')) return fail(404, 'Not Found', 'Not Found');
    const p = req.path.slice('/apis/v1'.length);
    const href = `${BASE}${p}`;
    if (p === '/whoami') return { json: { name: 'Sam Reader', loginId: 'reader@example.com', type: 'user', scoped: false, tokenName: 'Rosetta Inlet', href: `${BASE}/whoami`, pictureLink: 'https://cdn.coda.io/avatars/default.png', workspace: { id: 'ws-Abc123', type: 'workspace', browserLink: 'https://coda.io/docs?workspaceId=ws-Abc123', name: 'Example Co' } } };
    if (p === '/docs') return list(req, data.docs, href);
    let m = /^\/docs\/([^/]+)\/(pages|tables|formulas|controls|acl\/permissions)$/.exec(p);
    if (m) {
      if (!data.pages[m[1]]) return fail(404, 'Not Found', 'Doc not found');
      const key = { pages: 'pages', tables: 'tables', formulas: 'formulas', controls: 'controls', 'acl/permissions': 'acl' }[m[2]];
      return list(req, data[key][m[1]], href);
    }
    m = /^\/docs\/([^/]+)\/tables\/([^/]+)\/(columns|rows)$/.exec(p);
    if (m) {
      const key = `${m[1]}/${m[2]}`;
      if (!data.columns[key]) return fail(404, 'Not Found', 'Table not found');
      if (m[3] === 'columns') return list(req, data.columns[key], href);
      const cols = data.columns[key];
      const byName = req.query.get('useColumnNames') === 'true';
      const format = req.query.get('valueFormat') || 'simple';
      let rows = data.rows[key].slice();
      if (req.query.get('sortBy') === 'updatedAt') rows.sort((a, b) => Date.parse(a.updatedAt) - Date.parse(b.updatedAt) || a._seq - b._seq);
      else rows.sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt) || a._seq - b._seq);
      return list(req, rows, href, 200, ({ cells, g, _seq, ...row }) => ({
        ...row,
        values: Object.fromEntries(cols.map((c, k) => [byName ? c.name : colId(g, k), Array.isArray(cells[k]) && format === 'simple' ? cells[k].join(',') : cells[k]])),
      }));
    }
    return fail(404, 'Not Found', 'Not Found');
  };

  return {
    token: TOKEN,
    origin: ORIGIN,
    handler,
    data: () => data,
    docId,
    // A new page in doc 0; a new row in table 0; a row of table 3 changed.
    advance: () => {
      const now = Date.now();
      const d0 = docId(0);
      data.pages[d0].push(page(0, 4, now - HOUR));
      const t0 = data.rows[`${d0}/grid-t0`];
      t0.push({ ...t0[0], id: 'i-t0r20', href: t0[0].href.replace('r0', 'r20'), name: 'Item 0-20', index: 20, createdAt: iso(now - 30 * MINUTE), updatedAt: iso(now - 30 * MINUTE), _seq: 99999, cells: ['Item 0-20', 'writer1@example.com', 'Open', 2, '2027-02-01', []] });
      const t3 = data.rows[`${docId(1)}/grid-t3`];
      t3[5] = { ...t3[5], updatedAt: iso(now - 10 * MINUTE), cells: [...t3[5].cells.slice(0, 2), 'Done', ...t3[5].cells.slice(3)] };
    },
  };
};

module.exports = { createCodaApi, ORIGIN, TOKEN };
