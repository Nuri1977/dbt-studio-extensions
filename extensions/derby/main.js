// Main-process half of the Derby extension: how Studio reaches an Apache
// Derby network server (NetworkServerControl, port 1527).
//
// Derby's network server speaks DRDA, a protocol that only Derby's own JDBC
// client speaks; there is no client for Node. So each request runs a small
// Java program, helper/derby-helper.jar (source in helper/src), with the
// bundled Derby client (vendor/derbyclient-10.15.2.0.jar and
// vendor/derbyshared-10.15.2.0.jar, Apache-2.0) and the user's own Java 11
// or later. It speaks JSON lines over stdin and stdout:
//   Studio -> helper: one request line, later {"action":"cancel"} for Stop
//   helper -> Studio: one answer line
// The Java used is the connection's own setting, else JAVA_HOME, else (on
// macOS) /usr/libexec/java_home, else `java` on PATH.
//
// A saved connection looks like:
//   { type: 'derby', name, host, port, database, schema, username, password,
//     create, javaPath, queryTimeout }

const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const DEFAULT_PORT = 1527;
const DEFAULT_USER = 'app';
const MIN_JAVA = 11;
const MAX_ROWS = 10000;
const HELPER_CLASS = 'studio.derby.DerbyHelper';
const HELPER_JARS = [
  path.join(__dirname, 'helper', 'derby-helper.jar'),
  path.join(__dirname, 'vendor', 'derbyclient-10.15.2.0.jar'),
  path.join(__dirname, 'vendor', 'derbyshared-10.15.2.0.jar'),
];
// Small heap and quick start: the helper only moves rows to Studio.
const JAVA_OPTIONS = ['-Xmx256m', '-XX:TieredStopAtLevel=1', '-Djava.awt.headless=true'];
const TEST_TIMEOUT_MS = 60000;
const SCHEMA_TIMEOUT_MS = 180000;
// After Stop, how long the helper may take to end before it is killed.
const KILL_AFTER_MS = 5000;

// The same facts are given to `api.connections.register` in renderer.js.
// There is no dbt adapter for Derby, so there is no dbt profile.
const descriptor = {
  type: 'derby',
  displayName: 'Apache Derby',
  aliases: ['derby', 'javadb', 'apache-derby'],
  capabilities: { dbt: false },
  sql: { rules: { quote: 'double', folding: 'upper', limit: 'fetch' } },
};

const hostOf = (conn) => String(conn.host || '').trim();
const portOf = (conn) => Number(conn.port) || DEFAULT_PORT;
const databaseOf = (conn) => String(conn.database || '').trim();
const userOf = (conn) => String(conn.username || '').trim();
const timeoutOf = (conn) => {
  const seconds = Number(conn.queryTimeout);
  return Number.isInteger(seconds) && seconds > 0 ? seconds : 0;
};

// What the helper is told about the connection.
const toHelperConn = (conn) => ({
  host: hostOf(conn),
  port: portOf(conn),
  database: databaseOf(conn),
  user: userOf(conn),
  password: conn.password || '',
  schema: String(conn.schema || '').trim(),
  create: conn.create === true,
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
  `No Java ${MIN_JAVA} or later was found. The Derby extension runs Derby's own JDBC client with Java: ` +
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
    const child = spawn(java, [...JAVA_OPTIONS, '-cp', HELPER_JARS.join(path.delimiter), HELPER_CLASS], {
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
        finish(reject, new Error(`Derby did not answer within ${Math.round(options.timeoutMs / 1000)} seconds`));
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
          finish(reject, new Error(`The Derby helper answered something that is not JSON: ${stdout.slice(0, 200)}`));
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
      finish(reject, new Error(`The Derby helper ended without an answer (exit code ${code})${detail ? `:\n${detail}` : ''}`));
    });
    child.stdin.on('error', () => {});
    child.stdin.write(`${JSON.stringify(request)}\n`);
  });

// ------------------------------------------------ statements and row cap

// Splits a run into statements at semicolons outside strings, quoted names
// and comments; Derby's JDBC client takes one statement at a time and no
// trailing semicolon.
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
    } else if (c === "'" || c === '"') {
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
    } else if (c === "'" || c === '"') {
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

// Studio's notebooks cap a SELECT with a wrapper:
//   SELECT * FROM (\n<query>\n) AS rs_result LIMIT <n>
// Derby has no LIMIT: the cap becomes FETCH FIRST n ROWS ONLY on the query
// itself (which also keeps its ORDER BY), or on the wrapper when the query
// already has OFFSET or FETCH.
const ROW_CAP_WRAPPER = /^SELECT \* FROM \(\n([\s\S]*)\n\) AS rs_result LIMIT (\d+)$/;

function studioPaging(sql) {
  if (typeof sql !== 'string') return sql;
  const cap = ROW_CAP_WRAPPER.exec(sql);
  if (!cap) return sql;
  const body = cap[1].replace(/[\s;]+$/, '');
  const n = cap[2];
  const words = topLevelWords(body);
  if (words.includes('FETCH') || words.includes('OFFSET')) {
    return `SELECT * FROM (\n${body}\n) AS rs_result FETCH FIRST ${n} ROWS ONLY`;
  }
  // A trailing line comment would swallow the clause, hence the new line.
  return `${body}\nFETCH FIRST ${n} ROWS ONLY`;
}

// ------------------------------------------------------------ the Data tree

// CHAR(3), VARCHAR(20), DECIMAL(8,2), VARCHAR (16) FOR BIT DATA.
const typeLabel = (column) => {
  const name = String(column.typeName || '').trim();
  const size = Number(column.size) || 0;
  if (/^(DECIMAL|NUMERIC)$/i.test(name) && size) return `${name}(${size},${Number(column.digits) || 0})`;
  if (/^(CHAR|VARCHAR|CHARACTER|CHARACTER VARYING)$/i.test(name) && size) return `${name}(${size})`;
  if (/\(\s*\)/.test(name) && size) return name.replace(/\(\s*\)/, `(${size})`);
  return name;
};

// The helper's metadata as Studio's Data tree wants it.
const toTables = (answer) => {
  const key = (schema, table, column) => `${schema}.${table}.${column}`;
  const primary = new Map();
  (answer.primaryKeys || []).forEach((row) => primary.set(key(row.schema, row.table, row.column), Number(row.seq) || 1));
  const foreign = new Map();
  (answer.foreignKeys || []).forEach((row) => {
    const id = key(row.schema, row.table, row.column);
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
        const sequence = primary.get(key(table.schema, table.name, column.name)) || 0;
        return {
          name: column.name,
          typeName: typeLabel(column),
          ordinalPosition: Number(column.position),
          primaryKeySequenceId: sequence,
          columnDisplaySize: Number(column.size) || 0,
          scale: Number(column.digits) || 0,
          precision: /^(DECIMAL|NUMERIC)$/i.test(column.typeName || '') ? Number(column.size) || 0 : 0,
          columnProperties: [],
          autoincrement: column.autoincrement === true,
          primaryKey: sequence > 0,
          nullable: column.nullable !== false,
          foreignKeys: foreign.get(key(table.schema, table.name, column.name)) || [],
        };
      }),
  }));
};

// ------------------------------------------------------- the connector

const validate = async (conn) => {
  if (!hostOf(conn)) throw new Error('Host is required');
  if (conn.port !== undefined && conn.port !== '' && conn.port !== null) {
    const port = Number(conn.port);
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      throw new Error('Port must be a number between 1 and 65535');
    }
  }
  if (!databaseOf(conn)) throw new Error('Database is required: its name (or path) on the server, such as demo');
  if (/[;]/.test(databaseOf(conn)) || /^jdbc:/i.test(databaseOf(conn))) {
    throw new Error('Database is the name only (such as demo): no JDBC URL and no ;attributes');
  }
  if (conn.queryTimeout !== undefined && conn.queryTimeout !== '' && conn.queryTimeout !== null) {
    const seconds = Number(conn.queryTimeout);
    if (!Number.isInteger(seconds) || seconds < 0) throw new Error('Query timeout must be a whole number of seconds (0 for none)');
  }
};

// Errors in words a user can act on.
const messageOf = (text, sql, conn) => {
  const message = String(text || 'Unknown error');
  const hints = [];
  const words = typeof sql === 'string' ? topLevelWords(sql) : [];
  if (/Connection refused/i.test(message)) {
    hints.push('Is the Derby network server running on this host and port, and started with -h 0.0.0.0 (or the host name) for other computers?');
  }
  if (/database .* was not found|database '.*' not found/i.test(message)) {
    hints.push('Check the name (it is relative to the server\'s derby.system.home), or tick "Create the database if it does not exist".');
  }
  if (/42X01|Syntax error/i.test(message) && (words.includes('LIMIT') || /LIMIT/i.test(message))) {
    hints.push('Derby has no LIMIT: use FETCH FIRST n ROWS ONLY (and OFFSET n ROWS).');
  }
  if (/42X01|Syntax error/i.test(message) && words[0] === 'WITH') {
    hints.push('Derby has no WITH (common table expressions): use a subquery or a view.');
  }
  if (/XCL52/.test(message) && conn && timeoutOf(conn)) {
    hints.push(`This connection's query timeout (${timeoutOf(conn)} s) ended it.`);
  }
  return hints.length ? `${message}\n${hints.join('\n')}` : message;
};

const makeConnector = (deps = {}) => {
  const findJava = deps.resolveJava || resolveJava;
  const helper = deps.runHelper || runHelper;

  const call = async (conn, request, options) => {
    const { java } = await findJava(conn);
    return helper(java, { ...request, conn: toHelperConn(conn) }, options);
  };

  // Test Connection: Java 11+ first, then a real sign-in and VALUES 1.
  const test = async (conn) => {
    await validate(conn);
    const answer = await call(conn, { action: 'test' }, { timeoutMs: TEST_TIMEOUT_MS });
    if (!answer.ok) throw new Error(messageOf(answer.error));
    return true;
  };

  const query = async (conn, studioSql, ctx) => {
    try {
      const statements = splitStatements(studioPaging(studioSql));
      if (!statements.length) return { success: true, data: [], fields: [], rowCount: 0 };
      const answer = await call(
        conn,
        { action: 'query', statements, maxRows: MAX_ROWS },
        { onCancelable: ctx && ctx.onCancelable },
      );
      if (!answer.ok) {
        return { success: false, error: answer.error === 'Query cancelled' ? answer.error : messageOf(answer.error, studioSql, conn) };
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
    const answer = await call(conn, { action: 'schema' }, { timeoutMs: SCHEMA_TIMEOUT_MS });
    if (!answer.ok) throw new Error(messageOf(answer.error));
    return { tables: toTables(answer) };
  };

  // The schemas, for the form's picker; read without the saved schema.
  const listSchemas = async (conn) => {
    await validate(conn);
    const answer = await call({ ...conn, schema: '' }, { action: 'schemas' }, { timeoutMs: TEST_TIMEOUT_MS });
    if (!answer.ok) throw new Error(messageOf(answer.error));
    return answer.schemas || [];
  };

  return { validate, test, query, extractSchema, listSchemas };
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

const sameTarget = (a, b) =>
  hostOf(a).toLowerCase() === hostOf(b).toLowerCase() && portOf(a) === portOf(b) && databaseOf(a) === databaseOf(b);

const nameHint = (conn) => {
  const parts = databaseOf(conn).split(/[\\/]/).filter(Boolean);
  return parts.length ? parts[parts.length - 1] : conn.host || conn.name;
};

const agentHint = () =>
  '\n\n## Dialect Specifics\nYou are connected to Apache Derby (Java DB) through its network server. Write Derby SQL: ' +
  'double-quoted identifiers (unquoted names fold to UPPER case), no LIMIT and no TOP: use OFFSET n ROWS FETCH FIRST n ROWS ONLY, ' +
  'VALUES (...) for a query without a table (or FROM SYSIBM.SYSDUMMY1), no WITH/CTEs, window functions limited to ROW_NUMBER() OVER (), ' +
  'GENERATED ALWAYS AS IDENTITY columns, sequences (NEXT VALUE FOR), CAST, CURRENT_DATE, CURRENT_TIMESTAMP, {fn TIMESTAMPDIFF(...)}. ' +
  'The default schema is the user name (APP when signed in as app). The catalog is in SYS (SYS.SYSTABLES, SYS.SYSCOLUMNS, SYS.SYSSCHEMAS). Each run is its own session with auto-commit.';

exports.activate = (api) => {
  const connector = makeConnector();
  // From here on Studio can save, test and query Derby connections and show
  // their tables. No dbt profile and no Rosetta JDBC URL. Removed again
  // when the extension is disabled.
  api.connections.register({
    descriptor,
    validate: connector.validate,
    test: connector.test,
    query: connector.query,
    extractSchema: connector.extractSchema,
    sameTarget,
    nameHint,
    agentHint,
    integrations: {},
  });
  // The form's schema picker. It answers { ok: true, items } or
  // { ok: false, error }.
  api.ipc.handle('derby:list-schemas', async (_event, conn) => {
    try {
      return { ok: true, items: await connector.listSchemas(conn || {}) };
    } catch (error) {
      return { ok: false, error: (error && error.message) || String(error) };
    }
  });
  api.log.info('Apache Derby connections are available');
};

exports.deactivate = () => {
  javaCache.clear();
};

// For the extension's own tests.
exports.internals = {
  descriptor,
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
  messageOf,
  makeConnector,
  uniqueNames,
  sameTarget,
  nameHint,
  agentHint,
  HELPER_JARS,
  HELPER_CLASS,
  JAVA_OPTIONS,
  NO_JAVA,
  MAX_ROWS,
};
