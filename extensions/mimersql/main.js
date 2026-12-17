// Main-process half of the Mimer SQL extension: how Studio reaches a Mimer
// SQL server (TCP port 1360 by default).
//
// Mimer SQL's server speaks its own network protocol, which only Mimer's own
// client libraries speak: the Mimer JDBC driver (pure Java) and the native
// Mimer SQL C API. There is no client for Node that does not need a native
// Mimer installation. So each request runs a small Java program,
// helper/mimersql-helper.jar (source in helper/src), with the user's own
// Java 11 or later and the Mimer JDBC driver jar. The driver is NOT inside
// the extension: Mimer's licence does not allow it to be passed on. The user
// downloads it (Maven Central, com.mimer.jdbc:mimjdbc) and points the
// connection's "JDBC driver jar" setting at it; a Mimer SQL installation on
// Linux has it at /usr/lib64/mimjdbc3.jar, which is used when the setting is
// empty. The helper speaks JSON lines over stdin and stdout:
//   Studio -> helper: one request line, later {"action":"cancel"} for Stop
//   helper -> Studio: one answer line
// The Java used is the connection's own setting, else JAVA_HOME, else (on
// macOS) /usr/libexec/java_home, else `java` on PATH.
//
// A saved connection looks like:
//   { type: 'mimersql', name, host, port, database, schema, username,
//     password, driverJar, javaPath, queryTimeout }

const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const DEFAULT_PORT = 1360;
const MIN_JAVA = 11;
const MAX_ROWS = 10000;
const HELPER_CLASS = 'studio.mimersql.MimerHelper';
const HELPER_JAR = path.join(__dirname, 'helper', 'mimersql-helper.jar');
// Where a Mimer SQL installation puts its JDBC driver, tried when the
// connection names none.
const INSTALLED_DRIVER_JARS = ['/usr/lib64/mimjdbc3.jar', '/usr/lib/mimjdbc3.jar'];
const DRIVER_DOWNLOAD = 'https://repo1.maven.org/maven2/com/mimer/jdbc/mimjdbc/11.0.4/mimjdbc-11.0.4.jar';
// Small heap and quick start: the helper only moves rows to Studio.
const JAVA_OPTIONS = ['-Xmx256m', '-XX:TieredStopAtLevel=1', '-Djava.awt.headless=true'];
const TEST_TIMEOUT_MS = 60000;
const SCHEMA_TIMEOUT_MS = 180000;
// After Stop, how long the helper may take to end before it is killed.
const KILL_AFTER_MS = 5000;

// The same facts are given to `api.connections.register` in renderer.js.
// There is no dbt adapter for Mimer SQL, so there is no dbt profile. Mimer
// keeps the case a name was written in and compares names without case,
// quoted or not, so there is no folding.
const descriptor = {
  type: 'mimersql',
  displayName: 'Mimer SQL',
  aliases: ['mimersql', 'mimer', 'mimer-sql'],
  capabilities: { dbt: false },
  sql: { rules: { quote: 'double', folding: 'none', limit: 'fetch' } },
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
  `No Java ${MIN_JAVA} or later was found. The Mimer SQL extension runs Mimer's JDBC driver with Java: ` +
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

// ------------------------------------------------------- the JDBC driver

const NO_DRIVER =
  'The Mimer JDBC driver is not part of this extension (Mimer\'s licence does not allow it to be passed on). ' +
  `Download it from Maven Central (com.mimer.jdbc:mimjdbc, for example ${DRIVER_DOWNLOAD}), ` +
  "or use the mimjdbc3.jar of a Mimer SQL installation, and set \"JDBC driver jar\" in this connection's advanced settings to that file.";

// The driver jar to put on the helper's class path: the connection's
// setting (a .jar file, or a folder holding one mimjdbc*.jar), else a Mimer
// SQL installation's own jar. Throws NO_DRIVER (with what is wrong) when
// there is none.
const resolveDriverJar = (conn, deps = {}) => {
  const exists = deps.exists || ((file) => fs.existsSync(file));
  const isFolder =
    deps.isFolder ||
    ((file) => {
      try {
        return fs.statSync(file).isDirectory();
      } catch {
        return false;
      }
    });
  const list = deps.list || ((folder) => fs.readdirSync(folder));
  const given = String(conn.driverJar || '').trim();
  if (given) {
    if (!exists(given)) throw new Error(`The JDBC driver jar ${given} does not exist.\n${NO_DRIVER}`);
    if (isFolder(given)) {
      const jars = list(given)
        .filter((name) => /^mimjdbc.*\.jar$/i.test(name))
        .sort()
        .reverse();
      if (!jars.length) throw new Error(`No mimjdbc*.jar is in the folder ${given}.\n${NO_DRIVER}`);
      return path.join(given, jars[0]);
    }
    if (!/\.jar$/i.test(given)) throw new Error(`The JDBC driver jar must be a .jar file: ${given}`);
    return given;
  }
  const installed = (deps.installed || INSTALLED_DRIVER_JARS).find((file) => exists(file));
  if (installed) return installed;
  throw new Error(NO_DRIVER);
};

// ------------------------------------------------------------ the helper

const classPathOf = (driverJar) => [HELPER_JAR, driverJar].join(path.delimiter);

// Runs one request through the helper. Resolves with its answer
// ({ ok, ... }). `onCancelable` gets the function that stops it: the
// helper is told to cancel, the answer is "Query cancelled" at once, and
// the helper is killed if it has not ended a few seconds later.
const runHelper = (java, driverJar, request, options = {}) =>
  new Promise((resolve, reject) => {
    const child = spawn(java, [...JAVA_OPTIONS, '-cp', classPathOf(driverJar), HELPER_CLASS], {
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
        finish(reject, new Error(`Mimer SQL did not answer within ${Math.round(options.timeoutMs / 1000)} seconds`));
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
          finish(reject, new Error(`The Mimer SQL helper answered something that is not JSON: ${stdout.slice(0, 200)}`));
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
      finish(reject, new Error(`The Mimer SQL helper ended without an answer (exit code ${code})${detail ? `:\n${detail}` : ''}`));
    });
    child.stdin.on('error', () => {});
    child.stdin.write(`${JSON.stringify(request)}\n`);
  });

// ------------------------------------------------ statements and row cap

// Scans `text` and calls `onWord(word, index)` for each word and
// `onSemicolon(index)` for each `;` outside strings, quoted names and
// comments.
const scan = (text, onWord, onSemicolon, onParen) => {
  let i = 0;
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
    } else if (/[A-Za-z_]/.test(c)) {
      let j = i;
      while (j < text.length && /[A-Za-z0-9_$#]/.test(text[j])) j += 1;
      if (onWord) onWord(text.slice(i, j).toUpperCase(), i);
      i = j;
    } else {
      if (c === ';' && onSemicolon) onSemicolon(i);
      if ((c === '(' || c === ')') && onParen) onParen(c);
      i += 1;
    }
  }
};

// Splits a run into statements at semicolons outside strings, quoted names,
// comments and compound statements: a CREATE PROCEDURE, FUNCTION or TRIGGER
// with BEGIN ... END keeps its inner semicolons (Mimer SQL's PSM). A CASE
// ... END (an expression or END CASE) is followed so its END does not end a
// BEGIN block; END IF, END LOOP, END WHILE, END REPEAT and END FOR close
// nothing here.
const CLOSED_BY_OWN_END = new Set(['IF', 'LOOP', 'WHILE', 'REPEAT', 'FOR']);
const splitStatements = (sql) => {
  const text = String(sql || '');
  const statements = [];
  const stack = [];
  let start = 0;
  // What the last END took off the stack (undefined: the last word was not END).
  let popped;
  scan(
    text,
    (word) => {
      const afterEnd = popped !== undefined;
      // END IF, END LOOP, ...: that END closed nothing on the stack.
      if (afterEnd && CLOSED_BY_OWN_END.has(word) && popped !== null) stack.push(popped);
      popped = undefined;
      if (afterEnd && (word === 'CASE' || CLOSED_BY_OWN_END.has(word))) return;
      if (word === 'BEGIN' || word === 'CASE') stack.push(word);
      else if (word === 'END') popped = stack.length ? stack.pop() : null;
    },
    (index) => {
      popped = undefined;
      if (stack.length) return;
      statements.push(text.slice(start, index));
      start = index + 1;
    },
  );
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
  scan(
    String(sql || ''),
    (word) => {
      if (depth === 0) words.push(word);
    },
    null,
    (paren) => {
      depth += paren === '(' ? 1 : -1;
    },
  );
  return words;
}

// Studio's notebooks cap a SELECT with a wrapper:
//   SELECT * FROM (\n<query>\n) AS rs_result LIMIT <n>
// Mimer SQL has no LIMIT: the cap becomes FETCH FIRST n ROWS ONLY on the
// query itself (which also keeps its ORDER BY), or on the wrapper when the
// query already has OFFSET or FETCH.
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

// Mimer's long type names, written the short way in the Data tree.
const SHORT_TYPES = {
  'CHARACTER LARGE OBJECT': 'CLOB',
  'BINARY LARGE OBJECT': 'BLOB',
  'NATIONAL CHAR LARGE OBJECT': 'NCLOB',
  'NATIONAL CHARACTER LARGE OBJECT': 'NCLOB',
};
const SIZED = /^(CHARACTER|CHAR|CHARACTER VARYING|VARCHAR|NATIONAL CHARACTER|NATIONAL CHARACTER VARYING|NCHAR|NVARCHAR|BINARY|BINARY VARYING|VARBINARY|CLOB|BLOB|NCLOB|FLOAT)$/i;

// CHARACTER(2), CHARACTER VARYING(8), DECIMAL(10,2), TIMESTAMP(6), CLOB(1000).
const typeLabel = (column) => {
  const raw = String(column.typeName || '').trim();
  const name = SHORT_TYPES[raw.toUpperCase()] || raw.replace(/\(\s*\)/g, '').replace(/\s+/g, ' ');
  const size = Number(column.size) || 0;
  const digits = column.digits === null || column.digits === undefined ? null : Number(column.digits);
  if (/^(DECIMAL|NUMERIC)$/i.test(name) && size) return `${name}(${size},${digits || 0})`;
  if (/^(TIMESTAMP|TIME)$/i.test(name) && digits !== null) return `${name}(${digits})`;
  if (SIZED.test(name) && size) return `${name.toUpperCase()}(${size})`;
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
  if (!databaseOf(conn)) throw new Error('Database is required: its name on the server, such as mimerdb');
  if (/[/:;?]/.test(databaseOf(conn))) {
    throw new Error('Database is the name only (such as mimerdb): no JDBC URL, path or ;options');
  }
  if (!userOf(conn)) throw new Error('User is required (such as SYSADM)');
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
  if (/Could not establish connection|Connection refused/i.test(message)) {
    hints.push('Is the Mimer SQL server running on this host and port (TCPPort in the database\'s multidefs, 1360 by default), and does a firewall let it through?');
  }
  if (/handshake/i.test(message)) {
    hints.push('Something answered on this port but did not finish a Mimer SQL handshake: check the port, and that the server\'s TCP listener started (see the server\'s mimer.log).');
  }
  if (/is unknown on remote node|not available on node/i.test(message)) {
    hints.push('Check the database name: it is the name the server knows the database by in its SQLHOSTS file (mimerdb in the Docker image).');
  }
  if (/Login failure/i.test(message)) {
    hints.push('Check the user (an ident such as SYSADM) and the password.');
  }
  if (/-16218|number of users exceeded/i.test(message)) {
    hints.push('The server allows no more signed-in users: its licence sets how many may be signed in at a time (the free Mimer SQL licence allows only a few). Close other sessions, or wait for a stopped query to end.');
  }
  if (/42000|Syntax error/i.test(message) && words.includes('LIMIT')) {
    hints.push('Mimer SQL has no LIMIT: use FETCH FIRST n ROWS ONLY (and OFFSET n ROWS).');
  }
  if (/42000|Syntax error/i.test(message) && words.includes('TOP')) {
    hints.push('Mimer SQL has no TOP: use FETCH FIRST n ROWS ONLY.');
  }
  if (/Statement type not recognized/i.test(message)) {
    hints.push('This Mimer JDBC driver does not know the statement: SET SCHEMA (the form\'s Schema) needs driver 11.0.4 or later. Download mimjdbc-11.0.4.jar, or leave Schema empty and qualify the names.');
  }
  if (/HYT00|Timeout occurred/i.test(message) && conn && timeoutOf(conn)) {
    hints.push(`This connection's query timeout (${timeoutOf(conn)} s) ended it.`);
  }
  return hints.length ? `${message}\n${hints.join('\n')}` : message;
};

const makeConnector = (deps = {}) => {
  const findJava = deps.resolveJava || resolveJava;
  const findDriver = deps.resolveDriverJar || resolveDriverJar;
  const helper = deps.runHelper || runHelper;

  const call = async (conn, request, options) => {
    const driverJar = findDriver(conn);
    const { java } = await findJava(conn);
    return helper(java, driverJar, { ...request, conn: toHelperConn(conn) }, options);
  };

  // Test Connection: the driver jar and Java 11+ first, then a real sign-in
  // and SELECT 1 FROM SYSTEM.ONEROW.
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

// Column names for a row object: SQL allows repeated ones, and Mimer gives
// an unnamed expression an empty name.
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
  hostOf(a).toLowerCase() === hostOf(b).toLowerCase() &&
  portOf(a) === portOf(b) &&
  databaseOf(a).toLowerCase() === databaseOf(b).toLowerCase();

const nameHint = (conn) => databaseOf(conn) || conn.host || conn.name;

const agentHint = () =>
  '\n\n## Dialect Specifics\nYou are connected to Mimer SQL (version 11). Write Mimer SQL, which follows the SQL standard closely: ' +
  'double-quoted identifiers; names keep the case they were written in and are compared without case, quoted or not; ' +
  'no LIMIT and no TOP: use OFFSET n ROWS FETCH FIRST n ROWS ONLY; SELECT ... FROM SYSTEM.ONEROW (or VALUES (...)) for a query without a table; ' +
  'WITH common table expressions, window functions, BOOLEAN, CAST, CURRENT_DATE, CURRENT_TIMESTAMP, LOCALTIMESTAMP, INTERVAL arithmetic, sequences (NEXT VALUE FOR), ' +
  'BUILTIN.UUID and spatial types in the BUILTIN schema; no identity columns (use a sequence). Tables live in databanks (CREATE TABLE ... IN <databank>). ' +
  'Each user (ident) has a schema of its own name; the catalog is in INFORMATION_SCHEMA (TABLES, COLUMNS, SCHEMATA). Each run is its own session with auto-commit.';

exports.activate = (api) => {
  const connector = makeConnector();
  // From here on Studio can save, test and query Mimer SQL connections and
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
  // The form's schema picker. It answers { ok: true, items } or
  // { ok: false, error }.
  api.ipc.handle('mimersql:list-schemas', async (_event, conn) => {
    try {
      return { ok: true, items: await connector.listSchemas(conn || {}) };
    } catch (error) {
      return { ok: false, error: (error && error.message) || String(error) };
    }
  });
  api.log.info('Mimer SQL connections are available');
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
  resolveDriverJar,
  classPathOf,
  runHelper,
  splitStatements,
  topLevelWords,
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
  HELPER_JAR,
  HELPER_CLASS,
  JAVA_OPTIONS,
  NO_JAVA,
  NO_DRIVER,
  MAX_ROWS,
  INSTALLED_DRIVER_JARS,
  DRIVER_DOWNLOAD,
};
