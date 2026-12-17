// Main-process half of the HEAVY.AI extension: how Studio reaches HeavyDB,
// the SQL engine of HEAVY.AI (formerly OmniSci and MapD), on GPU or CPU.
//
// Queries go over HeavyDB's Thrift API, sent as Thrift JSON over HTTP to the
// server's HTTP port (6278), the same way HEAVY.AI's own JavaScript
// connector talks to it. The HeavyDB client that Thrift generates from the
// server's IDL, and the parts of the Thrift library it needs, are bundled
// into vendor/heavyai-thrift.js (plain JavaScript, `.build/` rebuilds it);
// the HTTP requests themselves use Node's own http and https modules, so a
// request can be dropped and timed out. Nothing native, nothing to install.
//
// A saved connection looks like:
//   { type: 'heavyai', name, host, port, database, username, password,
//     https, trustServerCertificate, httpPath, queryTimeout }
//
// Every request signs in (connect), runs, and signs out (disconnect): a
// HeavyDB session belongs to one database, and an idle one expires on the
// server anyway. Stop asks the server to interrupt the running query
// (interrupt, from a second session of the same user).
//
// There is no dbt adapter for HEAVY.AI, so the extension offers no dbt
// profile: connections, the SQL editor, notebooks and the Data tree.

const http = require('node:http');
const https = require('node:https');

const heavy = require('./vendor/heavyai-thrift.js');

const DEFAULT_PORT = 6278;
const DEFAULT_USER = 'admin';
const DEFAULT_PATH = '/';
// Results shown in the grid, at most: the server sends no more (first_n).
const MAX_ROWS = 10000;
// Sign-in, metadata and interrupt calls; a query has no time limit of its own.
const CALL_TIMEOUT_MS = 30000;
const CONTENT_TYPE = 'application/vnd.apache.thrift.json';

// The same facts are given to `api.connections.register` in renderer.js.
const descriptor = {
  type: 'heavyai',
  displayName: 'HEAVY.AI',
  aliases: ['heavydb', 'omnisci', 'omniscidb', 'mapd'],
  // No dbt adapter exists for HEAVY.AI.
  capabilities: { dbt: false },
  // HeavyDB SQL (Apache Calcite): "double" quotes; names keep their case and
  // match without regard to it.
  sql: { rules: { quote: 'double', folding: 'none', limit: 'limit' } },
};

const trimmed = (value) => (value == null ? '' : String(value).trim());
const hostOf = (conn) => trimmed(conn.host);
const portOf = (conn) => Number(conn.port) || DEFAULT_PORT;
const databaseOf = (conn) => trimmed(conn.database);
const userOf = (conn) => trimmed(conn.username) || DEFAULT_USER;
const passwordOf = (conn) => (conn.password == null ? '' : String(conn.password));
const usesHttps = (conn) => conn.https === true;
const pathOf = (conn) => {
  const value = trimmed(conn.httpPath);
  if (!value) return DEFAULT_PATH;
  return value.startsWith('/') ? value : `/${value}`;
};
const timeoutOf = (conn) => {
  const seconds = Number(conn.queryTimeout);
  return Number.isInteger(seconds) && seconds > 0 ? seconds : 0;
};

// ------------------------------------------------------------ the client

// Kept by tests to stand in for the network.
const hooks = {
  request: (options, onResponse) => (options.https ? https : http).request({ ...options.target, ...options.node }, onResponse),
};

const cancelledError = () => Object.assign(new Error('Query cancelled'), { cancelled: true });

// One HTTP exchange. Resolves with { status, body }.
const exchange = (conn, payload, { signal, timeoutMs } = {}) =>
  new Promise((resolve, reject) => {
    if (signal && signal.aborted) {
      reject(cancelledError());
      return;
    }
    const secure = usesHttps(conn);
    const request = hooks.request(
      {
        https: secure,
        target: { protocol: secure ? 'https:' : 'http:', hostname: hostOf(conn), port: portOf(conn), path: pathOf(conn) },
        node: {
          method: 'POST',
          headers: {
            'Content-Type': CONTENT_TYPE,
            Accept: CONTENT_TYPE,
            'Content-Length': payload.length,
            'User-Agent': 'rosetta-dbt-studio-heavyai/0.1.0',
          },
          ...(secure ? { rejectUnauthorized: !conn.trustServerCertificate } : {}),
        },
      },
      (response) => {
        const chunks = [];
        response.on('data', (chunk) => chunks.push(chunk));
        response.on('end', () => resolve({ status: response.statusCode, body: Buffer.concat(chunks) }));
        response.on('error', reject);
      },
    );
    const onAbort = () => request.destroy(cancelledError());
    if (signal) signal.addEventListener('abort', onAbort, { once: true });
    if (timeoutMs) {
      request.setTimeout(timeoutMs, () =>
        request.destroy(Object.assign(new Error('The server did not answer in time'), { timedOut: true })),
      );
    }
    request.on('error', (error) => {
      if (signal) signal.removeEventListener('abort', onAbort);
      reject(error);
    });
    request.on('close', () => {
      if (signal) signal.removeEventListener('abort', onAbort);
    });
    request.end(payload);
  });

// The answer of a port that does not speak Thrift JSON over HTTP.
const notThrift = (conn, status, body) => {
  const text = body.toString('utf8').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 200);
  const hint = `Is ${portOf(conn)} HeavyDB's HTTP port (6278 by default), not the binary port (6274) or Immerse (6273)?`;
  return new Error(`The server answered ${status ? `HTTP ${status}` : 'with something else than Thrift'}${text ? `: ${text}` : ''}. ${hint}`);
};

// One Thrift call: `method` of the HeavyDB service with `args`. The
// generated client writes the request into a buffer, Node sends it, and the
// client reads the answer (or the server's exception) back.
const rpc = async (conn, method, args, options = {}) => {
  let payload = null;
  const output = new heavy.TBufferedTransport(undefined, (buffer) => {
    payload = buffer;
  });
  const client = new heavy.Client(output, heavy.TJSONProtocol);
  // Settled by the client's recv_<method>, once the answer is read.
  const answered = client[method](...args);
  const { status, body } = await exchange(conn, payload, options);
  if (status !== 200 || !body.length) throw notThrift(conn, status, body);
  let readError = null;
  heavy.TBufferedTransport.receiver((transport) => {
    try {
      const protocol = new heavy.TJSONProtocol(transport);
      const header = protocol.readMessageBegin();
      const read = client[`recv_${header.fname}`];
      if (typeof read !== 'function') throw new Error(`The server answered an unknown call (${header.fname})`);
      read.call(client, protocol, header.mtype, header.rseqid);
    } catch (error) {
      readError = error;
    }
  })(body);
  if (readError) throw /JSON|Unexpected|Invalid/i.test(readError.message || '') ? notThrift(conn, 0, body) : readError;
  return answered;
};

// ------------------------------------------------------------- values

// TDatumType of HeavyDB's Thrift IDL (MULTILINESTRING and MULTIPOINT came
// with HeavyDB 7).
const TYPE_NAMES = {
  0: 'SMALLINT',
  1: 'INTEGER',
  2: 'BIGINT',
  3: 'FLOAT',
  4: 'DECIMAL',
  5: 'DOUBLE',
  6: 'TEXT',
  7: 'TIME',
  8: 'TIMESTAMP',
  9: 'DATE',
  10: 'BOOLEAN',
  11: 'INTERVAL_DAY_TIME',
  12: 'INTERVAL_YEAR_MONTH',
  13: 'POINT',
  14: 'LINESTRING',
  15: 'POLYGON',
  16: 'MULTIPOLYGON',
  17: 'TINYINT',
  18: 'GEOMETRY',
  19: 'GEOGRAPHY',
  20: 'MULTILINESTRING',
  21: 'MULTIPOINT',
};
const GEO_TYPES = [13, 14, 15, 16, 18, 19, 20, 21];
const INTEGER_TYPES = [0, 1, 2, 17];
const REAL_TYPES = [3, 4, 5];
// TEncodingType: the dictionary and none encodings of TEXT.
const ENCODING_NONE = 0;
const ENCODING_DICT = 4;

const typeNameOf = (info) => TYPE_NAMES[info && info.type] || `TYPE_${info && info.type}`;

// The type as written in HeavyDB's DDL: DECIMAL(10,2), TIMESTAMP(3),
// TEXT ENCODING NONE, GEOMETRY(POINT, 4326), INTEGER[].
const typeLabel = (info) => {
  if (!info) return '';
  const name = typeNameOf(info);
  let label = name;
  if (info.type === 4 && info.precision) label = `DECIMAL(${info.precision},${info.scale || 0})`;
  else if (info.type === 8 && info.precision) label = `TIMESTAMP(${info.precision})`;
  else if (info.type === 6 && info.encoding === ENCODING_NONE) label = 'TEXT ENCODING NONE';
  else if (GEO_TYPES.includes(info.type) && info.scale > 0) label = `GEOMETRY(${name}, ${info.scale})`;
  return info.is_array ? `${label}[]` : label;
};

// An i64 as the grid can show it: a number when JavaScript holds it exactly,
// else exact text (BIGINT 9007199254740993).
const bigIntOf = (value) => {
  if (value == null) return 0n;
  if (typeof value === 'number') return BigInt(Math.trunc(value));
  if (typeof value === 'bigint') return value;
  if (typeof value.toOctetString === 'function') return BigInt.asIntN(64, BigInt(`0x${value.toOctetString()}`));
  return BigInt(String(value));
};
const integerOf = (value) => {
  const big = bigIntOf(value);
  const number = Number(big);
  return Number.isSafeInteger(number) ? number : big.toString();
};

const pad = (number, width = 2) => String(number).padStart(width, '0');
const dateText = (seconds) => {
  const at = new Date(Number(seconds) * 1000);
  return `${pad(at.getUTCFullYear(), 4)}-${pad(at.getUTCMonth() + 1)}-${pad(at.getUTCDate())}`;
};
const clockText = (seconds) => {
  const at = new Date(Number(seconds) * 1000);
  return `${pad(at.getUTCHours())}:${pad(at.getUTCMinutes())}:${pad(at.getUTCSeconds())}`;
};
// TIMESTAMP(p) counts 10^-p seconds since 1970-01-01, in UTC.
const timestampText = (value, precision) => {
  const digits = [3, 6, 9].includes(precision) ? precision : 0;
  const scale = 10n ** BigInt(digits);
  const units = bigIntOf(value);
  let seconds = units / scale;
  let fraction = units % scale;
  if (fraction < 0n) {
    fraction += scale;
    seconds -= 1n;
  }
  const text = `${dateText(seconds)} ${clockText(seconds)}`;
  return digits ? `${text}.${fraction.toString().padStart(digits, '0')}` : text;
};

// One value of a column of type `info`, taken from its Thrift column
// (`data` holds int_col, real_col, str_col and arr_col) at `index`.
const scalarOf = (info, data, index) => {
  const type = info.type;
  if (INTEGER_TYPES.includes(type)) return integerOf(data.int_col[index]);
  if (type === 4) {
    // DECIMAL arrives as a double: shown as text with its scale.
    const value = data.real_col[index];
    return Number.isFinite(value) && Math.abs(value) < 1e15 ? value.toFixed(info.scale || 0) : value;
  }
  if (REAL_TYPES.includes(type)) return data.real_col[index];
  if (type === 10) return bigIntOf(data.int_col[index]) !== 0n;
  if (type === 9) return dateText(bigIntOf(data.int_col[index]));
  if (type === 8) return timestampText(data.int_col[index], info.precision);
  if (type === 7) return clockText(bigIntOf(data.int_col[index]));
  if (type === 11 || type === 12) return integerOf(data.int_col[index]);
  // TEXT, and geometry as WKT text.
  if (data.str_col && data.str_col.length > index) return data.str_col[index];
  if (data.int_col && data.int_col.length > index) return integerOf(data.int_col[index]);
  if (data.real_col && data.real_col.length > index) return data.real_col[index];
  return null;
};

// A whole Thrift column (TColumn) as values; arrays become JavaScript arrays.
const columnValues = (info, column, count) => {
  const data = (column && column.data) || {};
  const nulls = (column && column.nulls) || [];
  const values = [];
  const element = { ...info, is_array: false };
  for (let index = 0; index < count; index += 1) {
    if (nulls[index]) values.push(null);
    else if (info.is_array) {
      const items = (data.arr_col || [])[index];
      const size = items && items.nulls ? items.nulls.length : 0;
      values.push(columnValues(element, items, size));
    } else values.push(scalarOf(info, data, index));
  }
  return values;
};

// A row-wise answer (TRow, some servers send one): the same values.
const rowValue = (info, datum) => {
  if (!datum || datum.is_null) return null;
  const value = datum.val || {};
  if (info.is_array) {
    return (value.arr_val || []).map((item) => rowValue({ ...info, is_array: false }, { val: item, is_null: item && item.is_null }));
  }
  return scalarOf(info, { int_col: [value.int_val], real_col: [value.real_val], str_col: value.str_val === undefined ? [] : [value.str_val] }, 0);
};

// A TQueryResult as { columns: [{ name, type }], rows: [[...]] }. HeavyDB
// answers in columns (asked for) or, for a few statements, in rows.
const toResult = (answer) => {
  const set = (answer && answer.row_set) || {};
  const descs = set.row_desc || [];
  const columns = descs.map((desc) => ({ name: String(desc.col_name), type: typeLabel(desc.col_type), info: desc.col_type || {} }));
  const thriftColumns = set.columns || [];
  let rows = [];
  if (thriftColumns.length) {
    const count = thriftColumns.reduce((most, column) => Math.max(most, ((column && column.nulls) || []).length), 0);
    const values = columns.map((column, i) => columnValues(column.info, thriftColumns[i], count));
    rows = Array.from({ length: count }, (_, row) => columns.map((_column, i) => values[i][row]));
  } else if ((set.rows || []).length) {
    rows = set.rows.map((row) => columns.map((column, i) => rowValue(column.info, (row.cols || [])[i])));
  }
  return { columns: columns.map(({ name, type }) => ({ name, type })), rows: rows.slice(0, MAX_ROWS) };
};

// ---------------------------------------------------------- statements

// Splits a script into statements at semicolons outside strings, quoted
// names and comments. HeavyDB runs one statement per call.
const splitStatements = (sql) => {
  const text = String(sql || '');
  const statements = [];
  let start = 0;
  let i = 0;
  while (i < text.length) {
    const c = text[i];
    if (c === '-' && text[i + 1] === '-') {
      const end = text.indexOf('\n', i);
      i = end < 0 ? text.length : end;
    } else if (c === '/' && text[i + 1] === '*') {
      const end = text.indexOf('*/', i + 2);
      i = end < 0 ? text.length : end + 2;
    } else if (c === "'" || c === '"' || c === '`') {
      let j = i + 1;
      while (j < text.length) {
        if (text[j] === c) {
          if (text[j + 1] === c) {
            j += 2;
            continue;
          }
          break;
        }
        j += 1;
      }
      i = j + 1;
    } else if (c === ';') {
      statements.push(text.slice(start, i));
      i += 1;
      start = i;
    } else {
      i += 1;
    }
  }
  statements.push(text.slice(start));
  const hasCode = (piece) =>
    piece
      .replace(/--[^\n]*/g, '')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .trim().length > 0;
  return statements.map((piece) => piece.trim()).filter(hasCode);
};

// Column names for row objects: SQL allows repeated ones (two columns called
// a: the second becomes a_2).
const uniqueNames = (names) => {
  const seen = new Map();
  return names.map((raw, index) => {
    const base = raw || `column${index + 1}`;
    const count = seen.get(base) || 0;
    seen.set(base, count + 1);
    return count === 0 ? base : `${base}_${count + 1}`;
  });
};

// ------------------------------------------------------------- errors

// HeavyDB's message, without the parser's long "Was expecting one of" list.
const cleanMessage = (text) => {
  const raw = String(text || '').trim();
  const cut = raw.split(/\n\s*Was expecting/)[0].trim();
  return cut || raw || 'Unknown error';
};

// Errors in words a user can act on.
const messageOf = (error, conn = {}) => {
  if (!error) return 'Unknown error';
  if (error.cancelled) return 'Query cancelled';
  const where = `${hostOf(conn)}:${portOf(conn)}`;
  if (error.code === 'ECONNREFUSED') return `Nothing answers at ${where}. Is HeavyDB running, and is this its HTTP port (6278 by default)?`;
  if (error.code === 'ENOTFOUND') return `The host ${hostOf(conn)} was not found`;
  if (error.code === 'ECONNRESET' || /socket hang up/i.test(error.message || '')) {
    return `The server at ${where} closed the connection. Is this HeavyDB's HTTP port (6278 by default), not the binary port (6274)?`;
  }
  if (error.timedOut) {
    return `${where} did not answer in time. Is this HeavyDB's HTTP port (6278 by default), not the binary port (6274)?`;
  }
  if (/EPROTO|wrong version number/i.test(error.message || '')) {
    return 'The server does not speak HTTPS on this port: switch off "Use HTTPS" or pick the TLS port';
  }
  const message = cleanMessage(error.error_msg || error.message || String(error));
  if (/Authentication failure|Invalid credentials/i.test(message)) return `${message}: check the user name and password`;
  if (/ERR_COLUMNAR_CONVERSION_NOT_SUPPORTED|Geospatial columns not supported in temporary tables/.test(message)) {
    return `${message}. This HeavyDB version cannot sort (ORDER BY) or otherwise reshape rows that carry TEXT ENCODING NONE, array or geometry columns: leave them out of that query.`;
  }
  if (/Database name .* does not exist/i.test(message)) return `${message} Leave Database empty for the user's default database, or pick one with "List databases".`;
  return message;
};

// ----------------------------------------------------- what Studio calls

const validate = async (conn) => {
  const host = hostOf(conn);
  if (!host) throw new Error('Host is required');
  if (/^[a-z]+:\/\//i.test(host) || host.includes('/')) throw new Error('Host: enter the host name only, without http:// or a path');
  if (conn.port !== undefined && conn.port !== '' && conn.port !== null) {
    const port = Number(conn.port);
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Port must be a number between 1 and 65535');
  }
  if (conn.queryTimeout !== undefined && conn.queryTimeout !== '' && conn.queryTimeout !== null) {
    const seconds = Number(conn.queryTimeout);
    if (!Number.isInteger(seconds) || seconds < 0) throw new Error('Query timeout must be a whole number of seconds (0 for none)');
  }
};

// Signs in to the connection's database (empty: the user's default one).
const connect = (conn, database = databaseOf(conn)) =>
  rpc(conn, 'connect', [userOf(conn), passwordOf(conn), database], { timeoutMs: CALL_TIMEOUT_MS });

// Signs out; a session that is already gone is no error.
const disconnect = (conn, session) =>
  rpc(conn, 'disconnect', [session], { timeoutMs: CALL_TIMEOUT_MS }).catch(() => {});

// Runs `work(session)` in a session of its own.
const withSession = async (conn, work, database) => {
  const session = await connect(conn, database);
  try {
    return await work(session);
  } finally {
    await disconnect(conn, session);
  }
};

// Asks the server to stop the query of `session`, from a second session.
const interrupt = async (conn, session) => {
  const helper = await connect(conn);
  try {
    await rpc(conn, 'interrupt', [session, helper], { timeoutMs: CALL_TIMEOUT_MS });
  } finally {
    await disconnect(conn, helper);
  }
};

const execute = async (conn, session, sql, signal) =>
  toResult(await rpc(conn, 'sql_execute', [session, sql, true, '', MAX_ROWS, -1], { signal }));

const test = async (conn) => {
  await validate(conn);
  try {
    const { rows } = await withSession(conn, (session) => execute(conn, session, 'SELECT 1'));
    return Number(rows[0] && rows[0][0]) === 1;
  } catch (error) {
    throw new Error(messageOf(error, conn));
  }
};

const query = async (conn, studioSql, ctx) => {
  const statements = splitStatements(studioPaging(studioSql));
  if (!statements.length) return { success: true, data: [], fields: [], rowCount: 0 };
  const controller = new AbortController();
  const control = { cancelled: false, timedOut: false, session: null };
  // Stop and the query timeout: the server interrupts the query, then the
  // request is dropped (also when the server cannot interrupt, for example
  // with enable-runtime-query-interrupt off).
  const stop = async () => {
    if (control.cancelled) return;
    control.cancelled = true;
    if (control.session) await interrupt(conn, control.session).catch(() => {});
    controller.abort();
  };
  if (ctx && ctx.onCancelable) ctx.onCancelable(stop);
  const seconds = timeoutOf(conn);
  const timer = seconds
    ? setTimeout(() => {
        control.timedOut = true;
        stop();
      }, seconds * 1000)
    : null;
  try {
    await validate(conn);
    control.session = await connect(conn);
    let result = null;
    for (const statement of statements) {
      if (control.cancelled) throw cancelledError();
      // eslint-disable-next-line no-await-in-loop
      result = await execute(conn, control.session, statement, controller.signal);
    }
    const names = uniqueNames(result.columns.map((column) => column.name));
    const data = result.rows.map((row) => Object.fromEntries(names.map((name, index) => [name, row[index]])));
    return {
      success: true,
      data,
      fields: names.map((name, index) => ({ name, type: -1, dataTypeName: result.columns[index].type })),
      rowCount: data.length,
    };
  } catch (error) {
    if (control.timedOut) {
      return { success: false, error: `The query ran longer than this connection's query timeout (${seconds} s) and was stopped` };
    }
    if (control.cancelled || (error && error.cancelled) || /ERR_INTERRUPTED/.test((error && error.error_msg) || '')) {
      return { success: false, error: 'Query cancelled' };
    }
    return { success: false, error: messageOf(error, conn) };
  } finally {
    if (timer) clearTimeout(timer);
    // Not awaited after Stop: the server may still be ending the query.
    if (control.session) {
      const signingOut = disconnect(conn, control.session);
      if (!control.cancelled) await signingOut;
    }
  }
};

// The columns of a table as the Data tree wants them. HeavyDB has no
// primary or foreign keys.
const toColumns = (names, types) =>
  names.map((name, index) => {
    const info = types[index] || {};
    return {
      name: String(name),
      typeName: typeLabel(info),
      ordinalPosition: index + 1,
      primaryKeySequenceId: 0,
      columnDisplaySize: 0,
      scale: info.type === 4 ? Number(info.scale) || 0 : 0,
      precision: info.type === 4 ? Number(info.precision) || 0 : 0,
      columnProperties: [],
      autoincrement: false,
      primaryKey: false,
      nullable: info.nullable !== false,
      foreignKeys: [],
    };
  });

// The database's tables and views with their columns. The database is the
// Data tree's top level: a HeavyDB session works in one database, and a
// query cannot name a table of another one.
const extractSchema = async (conn) => {
  await validate(conn);
  try {
    return await withSession(conn, async (session) => {
      const info = await rpc(conn, 'get_session_info', [session], { timeoutMs: CALL_TIMEOUT_MS });
      const database = String((info && info.database) || databaseOf(conn));
      const metas = await rpc(conn, 'get_tables_meta', [session], { timeoutMs: CALL_TIMEOUT_MS });
      const tables = [];
      for (const meta of metas || []) {
        let names = meta.col_names || [];
        let types = meta.col_types || [];
        if (!names.length) {
          // Older servers leave the columns out of get_tables_meta.
          // eslint-disable-next-line no-await-in-loop
          const details = await rpc(conn, 'get_table_details', [session, meta.table_name], { timeoutMs: CALL_TIMEOUT_MS });
          names = (details.row_desc || []).map((desc) => desc.col_name);
          types = (details.row_desc || []).map((desc) => desc.col_type);
        }
        tables.push({
          name: String(meta.table_name),
          schema: database,
          type: meta.is_view ? 'VIEW' : 'TABLE',
          columns: toColumns(names, types),
        });
      }
      tables.sort((a, b) => a.name.localeCompare(b.name));
      return { tables };
    });
  } catch (error) {
    throw new Error(messageOf(error, conn));
  }
};

// The databases the user can open, for the form's picker; read in the
// user's default database, so a wrong name in the form does not matter.
const listDatabases = async (conn) => {
  await validate(conn);
  try {
    const databases = await withSession(conn, (session) => rpc(conn, 'get_databases', [session], { timeoutMs: CALL_TIMEOUT_MS }), '');
    return (databases || []).map((item) => String(item.db_name)).sort((a, b) => a.localeCompare(b));
  } catch (error) {
    throw new Error(messageOf(error, conn));
  }
};

const sameTarget = (a, b) =>
  hostOf(a).toLowerCase() === hostOf(b).toLowerCase() && portOf(a) === portOf(b) && databaseOf(a) === databaseOf(b);

const nameHint = (conn) => databaseOf(conn) || hostOf(conn) || conn.name;

const agentHint = () =>
  '\n\n## Dialect Specifics\nYou are connected to HEAVY.AI (HeavyDB, formerly OmniSci), a columnar SQL engine for GPUs and CPUs. Write HeavyDB SQL (Apache Calcite): ' +
  '"double" quotes for names (names keep their case and match without regard to it), single quotes for strings, LIMIT n and OFFSET n. ' +
  'A session works in one database: tables are named bare or as database.table of the current database only; there are no schemas and no cross-database queries. ' +
  'One statement per request. WITH, window functions, CASE, CAST, EXTRACT, DATE_TRUNC, DATEADD, DATEDIFF, APPROX_COUNT_DISTINCT and APPROX_MEDIAN work; geospatial columns use ST_ functions (ST_Distance, ST_Contains, ST_X, ST_Y). ' +
  'Types: TEXT ENCODING DICT(32) (the default for TEXT), TIMESTAMP(0/3/6/9), DATE, DECIMAL(p,s), arrays like INTEGER[], GEOMETRY(POINT, 4326). ' +
  'There are no primary or foreign keys. CREATE TABLE ... AS SELECT, INSERT, UPDATE and DELETE work; joins should be equi-joins (loop joins over large tables are refused). Always add LIMIT n.';

exports.activate = (api) => {
  // From here on Studio can save, test and query HEAVY.AI connections and
  // show their tables. HEAVY.AI has no dbt adapter, so there is no dbt
  // profile. Removed again when the extension is disabled.
  api.connections.register({
    descriptor,
    validate,
    test,
    query,
    extractSchema,
    sameTarget,
    nameHint,
    agentHint,
    dispose: () => {},
    integrations: {},
  });
  // The form's database list. It answers { ok: true, items } or
  // { ok: false, error }.
  api.ipc.handle('heavyai:list-databases', async (_event, conn) => {
    try {
      return { ok: true, items: await listDatabases(conn || {}) };
    } catch (error) {
      return { ok: false, error: (error && error.message) || String(error) };
    }
  });
  api.log.info('HEAVY.AI connections are available');
};

exports.deactivate = () => {};

// ------------------------------------------------- Studio's notebook row cap
// Studio's notebooks cap a SELECT with a wrapper:
//   SELECT * FROM (\n<query>\n) AS rs_result LIMIT <n>
// A derived table does not promise to keep the order of an ORDER BY inside
// it, so the cap is put on the query itself instead. A query that already
// limits its rows is left wrapped.

// The words of `sql` outside parentheses, strings and comments, upper case.
function topLevelWords(sql) {
  const words = [];
  let depth = 0;
  let i = 0;
  while (i < sql.length) {
    const c = sql[i];
    if (c === '-' && sql[i + 1] === '-') {
      const end = sql.indexOf('\n', i);
      i = end < 0 ? sql.length : end;
    } else if (c === '/' && sql[i + 1] === '*') {
      const end = sql.indexOf('*/', i + 2);
      i = end < 0 ? sql.length : end + 2;
    } else if (c === "'" || c === '"' || c === '`') {
      let j = i + 1;
      while (j < sql.length) {
        if (sql[j] === c) {
          if (sql[j + 1] === c) {
            j += 2;
            continue;
          }
          break;
        }
        j += 1;
      }
      i = j + 1;
    } else if (c === '(') {
      depth += 1;
      i += 1;
    } else if (c === ')') {
      depth -= 1;
      i += 1;
    } else if (/[A-Za-z_]/.test(c)) {
      let j = i;
      while (j < sql.length && /[A-Za-z0-9_$]/.test(sql[j])) j += 1;
      if (depth === 0) words.push(sql.slice(i, j).toUpperCase());
      i = j;
    } else {
      i += 1;
    }
  }
  return words;
}

const ROW_CAP_WRAPPER = /^SELECT \* FROM \(\n([\s\S]*)\n\) AS rs_result LIMIT (\d+)$/;

function studioPaging(sql) {
  if (typeof sql !== 'string') return sql;
  const cap = ROW_CAP_WRAPPER.exec(sql);
  if (!cap) return sql;
  const body = cap[1].replace(/[\s;]+$/, '');
  const n = cap[2];
  const words = topLevelWords(body);
  if (words.includes('LIMIT') || words.includes('FETCH') || words.includes('OFFSET')) return sql;
  // A trailing line comment would swallow the LIMIT, hence the new line.
  return `${body}\nLIMIT ${n}`;
}

// For the extension's own tests.
exports.internals = {
  descriptor,
  hooks,
  rpc,
  validate,
  test,
  query,
  extractSchema,
  listDatabases,
  interrupt,
  toResult,
  typeLabel,
  integerOf,
  timestampText,
  splitStatements,
  uniqueNames,
  cleanMessage,
  messageOf,
  sameTarget,
  nameHint,
  agentHint,
  studioPaging,
  MAX_ROWS,
};
