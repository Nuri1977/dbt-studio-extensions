'use strict';
// The Google Sheets source of Rosetta Inlet: reads the tabs of a Google
// spreadsheet through the Sheets API (https://sheets.googleapis.com/v4), one
// stream per tab, with the header row as column names and column types
// worked out from the first rows (numbers, true/false, dates, times, text).
//
// A sheet keeps no record of what changed, so every tab is read whole each
// sync. Incremental is offered with a column you pick as the cursor (an
// "updated at" or an ever-growing id): only rows at or past the saved value
// are sent on, so the destination gets new and changed rows only.
//
// Sign-in is a Google Cloud service account key (share the spreadsheet with
// its email) or an OAuth refresh token.

const API = 'https://sheets.googleapis.com';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const SCOPE = 'https://www.googleapis.com/auth/spreadsheets.readonly';
const ROW = '_row_number';

// The spreadsheet ID, from an ID or a link such as
// https://docs.google.com/spreadsheets/d/<id>/edit#gid=0
const spreadsheetIdOf = (text) => {
  const value = String(text || '').trim();
  const m = value.match(/\/spreadsheets\/d\/([A-Za-z0-9_-]+)/);
  if (m) return m[1];
  return /^[A-Za-z0-9_-]{20,}$/.test(value) ? value : null;
};

// A tab's title as a stream name: lowercase letters, digits and _.
const streamNameOf = (title) =>
  String(title)
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, '_')
    .replace(/^_+|_+$/g, '') || 'sheet';

// A tab's title in A1 notation: 'It''s here'!
const quoteTitle = (title) => `'${String(title).replace(/'/g, "''")}'`;

// A cell as text, as the type helpers read it: numbers and booleans as
// their text, dates as the sheet formats them.
const cellText = (value) => (value === undefined || value === null ? '' : typeof value === 'string' ? value : String(value));

const spec = () => ({
  documentationUrl: 'https://github.com/Nuri1977/rosetta-studio-extensions/tree/main/inlet/source-google-sheets',
  supportsIncremental: true,
  connectionSpecification: {
    type: 'object',
    title: 'Google Sheets',
    required: ['credentials', 'spreadsheet'],
    properties: {
      credentials: {
        title: 'Sign in with',
        type: 'object',
        order: 0,
        oneOf: [
          {
            title: 'Service account key',
            required: ['auth_type', 'service_account_key'],
            properties: {
              auth_type: { type: 'string', const: 'service_account', order: 0 },
              service_account_key: { type: 'string', title: 'Service account key (JSON)', description: `The whole JSON key file of a Google Cloud service account with the Sheets API on. Share the spreadsheet with the service account's email (Viewer is enough).`, secret: true, multiline: true, order: 1 },
            },
          },
          {
            title: 'OAuth refresh token',
            required: ['auth_type', 'client_id', 'client_secret', 'refresh_token'],
            properties: {
              auth_type: { type: 'string', const: 'oauth', order: 0 },
              client_id: { type: 'string', title: 'OAuth client ID', order: 1 },
              client_secret: { type: 'string', title: 'OAuth client secret', secret: true, order: 2 },
              refresh_token: { type: 'string', title: 'Refresh token', description: `With the ${SCOPE} scope.`, secret: true, order: 3 },
            },
          },
        ],
      },
      spreadsheet: { type: 'string', title: 'Spreadsheet link or ID', description: 'The link from the browser (https://docs.google.com/spreadsheets/d/…/edit) or just the ID in it.', examples: ['https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789/edit'], order: 1 },
      sheets: { type: 'array', items: { type: 'string' }, title: 'Tabs', description: 'Tab names to read. Empty for every visible tab.', default: [], order: 2 },
      primary_keys: { type: 'array', items: { type: 'string' }, title: 'Key columns', description: 'Columns that identify a row, as "Tab: column" (for example "Orders: order_id"; several columns with commas). Lets incremental syncs keep the latest row per key.', default: [], order: 3 },
      header_row: { type: 'integer', title: 'Header row', description: 'The row that holds the column names. Data starts on the row after it.', default: 1, minimum: 1, order: 4 },
      include_hidden: { type: 'boolean', title: 'Include hidden tabs', default: false, order: 5 },
      sample_rows: { type: 'integer', title: 'Rows to sample for types', description: 'Column types are worked out from this many rows under the header.', default: 1000, minimum: 10, maximum: 100000, order: 6 },
      batch_rows: { type: 'integer', title: 'Rows per request', default: 5000, minimum: 100, maximum: 100000, order: 7 },
    },
  },
});

const GOOGLE_ERROR = (status, body) => (body && body.error && (body.error.message || body.error.status)) || (body && body.error_description) || '';

// "Orders: order_id, line" → { orders: ['order_id', 'line'] } (by tab title, any case).
// The form's list field splits at commas, so an item with no "Tab:" adds a
// column to the tab before it.
const keysOf = (list) => {
  const out = new Map();
  let last = null;
  for (const item of list || []) {
    const m = String(item).match(/^\s*(.+?)\s*:\s*(.+)$/);
    if (m) {
      last = m[1].toLowerCase();
      out.set(last, m[2].split(',').map((s) => s.trim()).filter(Boolean));
    } else if (last && String(item).trim()) out.get(last).push(...String(item).split(',').map((s) => s.trim()).filter(Boolean));
  }
  return out;
};

const createSheetsSource = (inlet) => {
  const { Source, Stream, compareCursor } = inlet.kit;
  const http = inlet.kit.http;
  const files = inlet.kit.files;
  const sessions = new WeakMap();

  const session = (config) => {
    if (sessions.has(config)) return sessions.get(config);
    const c = config.credentials || {};
    const id = spreadsheetIdOf(config.spreadsheet);
    if (!id) throw http.configError('The spreadsheet link or ID is not one Google Sheets gives. Copy the link from the browser while the spreadsheet is open.');
    const getToken = c.auth_type === 'oauth'
      ? http.refreshTokenAuth({ tokenUrl: TOKEN_URL, clientId: c.client_id, clientSecret: c.client_secret, refreshToken: c.refresh_token })
      : http.serviceAccountAuth({ key: c.service_account_key, scopes: [SCOPE] });
    const get = async (path, query, signal) => {
      for (let attempt = 0; ; attempt += 1) {
        const token = await getToken(); // eslint-disable-line no-await-in-loop
        try {
          return (await http.request({ url: `${API}${path}`, query, signal, headers: { authorization: `Bearer ${token}` }, errorText: GOOGLE_ERROR })).body; // eslint-disable-line no-await-in-loop
        } catch (error) {
          if (error.status === 401 && attempt === 0) {
            getToken.reset();
            continue; // eslint-disable-line no-continue
          }
          if (error.status === 403 || error.status === 404) {
            error.message = error.status === 404
              ? 'Google Sheets found no spreadsheet with that ID. Check the link.'
              : `Google Sheets refused to open the spreadsheet${getToken.clientEmail ? `: share it with ${getToken.clientEmail}` : ''} (${GOOGLE_ERROR(error.status, error.body) || 'no access'}).`;
          }
          throw error;
        }
      }
    };
    const s = { id, get, meta: null, columns: new Map(), clientEmail: getToken.clientEmail };
    sessions.set(config, s);
    return s;
  };

  const metadata = async (s) => {
    if (!s.meta) s.meta = await s.get(`/v4/spreadsheets/${s.id}`, { fields: 'spreadsheetId,properties(title,locale,timeZone),sheets(properties(sheetId,title,index,sheetType,hidden,gridProperties(rowCount,columnCount)))' });
    return s.meta;
  };

  // The tabs to read: [{ title, name, rowCount }], and the names asked for that are not there.
  const pickSheets = async (s, config) => {
    const meta = await metadata(s);
    const grids = (meta.sheets || []).map((x) => x.properties).filter((p) => (p.sheetType || 'GRID') === 'GRID');
    const wanted = (config.sheets || []).map((t) => String(t).trim()).filter(Boolean);
    let picked;
    const missing = [];
    if (wanted.length) {
      picked = [];
      for (const w of wanted) {
        const p = grids.find((g) => g.title === w) || grids.find((g) => g.title.toLowerCase() === w.toLowerCase());
        if (p) picked.push(p);
        else missing.push(w);
      }
    } else picked = grids.filter((g) => config.include_hidden || !g.hidden);
    const used = new Set();
    const out = picked.map((p) => {
      let name = streamNameOf(p.title);
      for (let n = 2; used.has(name); n += 1) name = `${streamNameOf(p.title)}_${n}`;
      used.add(name);
      return { title: p.title, name, rowCount: (p.gridProperties && p.gridProperties.rowCount) || 1000 };
    });
    return { sheets: out, missing, title: meta.properties && meta.properties.title };
  };

  // The header and the column kinds of each tab, from one batch request.
  const sampleAll = async (s, config, sheets) => {
    const todo = sheets.filter((t) => !s.columns.has(t.title));
    if (!todo.length) return;
    const header = Number(config.header_row || 1);
    const sample = Number(config.sample_rows || 1000);
    const body = await s.get(`/v4/spreadsheets/${s.id}/values:batchGet`, {
      ranges: todo.map((t) => `${quoteTitle(t.title)}!${header}:${header + sample}`),
      majorDimension: 'ROWS',
      valueRenderOption: 'UNFORMATTED_VALUE',
      dateTimeRenderOption: 'FORMATTED_STRING',
    });
    (body.valueRanges || []).forEach((range, i) => {
      const rows = range.values || [];
      const headerCells = rows[0] || [];
      const width = Math.max(headerCells.length, ...rows.map((r) => r.length));
      const names = files.headerNames(Array.from({ length: width }, (_, k) => headerCells[k])).map((n) => (n === ROW ? `${ROW}_1` : n));
      const kinds = names.map(() => null);
      for (const row of rows.slice(1)) {
        names.forEach((_, k) => {
          const text = cellText(row[k]);
          if (text !== '') kinds[k] = files.widen(kinds[k], files.textKind(text));
        });
      }
      s.columns.set(todo[i].title, names.map((name, k) => ({ name, kind: kinds[k] || 'string' })));
    });
  };

  class SheetStream extends Stream {
    constructor(sheet, columns, config, key) {
      const properties = { [ROW]: { type: 'integer' } };
      for (const c of columns) properties[c.name] = files.kindSchema(c.kind);
      super({
        name: sheet.name,
        primaryKey: key && key.length ? key.map((k) => [k]) : null,
        cursorField: [],
        sourceDefinedCursor: false,
        recordsSortedByCursor: false,
        jsonSchema: { type: 'object', properties },
      });
      this.sheet = sheet;
      this.config = config;
      this.columns = columns;
      this.kinds = new Map(columns.map((c) => [c.name, c.kind]));
    }

    useSchema(jsonSchema) {
      if (jsonSchema && jsonSchema.properties) this.kinds = new Map(Object.entries(jsonSchema.properties).filter(([k]) => k !== ROW).map(([k, v]) => [k, files.schemaKind(v)]));
    }

    async *readRecords({ syncMode, cursorField, streamState, logger, signal }) {
      const s = session(this.config);
      const header = Number(this.config.header_row || 1);
      const batch = Number(this.config.batch_rows || 5000);
      const cursor = syncMode === 'incremental' && cursorField && cursorField.length ? cursorField[0] : null;
      const from = cursor && streamState ? streamState[cursor] : undefined;
      // Rows can be added after discover; read the current size of the tab.
      s.meta = null;
      const now = (await pickSheets(s, { ...this.config, sheets: [this.sheet.title] })).sheets[0];
      if (!now) throw new Error(`The tab "${this.sheet.title}" is not in the spreadsheet any more.`);
      const last = now.rowCount;
      const bad = new Map();
      for (let start = header + 1; start <= last; start += batch) {
        const end = Math.min(start + batch - 1, last);
        const body = await s.get(`/v4/spreadsheets/${s.id}/values/${encodeURIComponent(`${quoteTitle(this.sheet.title)}!${start}:${end}`)}`, { majorDimension: 'ROWS', valueRenderOption: 'UNFORMATTED_VALUE', dateTimeRenderOption: 'FORMATTED_STRING' }, signal); // eslint-disable-line no-await-in-loop
        const rows = body.values || [];
        for (let k = 0; k < rows.length; k += 1) {
          const cells = rows[k];
          if (!cells.some((v) => cellText(v) !== '')) continue; // an empty row
          const record = { [ROW]: start + k };
          this.columns.forEach((c, i) => {
            const kind = this.kinds.get(c.name);
            if (!kind) return;
            const cast = files.castText(cellText(cells[i]), kind);
            if (cast.bad) bad.set(c.name, (bad.get(c.name) || 0) + 1);
            record[c.name] = cast.value;
          });
          if (cursor && from !== undefined && from !== null && compareCursor(record[cursor], from) < 0) continue;
          yield record;
        }
      }
      for (const [name, n] of bad) logger.warn(`${this.sheet.title}: ${n} value${n === 1 ? '' : 's'} in column ${name} did not fit its type and were left empty`);
    }
  }

  class SheetsSource extends Source {
    constructor() {
      super({
        type: 'source-google-sheets',
        displayName: 'Google Sheets',
        description: 'Reads the tabs of a Google spreadsheet, one table per tab, with column types worked out from the data.',
        icon: inlet.kit.badgeIcon('GS', '#0f9d58'),
        documentationUrl: spec().documentationUrl,
      });
    }

    spec() {
      return spec();
    }

    async checkConnection(config) {
      const s = session(config);
      const { sheets, missing, title } = await pickSheets(s, config);
      if (!sheets.length) return [false, `"${title}" has no tabs to read${missing.length ? `; not found: ${missing.join(', ')}` : ''}.`];
      return [true, `Opened "${title}"${s.clientEmail ? ` as ${s.clientEmail}` : ''}: ${sheets.length} tab${sheets.length === 1 ? '' : 's'} to read (${sheets.map((t) => t.title).join(', ')})${missing.length ? `; not found: ${missing.join(', ')}` : ''}.`];
    }

    async streams(config) {
      const s = session(config);
      const { sheets } = await pickSheets(s, config);
      await sampleAll(s, config, sheets);
      const keys = keysOf(config.primary_keys);
      return sheets.map((t) => {
        const columns = s.columns.get(t.title) || [];
        const key = (keys.get(t.title.toLowerCase()) || []).filter((k) => columns.some((c) => c.name === k));
        return new SheetStream(t, columns, config, key);
      });
    }
  }

  return new SheetsSource();
};

module.exports = { createSheetsSource, spreadsheetIdOf, streamNameOf, quoteTitle, keysOf, spec, SCOPE };
