'use strict';
// Recorded Google Sheets API for the tests: a spreadsheet's metadata and its
// cell values in the shape the Sheets API v4 reference documents, served the
// way spreadsheets.get, values.get and values.batchGet answer with
// valueRenderOption=UNFORMATTED_VALUE and dateTimeRenderOption=FORMATTED_STRING
// (numbers and booleans as JSON values, dates as the sheet formats them,
// trailing empty cells and rows left out), plus Google's token endpoint for a
// service account's signed JWT (checked against the key's public half) or a
// refresh token. Not captured from a real spreadsheet.

const crypto = require('node:crypto');

const SPREADSHEET_ID = '1RoSeTtaInLeTsAmPlEsHeEt0123456789abcdefgh';
const CLIENT = { id: 'recorded.apps.googleusercontent.com', secret: 'GOCSPX-recorded', refresh: '1//recorded-sheets' };
const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const SERVICE_ACCOUNT = {
  type: 'service_account',
  project_id: 'rosetta-recorded',
  private_key_id: 'recorded',
  private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }),
  client_email: 'inlet-reader@rosetta-recorded.iam.gserviceaccount.com',
  client_id: '100000000000000000002',
  token_uri: 'https://oauth2.googleapis.com/token',
};

const verifyJwt = (assertion) => {
  const [h, c, sig] = String(assertion || '').split('.');
  if (!sig) return null;
  if (!crypto.createVerify('RSA-SHA256').update(`${h}.${c}`).verify(publicKey, Buffer.from(sig, 'base64url'))) return null;
  return JSON.parse(Buffer.from(c, 'base64url').toString());
};
const googleError = (code, status, message) => ({ status: code, json: { error: { code, message, status } } });

const pad = (n) => String(n).padStart(2, '0');
const day = (i) => {
  const d = new Date(Date.UTC(2025, 0, 1) + i * 86400000);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
};
const COUNTRIES = ['North Macedonia', 'Albania', 'Serbia', 'Germany', 'Austria'];

const orderRow = (i, updatedDay = Math.floor(i / 2), hour = i % 24) => {
  const qty = 1 + (i % 4);
  const price = [9.5, 12, 19.99, 45][i % 4];
  const row = [i, day(Math.floor(i / 2)), `Customer ${1 + (i % 80)}`, COUNTRIES[i % 5], qty, price, Math.round(qty * price * 100) / 100, i % 6 !== 0, `${day(updatedDay)} ${pad(hour)}:00:00`];
  if (i % 9 === 0) row.push(`gift wrap ${i}`); // the notes column, often empty
  return row;
};

const build = () => {
  const orders = [['order_id', 'order_date', 'customer', 'country', 'quantity', 'unit_price', 'total', 'paid', 'updated_at', 'notes']];
  for (let i = 1; i <= 500; i += 1) orders.push(orderRow(i));
  orders.splice(101, 0, []); // an empty row in the middle
  const customers = [['Customer', 'E-mail', 'Country', 'Signed up', 'Lifetime value', 'VIP']];
  for (let i = 1; i <= 80; i += 1) customers.push([`Customer ${i}`, `customer${i}@example.com`, COUNTRIES[i % 5], day(i), Math.round(i * 37.25 * 100) / 100, i % 10 === 0]);
  // A header with a repeated name and an empty cell, and a column of mixed values.
  const products = [['sku', 'name', 'price', 'price', '', 'stock']];
  for (let i = 1; i <= 15; i += 1) products.push([`SKU-${100 + i}`, `Product ${i}`, 10 + i, 9 + i, i % 2 ? 'promo' : '', i === 7 ? 'out of stock' : 20 * i]);
  const hidden = [['secret'], ['not read by default']];
  return {
    sheets: [
      { title: 'Orders', sheetId: 0, rows: orders },
      { title: 'Customers', sheetId: 101, rows: customers },
      { title: 'Products (2025)', sheetId: 202, rows: products },
      { title: 'Scratch', sheetId: 303, rows: hidden, hidden: true },
      { title: 'Sales chart', sheetId: 404, chart: true },
    ],
  };
};

// 'Orders'!2:1001 → { title, from, to }
const parseRange = (range) => {
  const m = String(range).match(/^'((?:[^']|'')+)'!(\d+):(\d+)$/) || String(range).match(/^([^!']+)!(\d+):(\d+)$/);
  if (!m) return null;
  return { title: m[1].replace(/''/g, "'"), from: Number(m[2]), to: Number(m[3]) };
};

const createSheetsApi = () => {
  let book = build();
  const tokens = new Set();
  let issued = 0;

  const token = (req) => {
    const b = req.body || {};
    if (b.grant_type === 'urn:ietf:params:oauth:grant-type:jwt-bearer') {
      const claims = verifyJwt(b.assertion);
      if (!claims) return { status: 400, json: { error: 'invalid_grant', error_description: 'Invalid JWT Signature.' } };
      if (claims.iss !== SERVICE_ACCOUNT.client_email || !String(claims.scope).includes('spreadsheets.readonly')) return { status: 400, json: { error: 'invalid_scope', error_description: 'Invalid OAuth scope or ID token audience provided.' } };
    } else if (b.grant_type === 'refresh_token') {
      if (b.client_id !== CLIENT.id || b.client_secret !== CLIENT.secret) return { status: 401, json: { error: 'invalid_client', error_description: 'Unauthorized' } };
      if (b.refresh_token !== CLIENT.refresh) return { status: 400, json: { error: 'invalid_grant', error_description: 'Token has been expired or revoked.' } };
    } else return { status: 400, json: { error: 'unsupported_grant_type' } };
    issued += 1;
    const t = `ya29.sheetsrecorded${issued}`;
    tokens.add(t);
    return { json: { access_token: t, expires_in: 3599, token_type: 'Bearer' } };
  };

  // A range's rows as values.get answers: trailing empty cells and rows left out.
  const valuesOf = (range) => {
    const r = parseRange(range);
    if (!r) return null;
    const sheet = book.sheets.find((s) => s.title === r.title && !s.chart);
    if (!sheet) return { error: googleError(400, 'INVALID_ARGUMENT', `Unable to parse range: ${range}`) };
    const rows = [];
    for (let n = r.from; n <= r.to; n += 1) {
      const cells = (sheet.rows[n - 1] || []).slice();
      while (cells.length && (cells[cells.length - 1] === '' || cells[cells.length - 1] === null || cells[cells.length - 1] === undefined)) cells.pop();
      rows.push(cells);
    }
    while (rows.length && !rows[rows.length - 1].length) rows.pop();
    return { range: `'${sheet.title.replace(/'/g, "''")}'!A${r.from}:Z${r.to}`, majorDimension: 'ROWS', ...(rows.length ? { values: rows } : {}) };
  };

  const handler = (req) => {
    if (req.method === 'POST' && req.path === '/token') return token(req);
    if (!tokens.has(String(req.headers.authorization || '').replace(/^Bearer /, ''))) return googleError(401, 'UNAUTHENTICATED', 'Request had invalid authentication credentials. Expected OAuth 2 access token, login cookie or other valid authentication credential.');
    const m = req.path.match(/^\/v4\/spreadsheets\/([^/]+)(\/values\/(.+)|\/values:batchGet)?$/);
    if (!m) return googleError(404, 'NOT_FOUND', 'Not found');
    if (m[1] !== SPREADSHEET_ID) return googleError(404, 'NOT_FOUND', 'Requested entity was not found.');
    if (req.query.get('valueRenderOption') && req.query.get('valueRenderOption') !== 'UNFORMATTED_VALUE') return googleError(400, 'INVALID_ARGUMENT', 'only UNFORMATTED_VALUE is recorded');
    if (!m[2]) {
      return {
        json: {
          spreadsheetId: SPREADSHEET_ID,
          properties: { title: 'Rosetta sales', locale: 'en_US', timeZone: 'Europe/Skopje' },
          sheets: book.sheets.map((s, index) => ({
            properties: s.chart
              ? { sheetId: s.sheetId, title: s.title, index, sheetType: 'OBJECT' }
              : { sheetId: s.sheetId, title: s.title, index, sheetType: 'GRID', ...(s.hidden ? { hidden: true } : {}), gridProperties: { rowCount: Math.max(1000, s.rows.length + 20), columnCount: 26, ...(index === 0 ? { frozenRowCount: 1 } : {}) } },
          })),
        },
      };
    }
    if (m[2] === '/values:batchGet') {
      const valueRanges = [];
      for (const range of req.query.getAll('ranges')) {
        const v = valuesOf(range);
        if (!v) return googleError(400, 'INVALID_ARGUMENT', `Unable to parse range: ${range}`);
        if (v.error) return v.error;
        valueRanges.push(v);
      }
      return { json: { spreadsheetId: SPREADSHEET_ID, valueRanges } };
    }
    const v = valuesOf(decodeURIComponent(m[3]));
    if (!v) return googleError(400, 'INVALID_ARGUMENT', `Unable to parse range: ${m[3]}`);
    return v.error || { json: v };
  };

  return {
    spreadsheetId: SPREADSHEET_ID,
    serviceAccount: SERVICE_ACCOUNT,
    client: CLIENT,
    handler,
    // Someone works in the sheet: 25 new orders at the bottom, 3 orders
    // edited (their updated_at moves on), a new customer, a price changed;
    // and the access token runs out.
    advance: () => {
      const orders = book.sheets[0].rows;
      for (let i = 501; i <= 525; i += 1) orders.push(orderRow(i, 400, i % 24));
      for (const i of [10, 20, 30]) {
        const r = orders.find((row) => row[0] === i);
        r[8] = `${day(400)} 23:30:00`;
        r[7] = true;
      }
      book.sheets[1].rows.push(['Customer 81', 'customer81@example.com', 'Albania', day(400), 0, false]);
      book.sheets[2].rows[3][2] = 99;
      tokens.clear();
    },
    reset: () => {
      book = build();
    },
  };
};

module.exports = { createSheetsApi, SPREADSHEET_ID, SERVICE_ACCOUNT, CLIENT };
