// Main-process half of the Microsoft Access extension: how Studio reads and
// writes an Access database file (.accdb, .mdb).
//
// There is no Access driver for Node, and the Access database engine itself
// runs only on Windows. So each request runs a small Java program,
// helper/msaccess-helper.jar (source in helper/src), with UCanAccess, a pure
// Java JDBC driver for Access files (bundled in vendor/ with Jackcess,
// Jackcess Encrypt, HSQLDB and Bouncy Castle; see vendor/LICENSES.md), on
// the user's own Java 11 or later. It works the same on Windows, macOS and
// Linux, without Microsoft Access or any ODBC driver. It speaks JSON lines
// over stdin and stdout:
//   Studio -> helper: one request line, later {"action":"cancel"} for Stop
//   helper -> Studio: one answer line
// The Java used is the connection's own setting, else JAVA_HOME, else (on
// macOS) /usr/libexec/java_home, else `java` on PATH.
//
// A saved connection looks like:
//   { type: 'msaccess', name, file, password, readOnly, create, diskMirror,
//     javaPath, heapMb, queryTimeout }

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const MIN_JAVA = 11;
const MAX_ROWS = 10000;
const DEFAULT_HEAP_MB = 1024;
const HELPER_CLASS = 'studio.msaccess.AccessHelper';
const HELPER_JARS = [
  path.join(__dirname, 'helper', 'msaccess-helper.jar'),
  path.join(__dirname, 'vendor', 'ucanaccess-5.4.0.jar'),
  path.join(__dirname, 'vendor', 'jackcess-5.2.0.jar'),
  path.join(__dirname, 'vendor', 'jackcess-encrypt-5.2.0.jar'),
  path.join(__dirname, 'vendor', 'hsqldb-2.7.4.jar'),
  path.join(__dirname, 'vendor', 'bcprov-jdk18on-1.86.jar'),
];
// Quick start; the heap holds UCanAccess's copy of the file's tables.
const JAVA_OPTIONS = ['-XX:TieredStopAtLevel=1', '-Djava.awt.headless=true'];
// Every request reads the whole file first, so a big file takes a while.
const TEST_TIMEOUT_MS = 120000;
const SCHEMA_TIMEOUT_MS = 300000;
// After Stop, how long the helper may take to end before it is killed. It
// waits up to four seconds itself for a statement that is writing to the
// file.
const KILL_AFTER_MS = 8000;
// The file name endings Access uses for its databases: .accdb (2007 and
// later), .mdb (2000-2003), and their compiled forms .accde and .mde.
const FILE_ENDINGS = ['.accdb', '.mdb', '.accde', '.mde'];
// The form's Browse... button asks the main half for a file through this
// channel (Electron's own open dialog).
const PICK_CHANNEL = 'msaccess:pick-file';

// The same facts are given to `api.connections.register` in renderer.js.
// There is no dbt adapter for Access, so there is no dbt profile.
const descriptor = {
  type: 'msaccess',
  displayName: 'Microsoft Access',
  aliases: ['msaccess', 'access', 'ms-access', 'accdb', 'mdb', 'ucanaccess'],
  capabilities: { dbt: false },
  sql: { rules: { quote: 'bracket', folding: 'none', limit: 'top' } },
};

// ~ and ~/ stand for the home folder.
const fileOf = (conn, home = os.homedir()) => {
  const given = String(conn.file || '').trim();
  if (given === '~') return home;
  if (given.startsWith('~/') || given.startsWith('~\\')) return path.join(home, given.slice(2));
  return given;
};
const timeoutOf = (conn) => {
  const seconds = Number(conn.queryTimeout);
  return Number.isInteger(seconds) && seconds > 0 ? seconds : 0;
};
const heapOf = (conn) => {
  const mb = Number(conn.heapMb);
  return Number.isInteger(mb) && mb > 0 ? mb : DEFAULT_HEAP_MB;
};

// What the helper is told about the connection.
const toHelperConn = (conn) => ({
  file: fileOf(conn),
  password: conn.password || '',
  readOnly: conn.readOnly === true,
  create: conn.create === true,
  diskMirror: conn.diskMirror === true,
  queryTimeout: timeoutOf(conn),
});

// --------------------------------------------------------------- Java

// The major version in `java -version` output: 1.8.0_402 is 8, 11.0.22
// is 11, 21 is 21. The output may carry other lines first (such as "Picked
// up JAVA_TOOL_OPTIONS").
const javaVersionOf = (text) => {
  const match = /version "(\d+)(?:\.(\d+))?[^"]*"/.exec(String(text || ''));
  if (!match) return null;
  const major = Number(match[1]);
  return major === 1 ? Number(match[2]) : major;
};

const javaIn = (home) =>
  home ? path.join(home, 'bin', process.platform === 'win32' ? 'java.exe' : 'java') : null;

// Runs a program and collects its output (for java -version and
// /usr/libexec/java_home).
const capture = (command, args, timeoutMs = 15000) =>
  new Promise((resolve) => {
    let output = '';
    let child;
    try {
      child = spawn(command, args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, shell: false });
    } catch (error) {
      resolve({ code: -1, output: '', error });
      return;
    }
    const timer = setTimeout(() => child.kill(), timeoutMs);
    child.stdout.on('data', (chunk) => (output += chunk));
    child.stderr.on('data', (chunk) => (output += chunk));
    child.on('error', (error) => {
      clearTimeout(timer);
      resolve({ code: -1, output, error });
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ code, output });
    });
  });

const NO_JAVA =
  `No Java ${MIN_JAVA} or later was found. The Microsoft Access extension reads Access files with a Java driver: ` +
  `install a Java ${MIN_JAVA}+ runtime (such as Eclipse Temurin), set JAVA_HOME to it, or set the Java ` +
  "executable in this connection's advanced settings.";

// The Java executables to try, in order.
const javaCandidates = async (conn, env = process.env, deps = {}) => {
  const run = deps.capture || capture;
  const list = [];
  if (conn.javaPath && String(conn.javaPath).trim()) {
    const given = String(conn.javaPath).trim();
    // A JDK or JRE folder is accepted too.
    let isFolder = false;
    try {
      isFolder = fs.statSync(given).isDirectory();
    } catch {
      // Checked when it runs.
    }
    return [isFolder ? javaIn(given) : given];
  }
  if (env.JAVA_HOME) list.push(javaIn(env.JAVA_HOME));
  if ((deps.platform || process.platform) === 'darwin') {
    const answer = await run('/usr/libexec/java_home', ['-v', `${MIN_JAVA}+`]);
    const home = answer.code === 0 ? answer.output.trim().split('\n').pop().trim() : '';
    if (home && !/Unable|No Java/i.test(home)) list.push(javaIn(home));
  }
  list.push(process.platform === 'win32' ? 'java.exe' : 'java');
  return list;
};

// Finds a Java 11+; remembered per connection setting. Throws NO_JAVA
// (with what was found) when there is none.
const javaCache = new Map();
const resolveJava = async (conn, env = process.env, deps = {}) => {
  const run = deps.capture || capture;
  const key = `${conn.javaPath || ''}|${env.JAVA_HOME || ''}`;
  if (javaCache.has(key)) return javaCache.get(key);
  const found = [];
  for (const java of await javaCandidates(conn, env, deps)) {
    const answer = await run(java, ['-version']);
    const version = answer.code === 0 ? javaVersionOf(answer.output) : null;
    if (version !== null && version >= MIN_JAVA) {
      const result = { java, version };
      javaCache.set(key, result);
      return result;
    }
    if (version !== null) found.push(`${java} is Java ${version}`);
    else if (conn.javaPath) found.push(`${java} could not be run${answer.error ? ` (${answer.error.message})` : ''}`);
  }
  throw new Error(found.length ? `${NO_JAVA}\nFound: ${found.join('; ')}.` : NO_JAVA);
};

// ------------------------------------------------------------ the helper

// Runs one request through the helper. Resolves with its answer
// ({ ok, ... }). `onCancelable` gets the function that stops it: the
// helper is told to cancel, the answer is "Query cancelled" at once, and
// the helper is killed if it has not ended a few seconds later.
const runHelper = (java, request, options = {}) =>
  new Promise((resolve, reject) => {
    const heap = `-Xmx${options.heapMb || DEFAULT_HEAP_MB}m`;
    const child = spawn(java, [heap, ...JAVA_OPTIONS, '-cp', HELPER_JARS.join(path.delimiter), HELPER_CLASS], {
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
      shell: false,
    });
    let stdout = '';
    let stderr = '';
    let settled = false;
    let timer = null;
    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      fn(value);
      child.stdin.end();
    };
    if (options.timeoutMs) {
      timer = setTimeout(() => {
        child.kill();
        finish(reject, new Error(`The Access file was not read within ${Math.round(options.timeoutMs / 1000)} seconds`));
      }, options.timeoutMs);
    }
    if (options.onCancelable) {
      options.onCancelable(() => {
        if (settled) return;
        try {
          child.stdin.write('{"action":"cancel"}\n');
        } catch {
          // The helper is already gone.
        }
        const killer = setTimeout(() => child.kill(), options.killAfterMs || KILL_AFTER_MS);
        if (killer.unref) killer.unref();
        child.on('close', () => clearTimeout(killer));
        finish(resolve, { ok: false, error: 'Query cancelled' });
      });
    }
    child.stdout.on('data', (chunk) => {
      stdout += chunk;
      const end = stdout.indexOf('\n');
      if (end >= 0) {
        try {
          finish(resolve, JSON.parse(stdout.slice(0, end)));
        } catch {
          finish(reject, new Error(`The Access helper answered something that is not JSON: ${stdout.slice(0, 200)}`));
        }
      }
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk;
    });
    child.on('error', (error) => finish(reject, new Error(`Could not start Java (${java}): ${error.message}`)));
    child.on('close', (code) => {
      // Java's own notices (such as "Picked up JAVA_TOOL_OPTIONS") are not
      // the reason.
      const detail = stderr
        .split('\n')
        .filter((line) => line.trim() && !/^Picked up /.test(line))
        .slice(0, 12)
        .join('\n');
      const hint = /OutOfMemoryError/.test(stderr)
        ? '\nThe file did not fit in Java\'s memory: raise "Java memory (MB)" or tick "Keep the working copy on disk" in the advanced settings.'
        : '';
      finish(reject, new Error(`The Access helper ended without an answer (exit code ${code})${detail ? `:\n${detail}` : ''}${hint}`));
    });
    child.stdin.on('error', () => {});
    child.stdin.write(`${JSON.stringify(request)}\n`);
  });

// ------------------------------------------------ statements and row cap

// Splits a run into statements at semicolons outside strings ('...' and
// "..." are both strings in Access SQL), [bracketed] and `quoted` names and
// comments.
const splitStatements = (sql) => {
  const statements = [];
  let start = 0;
  let i = 0;
  const text = String(sql || '');
  while (i < text.length) {
    const c = text[i];
    if (c === '-' && text[i + 1] === '-') {
      const end = text.indexOf('\n', i);
      i = end < 0 ? text.length : end;
    } else if (c === '/' && text[i + 1] === '*') {
      const end = text.indexOf('*/', i + 2);
      i = end < 0 ? text.length : end + 2;
    } else if (c === '[') {
      const end = text.indexOf(']', i + 1);
      i = end < 0 ? text.length : end + 1;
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
      start = i + 1;
      i += 1;
    } else {
      i += 1;
    }
  }
  statements.push(text.slice(start));
  // A piece of only whitespace and comments is no statement.
  return statements
    .map((statement) => statement.trim())
    .filter((statement) => statement.replace(/--[^\n]*|\/\*[\s\S]*?\*\//g, '').trim());
};

// Studio's notebooks cap a SELECT with a wrapper:
//   SELECT * FROM (\n<query>\n) AS rs_result LIMIT <n>
// Through UCanAccess a derived table changes the case of column names, and
// Access SQL in the query (TOP, #dates#, IIf) is safest left alone. So the
// wrapper is taken off and the cap becomes the helper's row limit
// (Statement.setMaxRows): the query runs as written and at most n rows are
// read.
const ROW_CAP_WRAPPER = /^SELECT \* FROM \(\n([\s\S]*)\n\) AS rs_result LIMIT (\d+)$/;

function studioPaging(sql) {
  if (typeof sql !== 'string') return { sql, maxRows: MAX_ROWS };
  const cap = ROW_CAP_WRAPPER.exec(sql);
  if (!cap) return { sql, maxRows: MAX_ROWS };
  const body = cap[1].replace(/[\s;]+$/, '');
  return { sql: body, maxRows: Math.max(1, Math.min(Number(cap[2]) || MAX_ROWS, MAX_ROWS)) };
}

// ------------------------------------------------------------ the Data tree

// The Access type of a column, by the name Jackcess gives it (UCanAccess's
// ORIGINAL_TYPE), in the words Access's own table design uses. Queries have
// no Access types: their columns show the SQL type.
const ACCESS_TYPES = {
  COUNTER: 'AUTONUMBER',
  COMPLEX_TYPE: 'ATTACHMENT / MULTIVALUE',
  BOOLEAN: 'YES/NO',
  BYTE: 'BYTE',
  INT: 'INTEGER',
  LONG: 'LONG',
  BIG_INT: 'LARGE NUMBER',
  MONEY: 'CURRENCY',
  FLOAT: 'SINGLE',
  DOUBLE: 'DOUBLE',
  SHORT_DATE_TIME: 'DATE/TIME',
  EXT_DATE_TIME: 'DATE/TIME EXTENDED',
  MEMO: 'MEMO',
  OLE: 'OLE OBJECT',
  BINARY: 'BINARY',
  GUID: 'REPLICATION ID',
  UNSUPPORTED_FIXEDLEN: 'UNSUPPORTED',
  UNSUPPORTED_VARLEN: 'UNSUPPORTED',
};

const typeLabel = (column) => {
  const access = String(column.accessType || '').trim().toUpperCase();
  const size = Number(column.size) || 0;
  if (access === 'TEXT') return size ? `TEXT(${size})` : 'TEXT';
  if (access === 'NUMERIC') return size ? `DECIMAL(${size},${Number(column.digits) || 0})` : 'DECIMAL';
  if (access) return ACCESS_TYPES[access] || access;
  const name = String(column.typeName || '').trim();
  if (/^(DECIMAL|NUMERIC)$/i.test(name) && size && size < 100) return `${name}(${size},${Number(column.digits) || 0})`;
  if (/^(CHAR|VARCHAR|CHARACTER)$/i.test(name) && size && size < 16777216) return `${name}(${size})`;
  return name;
};

// The helper's metadata as Studio's Data tree wants it.
const toTables = (answer) => {
  const key = (table, column) => `${table}\u0000${column}`;
  const primary = new Map();
  (answer.primaryKeys || []).forEach((row) => primary.set(key(row.table, row.column), Number(row.seq) || 1));
  const foreign = new Map();
  (answer.foreignKeys || []).forEach((row) => {
    const id = key(row.table, row.column);
    const list = foreign.get(id) || [];
    list.push({ name: row.name, schema: row.refSchema, tableName: row.refTable, columnName: row.refColumn, keySeq: Number(row.seq) || 1 });
    foreign.set(id, list);
  });
  return (answer.tables || []).map((table) => ({
    name: table.name,
    schema: table.schema,
    type: /VIEW/i.test(table.type || '') ? 'VIEW' : 'TABLE',
    columns: (table.columns || [])
      .slice()
      .sort((a, b) => Number(a.position) - Number(b.position))
      .map((column) => {
        const sequence = primary.get(key(table.name, column.name)) || 0;
        const access = String(column.accessType || '').toUpperCase();
        return {
          name: column.name,
          typeName: typeLabel(column),
          ordinalPosition: Number(column.position),
          primaryKeySequenceId: sequence,
          columnDisplaySize: Number(column.size) || 0,
          scale: Number(column.digits) || 0,
          precision: access === 'NUMERIC' || /^(DECIMAL|NUMERIC)$/i.test(column.typeName || '') ? Number(column.size) || 0 : 0,
          columnProperties: [],
          autoincrement: column.autoincrement === true || access === 'COUNTER',
          primaryKey: sequence > 0,
          nullable: sequence > 0 ? false : column.nullable !== false,
          foreignKeys: foreign.get(key(table.name, column.name)) || [],
        };
      }),
  }));
};

// ------------------------------------------------------- the connector

const validate = async (conn) => {
  const file = fileOf(conn);
  if (!file) throw new Error('File is required: the path of an .accdb or .mdb file');
  if (/^jdbc:/i.test(file) || file.includes(';')) {
    throw new Error('File is the path of the Access file only: no JDBC URL and no ;properties');
  }
  if (!path.isAbsolute(file)) throw new Error('File must be a full path, such as C:\\Data\\sales.accdb or /Users/me/sales.accdb');
  if (!FILE_ENDINGS.includes(path.extname(file).toLowerCase())) {
    throw new Error(`File must be an Access database: a name ending in ${FILE_ENDINGS.join(', ')}`);
  }
  if (conn.create === true && conn.readOnly === true) {
    throw new Error('"Create the file" and "Open read-only" cannot both be ticked');
  }
  if (conn.queryTimeout !== undefined && conn.queryTimeout !== '' && conn.queryTimeout !== null) {
    const seconds = Number(conn.queryTimeout);
    if (!Number.isInteger(seconds) || seconds < 0) throw new Error('Query timeout must be a whole number of seconds (0 for none)');
  }
  if (conn.heapMb !== undefined && conn.heapMb !== '' && conn.heapMb !== null) {
    const mb = Number(conn.heapMb);
    if (!Number.isInteger(mb) || mb < 128 || mb > 65536) throw new Error('Java memory must be a whole number of MB between 128 and 65536');
  }
};

// UCanAccess puts "UCAExc:::5.4.0 Failed to execute [<the whole statement>]:"
// before the reason: the statement is in the editor already.
const cleanMessage = (text) =>
  String(text || 'Unknown error')
    .replace(/UCAExc:::[\d.]+\s*/g, '')
    .replace(/^Failed to execute \[[\s\S]*?\]:\s*/, '')
    .replace(/^(java\.sql\.)?SQL\w*Exception:\s*/, '')
    .trim() || 'Unknown error';

// Errors in words a user can act on.
const messageOf = (text, conn) => {
  const message = cleanMessage(text);
  const hints = [];
  if (/^No Access file at /.test(message)) {
    hints.push('Check the path, or tick "Create the file if it does not exist" to make a new, empty database there.');
  }
  if (/object not found/i.test(message)) {
    hints.push('Names with spaces or other signs go in brackets, such as [Order Details]. Every table and saved select query is in the schema PUBLIC.');
  }
  if (/read-only SQL-transaction|NonWritableChannelException/i.test(message)) {
    hints.push('This connection opens the file read-only: untick "Open read-only" to change data.');
  }
  if (/password|decrypt|encrypt/i.test(message)) {
    hints.push('The file is protected by a database password: enter it in the form (Password).');
  }
  if (/timeout reached/i.test(message) && conn && timeoutOf(conn)) {
    hints.push(`This connection's query timeout (${timeoutOf(conn)} s) ended it.`);
  }
  if (/not a valid|Unsupported|Invalid database|Could not determine|not an Access|Empty database file/i.test(message)) {
    hints.push('The file may not be an Access database, or it is damaged.');
  }
  return hints.length ? `${message}\n${hints.join('\n')}` : message;
};

const makeConnector = (deps = {}) => {
  const findJava = deps.resolveJava || resolveJava;
  const helper = deps.runHelper || runHelper;

  const call = async (conn, request, options) => {
    const { java } = await findJava(conn);
    return helper(java, { ...request, conn: toHelperConn(conn) }, { heapMb: heapOf(conn), ...options });
  };

  // Test Connection: Java 11+ first, then the file is opened and its
  // tables and queries counted.
  const test = async (conn) => {
    await validate(conn);
    const answer = await call(conn, { action: 'test' }, { timeoutMs: TEST_TIMEOUT_MS });
    if (!answer.ok) throw new Error(messageOf(answer.error, conn));
    return true;
  };

  const query = async (conn, studioSql, ctx) => {
    try {
      await validate(conn);
      const { sql, maxRows } = studioPaging(studioSql);
      const statements = splitStatements(sql);
      if (!statements.length) return { success: true, data: [], fields: [], rowCount: 0 };
      const answer = await call(conn, { action: 'query', statements, maxRows }, { onCancelable: ctx && ctx.onCancelable });
      if (!answer.ok) {
        return { success: false, error: answer.error === 'Query cancelled' ? answer.error : messageOf(answer.error, conn) };
      }
      const fields = answer.fields || [];
      const names = uniqueNames(fields);
      const data = (answer.rows || []).map((row) => Object.fromEntries(names.map((name, i) => [name, row[i]])));
      return {
        success: true,
        data,
        fields: names.map((name, i) => ({ name, type: fields[i].type })),
        rowCount: fields.length ? data.length : Number(answer.rowCount) || 0,
      };
    } catch (error) {
      return { success: false, error: (error && error.message) || String(error) };
    }
  };

  const extractSchema = async (conn) => {
    await validate(conn);
    const answer = await call(conn, { action: 'schema' }, { timeoutMs: SCHEMA_TIMEOUT_MS });
    if (!answer.ok) throw new Error(messageOf(answer.error, conn));
    return { tables: toTables(answer) };
  };

  return { validate, test, query, extractSchema };
};

// Column names for a row object: SQL allows repeated ones.
const uniqueNames = (fields) => {
  const seen = new Map();
  return fields.map((field, index) => {
    const base = field && field.name ? field.name : `column${index + 1}`;
    const count = seen.get(base) || 0;
    seen.set(base, count + 1);
    return count === 0 ? base : `${base}_${count + 1}`;
  });
};

// Two connections to the same file are the same target. Windows and macOS
// file names ignore case.
const sameTarget = (a, b, platform = process.platform) => {
  const norm = (conn) => {
    const file = path.resolve(fileOf(conn) || '.');
    return platform === 'linux' ? file : file.toLowerCase();
  };
  return Boolean(fileOf(a)) && norm(a) === norm(b);
};

// The file's name without its ending, such as sales for C:\Data\sales.accdb.
const nameHint = (conn) => {
  const file = fileOf(conn);
  if (!file) return conn.name;
  const base = file.split(/[\\/]/).filter(Boolean).pop() || '';
  return base.replace(/\.(accdb|mdb|accde|mde)$/i, '') || conn.name;
};

const agentHint = () =>
  '\n\n## Dialect Specifics\nYou are connected to a Microsoft Access database file (.accdb/.mdb), read and written through UCanAccess. ' +
  'Write Access SQL: [square brackets] around names with spaces or signs ([Order Details], [Unit Price]), TOP n for a row limit, ' +
  '#2026-01-31# date literals, True/False, & to join text, IIf, Nz, Switch, Format, DateAdd/DateDiff/DatePart(\'d\', ...), Len, Mid, UCase, ' +
  'LIKE with * and ? (or % and _). LIMIT n OFFSET m also works. Text in single or double quotes. Every table and saved select query ' +
  'is in the one schema PUBLIC; saved select queries are views. There is no CREATE VIEW and no system tables (MSys*). ' +
  'Each run is its own session with auto-commit: a change is written to the file when its statement ends.';

// The file picker of the form, through Electron's own dialog.
const defaultPickFile = async (current) => {
  // Studio's main process runs in Electron.
  // eslint-disable-next-line global-require
  const { dialog, BrowserWindow } = require('electron');
  const window = BrowserWindow.getFocusedWindow();
  const given = fileOf({ file: current });
  const options = {
    title: 'Microsoft Access database',
    properties: ['openFile'],
    filters: [
      { name: 'Access databases', extensions: FILE_ENDINGS.map((ending) => ending.slice(1)) },
      { name: 'All files', extensions: ['*'] },
    ],
    ...(given ? { defaultPath: given } : {}),
  };
  const answer = window ? await dialog.showOpenDialog(window, options) : await dialog.showOpenDialog(options);
  return answer.canceled || !answer.filePaths.length ? null : answer.filePaths[0];
};

// Answers { ok: true, path } or { ok: false, cancelled | error }.
const registerChannels = (api, pickFile = defaultPickFile) => {
  if (!api.ipc || typeof api.ipc.handle !== 'function') return;
  api.ipc.handle(PICK_CHANNEL, async (_event, current) => {
    try {
      const picked = await pickFile(current);
      return picked ? { ok: true, path: picked } : { ok: false, cancelled: true };
    } catch (error) {
      return { ok: false, error: (error && error.message) || String(error) };
    }
  });
};

exports.activate = (api, deps = {}) => {
  const connector = makeConnector(deps);
  // From here on Studio can save, test and query Access connections and
  // show their tables. No dbt profile and no Rosetta JDBC URL. Removed
  // again when the extension is disabled.
  api.connections.register({
    descriptor,
    validate: connector.validate,
    test: connector.test,
    query: connector.query,
    extractSchema: connector.extractSchema,
    sameTarget: (a, b) => sameTarget(a, b),
    nameHint,
    agentHint,
    integrations: {},
  });
  registerChannels(api, deps.pickFile);
  api.log.info('Microsoft Access connections are available');
};

exports.deactivate = () => {
  javaCache.clear();
};

// For the extension's own tests.
exports.internals = {
  descriptor,
  fileOf,
  toHelperConn,
  javaVersionOf,
  javaCandidates,
  resolveJava,
  javaCache,
  runHelper,
  splitStatements,
  studioPaging,
  typeLabel,
  toTables,
  validate,
  cleanMessage,
  messageOf,
  makeConnector,
  uniqueNames,
  sameTarget,
  nameHint,
  agentHint,
  heapOf,
  HELPER_JARS,
  HELPER_CLASS,
  JAVA_OPTIONS,
  NO_JAVA,
  MAX_ROWS,
  DEFAULT_HEAP_MB,
  FILE_ENDINGS,
  PICK_CHANNEL,
  registerChannels,
};
