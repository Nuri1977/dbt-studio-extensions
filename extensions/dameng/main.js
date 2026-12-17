// Main-process half of the Dameng DM8 extension: how Studio reaches a
// Dameng DM8 server (port 5236 by default).
//
// DM8 speaks Dameng's own binary protocol. Dameng's Node driver (dmdb on
// npm) is published without a licence, so the extension cannot carry it;
// each request runs a small Java program, helper/dameng-helper.jar (source
// in helper/src), with the user's own Java 11 or later and the Dameng JDBC
// driver jar the user points to (DmJdbcDriver18.jar from a DM8
// installation or from Maven Central). The extension does not carry that
// jar either: its licence is unclear (DM8's software licence forbids
// passing the product on; the Maven Central record names Apache 2.0), so
// the connection's "JDBC driver jar" setting points to the user's copy. The
// helper speaks JSON lines over stdin and stdout:
//   Studio -> helper: one request line, later {"action":"cancel"} for Stop
//   helper -> Studio: one answer line
// The Java used is the connection's own setting, else JAVA_HOME, else (on
// macOS) /usr/libexec/java_home, else `java` on PATH.
//
// A saved connection looks like:
//   { type: 'dameng', name, host, port, username, password, schema,
//     onlySchema, driverJar, javaPath, queryTimeout, properties }

const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const DEFAULT_PORT = 5236;
const DEFAULT_USER = 'SYSDBA';
const MIN_JAVA = 11;
const MAX_ROWS = 10000;
const HELPER_CLASS = 'studio.dameng.DamengHelper';
const HELPER_JAR = path.join(__dirname, 'helper', 'dameng-helper.jar');
const DRIVER_URL = 'https://repo1.maven.org/maven2/com/dameng/DmJdbcDriver18/';
// Small heap and quick start: the helper only moves rows to Studio.
const JAVA_OPTIONS = ['-Xmx256m', '-XX:TieredStopAtLevel=1', '-Djava.awt.headless=true'];
const TEST_TIMEOUT_MS = 60000;
const SCHEMA_TIMEOUT_MS = 180000;
// After Stop, how long the helper may take to end before it is killed.
const KILL_AFTER_MS = 5000;

// The same facts are given to `api.connections.register` in renderer.js.
// The only dbt adapter for DM8 (dbt-dameng 1.4.5) needs dbt Core 1.4, so
// there is no dbt profile.
const descriptor = {
  type: 'dameng',
  displayName: 'Dameng DM8',
  aliases: ['dameng', 'dm8', 'dm', 'dmdb', 'dameng-dm8'],
  capabilities: { dbt: false },
  // DM8 keeps unquoted names in upper case; "double quotes" keep the case.
  // It takes a trailing LIMIT n (and TOP n, and ROWNUM).
  sql: { rules: { quote: 'double', folding: 'upper', limit: 'limit' } },
};

const hostOf = (conn) => String(conn.host || '').trim();
const portOf = (conn) => Number(conn.port) || DEFAULT_PORT;
const schemaOf = (conn) => String(conn.schema || '').trim();
const userOf = (conn) => String(conn.username || '').trim();
const driverJarOf = (conn) => String(conn.driverJar || '').trim();
const timeoutOf = (conn) => {
  const seconds = Number(conn.queryTimeout);
  return Number.isInteger(seconds) && seconds > 0 ? seconds : 0;
};
// Only the connection's schema in the Data tree (when one is set).
const onlySchemaOf = (conn) => conn.onlySchema === true && Boolean(schemaOf(conn));

// "compatibleMode=oracle; socketTimeout=0" as a list of KEY=VALUE.
const propertiesOf = (conn) =>
  String(conn.properties || '')
    .split(/[;\n]/)
    .map((part) => part.trim())
    .filter(Boolean);

// What the helper is told about the connection.
const toHelperConn = (conn) => ({
  host: hostOf(conn),
  port: portOf(conn),
  user: userOf(conn),
  password: conn.password || '',
  schema: schemaOf(conn),
  onlySchema: onlySchemaOf(conn),
  properties: propertiesOf(conn).join(';'),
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
  `No Java ${MIN_JAVA} or later was found. The Dameng DM8 extension runs the Dameng JDBC driver with Java: ` +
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
  'Set "JDBC driver jar" (Advanced settings) to the Dameng JDBC driver: DmJdbcDriver18.jar from the drivers/jdbc ' +
  `folder of a DM8 installation, or DmJdbcDriver18-<version>.jar from Maven Central (${DRIVER_URL}). ` +
  'The extension does not include it because of its licence.';

// Checks the jar setting: given, a .jar, and there. Answers the full path.
const checkDriverJar = (conn, deps = {}) => {
  const exists = deps.exists || ((file) => fs.existsSync(file) && fs.statSync(file).isFile());
  const jar = driverJarOf(conn);
  if (!jar) throw new Error(NO_DRIVER);
  if (!/\.jar$/i.test(jar)) throw new Error(`"JDBC driver jar" must be a .jar file (such as DmJdbcDriver18.jar): ${jar}`);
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
        finish(reject, new Error(`DM8 did not answer within ${Math.round(options.timeoutMs / 1000)} seconds`));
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
          finish(reject, new Error(`The Dameng helper answered something that is not JSON: ${stdout.slice(0, 200)}`));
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
      finish(reject, new Error(`The Dameng helper ended without an answer (exit code ${code})${detail ? `:\n${detail}` : ''}`));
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

// Without comments, for looking at how a statement starts.
const stripComments = (sql) => String(sql || '').replace(/--[^\n]*|\/\*[\s\S]*?\*\//g, ' ');

// A DM PL/SQL block (an anonymous BEGIN or DECLARE block, or a stored
// procedure, function, trigger, package, type or class) holds semicolons of
// its own and is sent whole.
const BLOCK_START = /^\s*(BEGIN\b|DECLARE\b|CREATE\s+(OR\s+REPLACE\s+)?(EDITIONABLE\s+|NONEDITIONABLE\s+)?(PROCEDURE|FUNCTION|TRIGGER|PACKAGE|TYPE|CLASS|JAVA)\b)/i;
const isBlock = (sql) => BLOCK_START.test(stripComments(sql));

// Splits at semicolons outside strings, quoted names and comments. A
// statement that starts a PL/SQL block takes the rest of the text.
const splitAtSemicolons = (text) => {
  const statements = [];
  let start = 0;
  let i = 0;
  const startsBlock = () => isBlock(text.slice(start, i + 1));
  while (i < text.length) {
    const c = text[i];
    if (c === '-' && text[i + 1] === '-') {
      const end = text.indexOf('\n', i);
      i = end < 0 ? text.length : end;
    } else if (c === '/' && text[i + 1] === '*') {
      const end = text.indexOf('*/', i + 2);
      i = end < 0 ? text.length : end + 2;
    } else if (c === "'" || c === '"') {
      i = skipQuoted(text, i, c);
    } else if (c === ';') {
      if (startsBlock()) break;
      statements.push(text.slice(start, i));
      start = i + 1;
      i += 1;
    } else {
      i += 1;
    }
  }
  statements.push(text.slice(start));
  return statements;
};

// Splits a run into statements, the way DM's own disql does: a line holding
// only "/" ends a statement or block; otherwise statements end at
// semicolons, except in a PL/SQL block, which is sent whole to the next "/"
// line or the end (its last END; included). The driver takes one statement
// at a time.
const splitStatements = (sql) => {
  const text = String(sql || '');
  const statements = [];
  text.split(/^[ \t]*\/[ \t]*$/m).forEach((chunk) => statements.push(...splitAtSemicolons(chunk)));
  // A piece of only whitespace and comments is no statement.
  return statements
    .map((statement) => statement.trim())
    .map((statement) => (isBlock(statement) ? statement : statement.replace(/;\s*$/, '').trim()))
    .filter((statement) => stripComments(statement).trim());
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
      while (j < text.length && /[A-Za-z0-9_$#]/.test(text[j])) j += 1;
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
// DM8 would run it, but a derived table cannot hold every statement (a
// PL/SQL block, CALL, a WITH FUNCTION), so the query runs as typed and the
// cap is the driver's row limit (Statement.setMaxRows). Answers
// { sql, maxRows }.
const ROW_CAP_WRAPPER = /^SELECT \* FROM \(\n([\s\S]*)\n\) AS rs_result LIMIT (\d+)$/;

function studioPaging(sql) {
  if (typeof sql !== 'string') return { sql, maxRows: MAX_ROWS };
  const cap = ROW_CAP_WRAPPER.exec(sql);
  if (!cap) return { sql, maxRows: MAX_ROWS };
  const body = cap[1].replace(/[\s;]+$/, '');
  return { sql: body, maxRows: Math.max(1, Math.min(Number(cap[2]) || MAX_ROWS, MAX_ROWS)) };
}

// ------------------------------------------------------------ the Data tree

const NUMERIC_TYPES = /^(DECIMAL|DEC|NUMERIC|NUMBER)$/i;
const SIZED_TYPES = /^(CHAR|CHARACTER|VARCHAR|VARCHAR2|NCHAR|NVARCHAR|NVARCHAR2|BINARY|VARBINARY|RAW)$/i;

// VARCHAR(20), DECIMAL(10,2), CHAR(3), TIMESTAMP, INT.
const typeLabel = (column) => {
  const name = String(column.typeName || '').trim();
  const precision = Number(column.precision) || 0;
  const length = Number(column.length) || 0;
  if (NUMERIC_TYPES.test(name) && precision) return `${name}(${precision},${Number(column.scale) || 0})`;
  if (SIZED_TYPES.test(name) && length) return `${name}(${length})`;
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
        const numeric = NUMERIC_TYPES.test(column.typeName || '');
        return {
          name: column.name,
          typeName: typeLabel(column),
          ordinalPosition: Number(column.position),
          primaryKeySequenceId: sequence,
          columnDisplaySize: numeric ? Number(column.precision) || 0 : Number(column.length) || 0,
          scale: Number(column.scale) || 0,
          precision: numeric ? Number(column.precision) || 0 : 0,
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
  if (/^jdbc:/i.test(hostOf(conn)) || /[/\s?;]/.test(hostOf(conn))) {
    throw new Error('Host is the server name or address only (such as localhost): no JDBC URL, no port, no settings');
  }
  if (conn.port !== undefined && conn.port !== '' && conn.port !== null) {
    const port = Number(conn.port);
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      throw new Error('Port must be a number between 1 and 65535');
    }
  }
  if (/[";]/.test(schemaOf(conn))) {
    throw new Error('Schema is the name only, as DM8 stores it (such as DEMO): no quotes, no ;');
  }
  const bad = propertiesOf(conn).find((part) => !/^[A-Za-z_][A-Za-z0-9_.]*\s*=\s*[^=]*$/.test(part));
  if (bad) throw new Error(`Connection properties are KEY=VALUE pairs separated by ";" (such as compatibleMode=oracle): "${bad}"`);
  if (conn.queryTimeout !== undefined && conn.queryTimeout !== '' && conn.queryTimeout !== null) {
    const seconds = Number(conn.queryTimeout);
    if (!Number.isInteger(seconds) || seconds < 0) throw new Error('Query timeout must be a whole number of seconds (0 for none)');
  }
};

// The DM error code in a message: "... [DM error -2106]".
const codeOf = (message) => {
  const match = /\[DM error (-?\d+)\]/.exec(String(message || ''));
  return match ? Number(match[1]) : null;
};

// A "quoted" name with a lower-case letter: DM8 keeps its case exactly.
const hasQuotedLowerCase = (sql) => /"[^"]*[a-z][^"]*"/.test(String(sql || '').replace(/'(?:[^']|'')*'/g, "''"));

// Errors in words a user can act on.
const messageOf = (text, sql, conn) => {
  const message = String(text || 'Unknown error');
  const hints = [];
  const code = codeOf(message);
  if (code === 6001 || /Connection refused|connect timed out|UnknownHost|Network error/i.test(message)) {
    hints.push('Is the DM8 server running, and is this its port (PORT_NUM in dm.ini, 5236 by default)?');
  }
  if (code === -2501 || /Invalid username or password/i.test(message)) {
    hints.push('Check the user and password (DM8\'s administrator is SYSDBA; user names are upper case). After several wrong passwords DM8 locks the user for a while.');
  }
  if (code === -2504 || /locked/i.test(message)) {
    hints.push('DM8 locked this user after too many wrong passwords: wait (FAILED_LOGIN_ATTEMPTS and PASSWORD_LOCK_TIME of its profile), or have an administrator run ALTER USER ... ACCOUNT UNLOCK.');
  }
  if (code === -2103 || /Invalid schema name/i.test(message)) {
    hints.push('Check the schema: "List schemas" shows the schemas you can see. Unquoted names are upper case in DM8 (DEMO, not demo).');
  }
  if ((code === -2106 || code === -2111) && hasQuotedLowerCase(sql)) {
    hints.push('A "quoted" name keeps its case exactly: DM8 stores unquoted names in upper case, so "flights" is not FLIGHTS.');
  } else if (code === -2106 && conn) {
    hints.push(
      schemaOf(conn)
        ? `Tables of other schemas are SCHEMA.TABLE (this connection's schema is ${schemaOf(conn)}).`
        : "Tables of other schemas are SCHEMA.TABLE; without a schema in the connection, it is the user's own schema.",
    );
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
  // sign-in (into the schema, when one is set) and a look at V$VERSION.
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

  // The schemas the user can see, for the form's picker (signed in without
  // a schema, so the saved one need not exist yet).
  const listSchemas = async (conn) => {
    await validate({ ...conn, schema: '' });
    const answer = await call({ ...conn, schema: '', onlySchema: false }, { action: 'schemas' }, { timeoutMs: TEST_TIMEOUT_MS });
    if (!answer.ok) throw new Error(messageOf(answer.error, null, conn));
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

// One DM8 instance is one database, so the server and the schema name it.
const sameTarget = (a, b) =>
  hostOf(a).toLowerCase() === hostOf(b).toLowerCase() && portOf(a) === portOf(b) && schemaOf(a) === schemaOf(b);

const nameHint = (conn) => schemaOf(conn) || conn.host || conn.name;

const agentHint = () =>
  '\n\n## Dialect Specifics\nYou are connected to Dameng DM8. Write DM SQL (close to Oracle SQL): unquoted names are stored in UPPER case and ' +
  '"double quotes" keep a name\'s case exactly; single quotes for strings. One DM8 instance is one database; tables are SCHEMA.TABLE ' +
  "(the Data tree's schema), and unqualified names are the connection's schema. " +
  'Row limits: a trailing LIMIT n or LIMIT m, n (also TOP n, ROWNUM <= n, and OFFSET m ROWS FETCH NEXT n ROWS ONLY). ' +
  'Types: INT, BIGINT, DECIMAL(p,s)/NUMBER(p,s), VARCHAR(n)/VARCHAR2(n), CHAR(n), TEXT/CLOB, BLOB/IMAGE, DATE, TIME, TIMESTAMP, BIT, ' +
  'IDENTITY(1,1) for auto-numbered columns. Dates: SYSDATE, CURRENT_DATE, ADD_MONTHS, TRUNC, TO_CHAR, TO_DATE, DATEDIFF. ' +
  'Functions: NVL, DECODE, SUBSTR, INSTR, LISTAGG, CONCAT and ||. SELECT without a table uses FROM DUAL. ' +
  'The dictionary is Oracle-style: ALL_TABLES, ALL_VIEWS, ALL_TAB_COLUMNS, ALL_CONSTRAINTS, ALL_OBJECTS; the server version is in V$VERSION. ' +
  'Each run is its own session with auto-commit; PL/SQL blocks (BEGIN ... END;) run whole, and a line holding only / ends a statement.';

exports.activate = (api) => {
  const connector = makeConnector();
  // From here on Studio can save, test and query DM8 connections and show
  // their tables. No dbt profile and no Rosetta JDBC URL. Removed again when
  // the extension is disabled.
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
  api.ipc.handle('dameng:list-schemas', async (_event, conn) => {
    try {
      return { ok: true, items: await connector.listSchemas(conn || {}) };
    } catch (error) {
      return { ok: false, error: (error && error.message) || String(error) };
    }
  });
  api.log.info('Dameng DM8 connections are available');
};

exports.deactivate = () => {
  javaCache.clear();
};

// For the extension's own tests.
exports.internals = {
  descriptor,
  toHelperConn,
  propertiesOf,
  javaVersionOf,
  javaCandidates,
  resolveJava,
  javaCache,
  checkDriverJar,
  classPathOf,
  runHelper,
  splitStatements,
  isBlock,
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
