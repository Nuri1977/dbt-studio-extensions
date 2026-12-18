// Main-process half of the GBase 8s extension: how Studio reaches a GBase
// 8s server through its SQLI listener (onsoctcp, port 9088 by default).
//
// GBase 8s is a database that grew out of IBM Informix (an Informix fork),
// and it speaks SQLI, a binary protocol with no client for Node. So each
// request runs a small Java program, helper/gbase8s-helper.jar (source in
// helper/src), with the user's own Java 11 or later and the GBase 8s JDBC
// driver jar the user downloaded (com.gbasedbt:jdbc on Maven Central). The
// extension does not carry that jar: it is published under the "GBase
// LICENSE AGREEMENT", which does not clearly allow passing it on, so the
// connection's "JDBC driver jar" setting points to the user's copy. The
// helper speaks JSON lines over stdin and stdout:
//   Studio -> helper: one request line, later {"action":"cancel"} for Stop
//   helper -> Studio: one answer line
// The Java used is the connection's own setting, else JAVA_HOME, else (on
// macOS) /usr/libexec/java_home, else `java` on PATH.
//
// A saved connection looks like:
//   { type: 'gbase8s', name, host, port, database, server, username,
//     password, sqlMode, delimident, driverJar, javaPath, queryTimeout,
//     properties }

const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const DEFAULT_PORT = 9088;
const DEFAULT_USER = 'gbasedbt';
const MIN_JAVA = 11;
const MAX_ROWS = 10000;
const HELPER_CLASS = 'studio.gbase8s.GBase8sHelper';
const HELPER_JAR = path.join(__dirname, 'helper', 'gbase8s-helper.jar');
const DRIVER_URL = 'https://repo1.maven.org/maven2/com/gbasedbt/jdbc/';
// Small heap and quick start: the helper only moves rows to Studio.
const JAVA_OPTIONS = ['-Xmx256m', '-XX:TieredStopAtLevel=1', '-Djava.awt.headless=true'];
const TEST_TIMEOUT_MS = 60000;
const SCHEMA_TIMEOUT_MS = 180000;
// After Stop, how long the helper may take to end before it is killed.
const KILL_AFTER_MS = 5000;

// The same facts are given to `api.connections.register` in renderer.js.
// There is no dbt adapter for GBase 8s, so there is no dbt profile.
const descriptor = {
  type: 'gbase8s',
  displayName: 'GBase 8s',
  aliases: ['gbase8s', 'gbase-8s', 'gbase', 'gbasedbt'],
  capabilities: { dbt: false },
  // GBase 8s keeps names in lower case; "double quotes" name things when
  // DELIMIDENT is on (the default here). Its GBase SQL mode takes a
  // trailing LIMIT n (and FIRST n, TOP n).
  sql: { rules: { quote: 'double', folding: 'lower', limit: 'limit' } },
};

// The SQL modes of a GBase 8s session (SQLMODE in the JDBC URL). gbase is
// the server's own, Informix-style SQL; oracle and mysql take those
// dialects' syntax. The driver's own default (no SQLMODE) refused
// Informix-style DATETIME YEAR TO SECOND and database:table names in tests,
// so the extension always sets one: gbase unless the form says otherwise.
const SQL_MODES = ['gbase', 'oracle', 'mysql'];
const DEFAULT_SQL_MODE = 'gbase';

const hostOf = (conn) => String(conn.host || '').trim();
const portOf = (conn) => Number(conn.port) || DEFAULT_PORT;
const databaseOf = (conn) => String(conn.database || '').trim();
const serverOf = (conn) => String(conn.server || '').trim();
const userOf = (conn) => String(conn.username || '').trim();
const driverJarOf = (conn) => String(conn.driverJar || '').trim();
const sqlModeOf = (conn) => {
  const mode = String(conn.sqlMode || '').trim().toLowerCase();
  return SQL_MODES.includes(mode) ? mode : DEFAULT_SQL_MODE;
};
const timeoutOf = (conn) => {
  const seconds = Number(conn.queryTimeout);
  return Number.isInteger(seconds) && seconds > 0 ? seconds : 0;
};
// DELIMIDENT=y unless switched off.
const delimidentOf = (conn) => conn.delimident !== false;

// "DB_LOCALE=zh_CN.utf8; CLIENT_LOCALE=zh_CN.utf8" as a list of KEY=VALUE.
const propertiesOf = (conn) =>
  String(conn.properties || '')
    .split(/[;\n]/)
    .map((part) => part.trim())
    .filter(Boolean);

// What the helper is told about the connection. DELIMIDENT and SQLMODE
// come from their own form fields, so the same keys in "Connection
// properties" are dropped.
const toHelperConn = (conn) => {
  const properties = propertiesOf(conn).filter((part) => !/^(DELIMIDENT|SQLMODE)\s*=/i.test(part));
  if (delimidentOf(conn)) properties.unshift('DELIMIDENT=y');
  properties.unshift(`SQLMODE=${sqlModeOf(conn)}`);
  return {
    host: hostOf(conn),
    port: portOf(conn),
    database: databaseOf(conn),
    server: serverOf(conn),
    user: userOf(conn),
    password: conn.password || '',
    properties: properties.join(';'),
    queryTimeout: timeoutOf(conn),
  };
};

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
  `No Java ${MIN_JAVA} or later was found. The GBase 8s extension runs the GBase 8s JDBC driver with Java: ` +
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

// ------------------------------------------------------- the driver jar

const NO_DRIVER =
  'Set "JDBC driver jar" (Advanced settings) to the GBase 8s JDBC driver you downloaded: ' +
  `jdbc-<version>.jar from Maven Central (${DRIVER_URL}, group com.gbasedbt, artifact jdbc). ` +
  'The extension does not include it because of its licence.';

// Checks the jar setting: given, a .jar, and there. Answers the full path.
const checkDriverJar = (conn, deps = {}) => {
  const exists = deps.exists || ((file) => fs.existsSync(file) && fs.statSync(file).isFile());
  const jar = driverJarOf(conn);
  if (!jar) throw new Error(NO_DRIVER);
  if (!/\.jar$/i.test(jar)) throw new Error(`"JDBC driver jar" must be a .jar file (such as jdbc-3.6.5.218_nobson.jar): ${jar}`);
  if (!exists(jar)) throw new Error(`The JDBC driver jar was not found: ${jar}\n${NO_DRIVER}`);
  return path.resolve(jar);
};

const classPathOf = (driverJar) => [HELPER_JAR, driverJar].join(path.delimiter);

// ------------------------------------------------------------ the helper

// Runs one request through the helper. Resolves with its answer
// ({ ok, ... }). `onCancelable` gets the function that stops it: the
// helper is told to cancel, answers "Query cancelled" and ends, which
// closes its connection (the server then ends the statement); it is killed
// if it has not ended a few seconds later.
const runHelper = (java, classPath, request, options = {}) =>
  new Promise((resolve, reject) => {
    const child = spawn(java, [...JAVA_OPTIONS, '-cp', classPath, HELPER_CLASS], {
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
      shell: false,
    });
    let stdout = '';
    let stderr = '';
    let settled = false;
    let timer = null;
    let killer = null;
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
        finish(reject, new Error(`GBase 8s did not answer within ${Math.round(options.timeoutMs / 1000)} seconds`));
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
        killer = setTimeout(() => {
          child.kill();
          finish(resolve, { ok: false, error: 'Query cancelled' });
        }, options.killAfterMs || KILL_AFTER_MS);
        if (killer.unref) killer.unref();
      });
    }
    child.stdout.on('data', (chunk) => {
      stdout += chunk;
      const end = stdout.indexOf('\n');
      if (end >= 0) {
        try {
          finish(resolve, JSON.parse(stdout.slice(0, end)));
        } catch {
          finish(reject, new Error(`The GBase 8s helper answered something that is not JSON: ${stdout.slice(0, 200)}`));
        }
      }
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk;
    });
    child.on('error', (error) => finish(reject, new Error(`Could not start Java (${java}): ${error.message}`)));
    child.on('close', (code) => {
      if (killer) clearTimeout(killer);
      // Java's own notices (such as "Picked up JAVA_TOOL_OPTIONS") are not
      // the reason.
      const detail = stderr
        .split('\n')
        .filter((line) => line.trim() && !/^Picked up /.test(line))
        .slice(0, 12)
        .join('\n');
      finish(reject, new Error(`The GBase 8s helper ended without an answer (exit code ${code})${detail ? `:\n${detail}` : ''}`));
    });
    child.stdin.on('error', () => {});
    child.stdin.write(`${JSON.stringify(request)}\n`);
  });

// ------------------------------------------------ statements and row cap

// Skips a quoted run starting at i (quote char q, doubled to escape);
// answers the index after it.
const skipQuoted = (text, i, q) => {
  let j = i + 1;
  while (j < text.length) {
    if (text[j] === q) {
      if (text[j + 1] === q) {
        j += 2;
        continue;
      }
      break;
    }
    j += 1;
  }
  return j + 1;
};

// Splits a run into statements at semicolons outside strings, quoted names
// and comments (GBase 8s, like Informix, has three kinds: -- to the end of
// the line, /* ... */ and { ... }). The driver takes one statement at a
// time.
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
    } else if (c === '{') {
      const end = text.indexOf('}', i + 1);
      i = end < 0 ? text.length : end + 1;
    } else if (c === "'" || c === '"') {
      i = skipQuoted(text, i, c);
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
    .filter((statement) => statement.replace(/--[^\n]*|\/\*[\s\S]*?\*\/|\{[^}]*\}/g, '').trim());
};

// The words of `sql` outside parentheses, strings and comments, upper case.
function topLevelWords(sql) {
  const words = [];
  let depth = 0;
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
    } else if (c === '{') {
      const end = text.indexOf('}', i + 1);
      i = end < 0 ? text.length : end + 1;
    } else if (c === "'" || c === '"') {
      i = skipQuoted(text, i, c);
    } else if (c === '(') {
      depth += 1;
      i += 1;
    } else if (c === ')') {
      depth -= 1;
      i += 1;
    } else if (/[A-Za-z_]/.test(c)) {
      let j = i;
      while (j < text.length && /[A-Za-z0-9_$]/.test(text[j])) j += 1;
      if (depth === 0) words.push(text.slice(i, j).toUpperCase());
      i = j;
    } else {
      i += 1;
    }
  }
  return words;
}

// Studio's notebooks cap a SELECT with a wrapper:
//   SELECT * FROM (\n<query>\n) AS rs_result LIMIT <n>
// Not every SQL mode takes a trailing LIMIT the same way, and a derived
// table cannot hold every statement (WITH, EXECUTE FUNCTION). So the query
// runs as typed and the cap is the driver's row limit
// (Statement.setMaxRows), which every mode honours. Answers { sql, maxRows }.
const ROW_CAP_WRAPPER = /^SELECT \* FROM \(\n([\s\S]*)\n\) AS rs_result LIMIT (\d+)$/;

function studioPaging(sql) {
  if (typeof sql !== 'string') return { sql, maxRows: MAX_ROWS };
  const cap = ROW_CAP_WRAPPER.exec(sql);
  if (!cap) return { sql, maxRows: MAX_ROWS };
  const body = cap[1].replace(/[\s;]+$/, '');
  return { sql: body, maxRows: Math.max(1, Math.min(Number(cap[2]) || MAX_ROWS, MAX_ROWS)) };
}

// ------------------------------------------------------------ the Data tree

// varchar(20), decimal(10,2), char(3), lvarchar(200), money(8,2).
const typeLabel = (column) => {
  const name = String(column.typeName || '').trim();
  const size = Number(column.size) || 0;
  if (/^(decimal|numeric|money)$/i.test(name) && size) return `${name}(${size},${Number(column.digits) || 0})`;
  if (/^(char|nchar|varchar|nvarchar|lvarchar|character|character varying)$/i.test(name) && size) return `${name}(${size})`;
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
          precision: /^(decimal|numeric|money)$/i.test(column.typeName || '') ? Number(column.size) || 0 : 0,
          columnProperties: [],
          autoincrement: column.autoincrement === true,
          primaryKey: sequence > 0,
          nullable: column.nullable !== false,
          foreignKeys: foreign.get(key(table.schema, table.name, column.name)) || [],
        };
      }),
  }));
};

// ------------------------------------------------------------ connector

const validate = async (conn) => {
  if (!hostOf(conn)) throw new Error('Host is required');
  if (conn.port !== undefined && conn.port !== '' && conn.port !== null) {
    const port = Number(conn.port);
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      throw new Error('Port must be a number between 1 and 65535');
    }
  }
  if (!databaseOf(conn)) throw new Error('Database is required: its name on the server, such as demo');
  if (/[:;@/\s]/.test(databaseOf(conn)) || /^jdbc:/i.test(databaseOf(conn))) {
    throw new Error('Database is the name only (such as demo): no JDBC URL, no @server and no :settings');
  }
  if (serverOf(conn) && !/^[A-Za-z0-9_.-]+$/.test(serverOf(conn))) {
    throw new Error('Server name is the GBASEDBTSERVER name (such as gbase01): letters, digits, _ . -');
  }
  if (conn.sqlMode && !SQL_MODES.includes(String(conn.sqlMode).trim().toLowerCase())) {
    throw new Error(`SQL mode is one of ${SQL_MODES.join(', ')}`);
  }
  const bad = propertiesOf(conn).find((part) => !/^[A-Za-z_][A-Za-z0-9_.]*\s*=\s*[^=]*$/.test(part));
  if (bad) throw new Error(`Connection properties are KEY=VALUE pairs separated by ";" (such as DB_LOCALE=zh_CN.utf8): "${bad}"`);
  if (conn.queryTimeout !== undefined && conn.queryTimeout !== '' && conn.queryTimeout !== null) {
    const seconds = Number(conn.queryTimeout);
    if (!Number.isInteger(seconds) || seconds < 0) throw new Error('Query timeout must be a whole number of seconds (0 for none)');
  }
};

// The GBase 8s error code in a message: "... [GBase error -329]".
const codeOf = (message) => {
  const match = /\[GBase error (-?\d+)\]/.exec(String(message || ''));
  return match ? Number(match[1]) : null;
};

// Errors in words a user can act on.
const messageOf = (text, sql, conn) => {
  const message = String(text || 'Unknown error');
  const hints = [];
  const words = typeof sql === 'string' ? topLevelWords(sql) : [];
  const code = codeOf(message);
  if (/Connection refused|connect timed out|UnknownHost/i.test(message)) {
    hints.push('Is the GBase 8s server running, and is this the port of its SQLI listener (onsoctcp in sqlhosts, 9088 by default)?');
  }
  if (code === -329 || /Database (\(.*\) )?not found/i.test(message)) {
    hints.push('Check the database name: "List databases" shows the databases of this server.');
  }
  if (code === -951 || /Incorrect password or user/i.test(message)) {
    hints.push('Check the user and password: GBase 8s signs users in with the server\'s operating system users (such as gbasedbt) or its internal users.');
  }
  if (/GBASEDBTSERVER does not match/i.test(message)) {
    hints.push('Leave "Server name" empty, or set it to the DBSERVERNAME (or an alias) of the listener on this port.');
  }
  if (/locale|23101|23197|GLS/i.test(message)) {
    hints.push('Set the database\'s locale under Advanced settings, Connection properties, such as DB_LOCALE=zh_CN.utf8;CLIENT_LOCALE=zh_CN.utf8.');
  }
  if (code === -201 && conn && sqlModeOf(conn) !== 'gbase' && words.length) {
    hints.push(`This connection runs in the ${sqlModeOf(conn)} SQL mode, which refuses GBase (Informix-style) syntax such as DATETIME YEAR TO SECOND or database:table: set "SQL mode" to GBase for it.`);
  }
  if ((code === -217 || code === -206) && /"/.test(String(sql || '')) && conn && !delimidentOf(conn)) {
    hints.push('Double quotes make a string while DELIMIDENT is off: switch "Double quotes name tables and columns" on, or use single quotes for strings.');
  }
  if (/^Query timeout:/.test(message) && conn && timeoutOf(conn)) {
    hints.push(`This connection's query timeout (${timeoutOf(conn)} s) ended it: raise it under Advanced settings, or leave it empty for none.`);
  }
  if (/is not in the jar set as "JDBC driver jar"|NoClassDefFound|ClassNotFound/i.test(message)) {
    hints.push(NO_DRIVER);
  }
  return hints.length ? `${message}\n${hints.join('\n')}` : message;
};

const makeConnector = (deps = {}) => {
  const findJava = deps.resolveJava || resolveJava;
  const helper = deps.runHelper || runHelper;
  const findDriver = deps.checkDriverJar || checkDriverJar;

  const call = async (conn, request, options) => {
    const driverJar = findDriver(conn);
    const { java } = await findJava(conn);
    return helper(java, classPathOf(driverJar), { ...request, conn: toHelperConn(conn) }, options);
  };

  // Test Connection: the driver jar and Java 11+ first, then a real
  // sign-in and SELECT DBINFO('version', 'full').
  const test = async (conn) => {
    await validate(conn);
    const answer = await call(conn, { action: 'test' }, { timeoutMs: TEST_TIMEOUT_MS });
    if (!answer.ok) throw new Error(messageOf(answer.error, null, conn));
    return true;
  };

  const query = async (conn, studioSql, ctx) => {
    try {
      const paged = studioPaging(studioSql);
      const statements = splitStatements(paged.sql);
      if (!statements.length) return { success: true, data: [], fields: [], rowCount: 0 };
      const answer = await call(
        conn,
        { action: 'query', statements, maxRows: paged.maxRows },
        { onCancelable: ctx && ctx.onCancelable },
      );
      if (!answer.ok) {
        return { success: false, error: answer.error === 'Query cancelled' ? answer.error : messageOf(answer.error, paged.sql, conn) };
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
    if (!answer.ok) throw new Error(messageOf(answer.error, null, conn));
    return { tables: toTables(answer) };
  };

  // The server's databases, for the form's picker (read from sysmaster, so
  // the saved database need not exist yet).
  const listDatabases = async (conn) => {
    await validate({ ...conn, database: conn.database || 'sysmaster' });
    const answer = await call(conn, { action: 'databases' }, { timeoutMs: TEST_TIMEOUT_MS });
    if (!answer.ok) throw new Error(messageOf(answer.error, null, conn));
    return answer.databases || [];
  };

  return { validate, test, query, extractSchema, listDatabases };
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

const nameHint = (conn) => databaseOf(conn) || conn.host || conn.name;

const agentHint = () =>
  '\n\n## Dialect Specifics\nYou are connected to GBase 8s, a database that grew out of IBM Informix, in its GBase SQL mode (the default; a connection may be set to the oracle or mysql mode instead). ' +
  'Write GBase 8s (Informix-style) SQL: names are stored in lower case; ' +
  'tables are owner.table (the owner is the Data tree\'s schema); single quotes for strings ("double quotes" name tables and columns here, DELIMIDENT is on). ' +
  'Row limits: SELECT FIRST n ..., SELECT SKIP m FIRST n ..., SELECT TOP n ... or a trailing LIMIT n. ' +
  'Types: SERIAL/SERIAL8/BIGSERIAL, INT8/BIGINT, DECIMAL(p,s), MONEY, DATE, DATETIME YEAR TO SECOND, INTERVAL DAY TO SECOND, LVARCHAR, BOOLEAN (\'t\'/\'f\'), TEXT/BYTE, CLOB/BLOB. ' +
  'Dates: TODAY, CURRENT YEAR TO SECOND, MDY(m,d,y), EXTEND(), date arithmetic with INTERVAL. Functions: NVL, DECODE, TRIM, SUBSTR, TO_CHAR, TO_DATE. ' +
  'The catalog is systables (user tables come after the \' VERSION\' row, tabid 1000 and up on 8.8), syscolumns, sysindexes, sysconstraints; sysmaster:sysdatabases lists databases; dual is a one-row table. ' +
  'Another database on the same server is database:owner.table. Each run is its own session with auto-commit.';

exports.activate = (api) => {
  const connector = makeConnector();
  // From here on Studio can save, test and query GBase 8s connections and
  // show their tables. No dbt profile and no Rosetta JDBC URL. Removed again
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
  // The form's database picker. It answers { ok: true, items } or
  // { ok: false, error }.
  api.ipc.handle('gbase8s:list-databases', async (_event, conn) => {
    try {
      return { ok: true, items: await connector.listDatabases(conn || {}) };
    } catch (error) {
      return { ok: false, error: (error && error.message) || String(error) };
    }
  });
  api.log.info('GBase 8s connections are available');
};

exports.deactivate = () => {
  javaCache.clear();
};

// For the extension's own tests.
exports.internals = {
  descriptor,
  toHelperConn,
  propertiesOf,
  sqlModeOf,
  SQL_MODES,
  javaVersionOf,
  javaCandidates,
  resolveJava,
  javaCache,
  checkDriverJar,
  classPathOf,
  runHelper,
  splitStatements,
  topLevelWords,
  studioPaging,
  typeLabel,
  toTables,
  validate,
  codeOf,
  messageOf,
  makeConnector,
  uniqueNames,
  sameTarget,
  nameHint,
  agentHint,
  HELPER_JAR,
  HELPER_CLASS,
  JAVA_OPTIONS,
  NO_JAVA,
  NO_DRIVER,
  MAX_ROWS,
};
