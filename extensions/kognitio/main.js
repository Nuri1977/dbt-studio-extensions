// Main-process half of the Kognitio extension: how Studio reaches a Kognitio
// server (the analytical platform, TCP port 6550 by default).
//
// Kognitio's server speaks its own network protocol, which only Kognitio's
// own client libraries speak: the Kognitio JDBC driver (pure Java) and the
// native ODBC driver. There is no client for Node. So each request runs a
// small Java program, helper/kognitio-helper.jar (source in helper/src),
// with the user's own Java 11 or later and the Kognitio JDBC driver jar. The
// driver is NOT inside the extension: Kognitio's licence does not allow it
// to be passed on. The user takes KognitioJDBC.jar from Kognitio's client
// tools or from a Kognitio installation (/opt/kognitio/wx2/current/java,
// which is used when the setting is empty) and points the connection's
// "JDBC driver jar" setting at it. The helper speaks JSON lines over stdin
// and stdout:
//   Studio -> helper: one request line, later {"action":"cancel"} for Stop
//   helper -> Studio: one answer line
// The Java used is the connection's own setting, else JAVA_HOME, else (on
// macOS) /usr/libexec/java_home, else `java` on PATH.
//
// A saved connection looks like:
//   { type: 'kognitio', name, host, port, schema, username, password,
//     encryption, trustStore, trustStorePassword, driverJar, javaPath,
//     queryTimeout }

const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const DEFAULT_PORT = 6550;
const MIN_JAVA = 11;
const MAX_ROWS = 10000;
const HELPER_CLASS = 'studio.kognitio.KognitioHelper';
const HELPER_JAR = path.join(__dirname, 'helper', 'kognitio-helper.jar');
// Where a Kognitio installation keeps its JDBC driver, tried when the
// connection names none.
const INSTALLED_DRIVER_JARS = ['/opt/kognitio/wx2/current/java/KognitioJDBC.jar'];
// Small heap and quick start: the helper only moves rows to Studio.
const JAVA_OPTIONS = ['-Xmx256m', '-XX:TieredStopAtLevel=1', '-Djava.awt.headless=true'];
const TEST_TIMEOUT_MS = 60000;
const SCHEMA_TIMEOUT_MS = 180000;
// After Stop, how long the helper may take to end before it is killed.
const KILL_AFTER_MS = 5000;

// The same facts are given to `api.connections.register` in renderer.js.
// There is no dbt adapter for Kognitio, so there is no dbt profile. Kognitio
// folds unquoted names to upper case and understands LIMIT (and TOP).
const descriptor = {
  type: 'kognitio',
  displayName: 'Kognitio',
  aliases: ['kognitio', 'kognitio-wx2', 'wx2'],
  capabilities: { dbt: false },
  sql: { rules: { quote: 'double', folding: 'upper', limit: 'limit' } },
};

const hostOf = (conn) => String(conn.host || '').trim();
const portOf = (conn) => Number(conn.port) || DEFAULT_PORT;
const userOf = (conn) => String(conn.username || '').trim();
const encryptionOf = (conn) => (conn.encryption === 'off' ? 'off' : 'on');
const timeoutOf = (conn) => {
  const seconds = Number(conn.queryTimeout);
  return Number.isInteger(seconds) && seconds > 0 ? seconds : 0;
};

// What the helper is told about the connection.
const toHelperConn = (conn) => ({
  host: hostOf(conn),
  port: portOf(conn),
  user: userOf(conn),
  password: conn.password || '',
  schema: String(conn.schema || '').trim(),
  encryption: encryptionOf(conn),
  trustStore: encryptionOf(conn) === 'on' ? String(conn.trustStore || '').trim() : '',
  trustStorePassword: encryptionOf(conn) === 'on' ? String(conn.trustStorePassword || '') : '',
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
  `No Java ${MIN_JAVA} or later was found. The Kognitio extension runs Kognitio's JDBC driver with Java: ` +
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
  "The Kognitio JDBC driver is not part of this extension (Kognitio's licence does not allow it to be passed on). " +
  "Use the KognitioJDBC.jar of Kognitio's client tools, or of a Kognitio server (/opt/kognitio/wx2/current/java/KognitioJDBC.jar; " +
  'from the Docker image: docker cp <container>:/opt/kognitio/wx2/current/java/KognitioJDBC.jar .), ' +
  "and set \"JDBC driver jar\" in this connection's advanced settings to that file.";

// The driver jar to put on the helper's class path: the connection's
// setting (a .jar file, or a folder holding a KognitioJDBC*.jar), else a
// Kognitio installation's own jar. Throws NO_DRIVER (with what is wrong)
// when there is none.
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
        .filter((name) => /^kognitiojdbc.*\.jar$/i.test(name))
        .sort()
        .reverse();
      if (!jars.length) throw new Error(`No KognitioJDBC*.jar is in the folder ${given}.\n${NO_DRIVER}`);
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
        finish(reject, new Error(`Kognitio did not answer within ${Math.round(options.timeoutMs / 1000)} seconds`));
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
          finish(reject, new Error(`The Kognitio helper answered something that is not JSON: ${stdout.slice(0, 200)}`));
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
      finish(reject, new Error(`The Kognitio helper ended without an answer (exit code ${code})${detail ? `:\n${detail}` : ''}`));
    });
    child.stdin.on('error', () => {});
    child.stdin.write(`${JSON.stringify(request)}\n`);
  });

// ------------------------------------------------ statements and row cap

// Scans `text` and calls `onWord(word, index)` for each word and
// `onSemicolon(index)` for each `;` outside strings, quoted names, comments
// and script bodies. A script body is Kognitio's delimited string
// S'EOF( ... )EOF' (external scripts), which may hold quotes and semicolons
// of its own: it ends only at `)` + its delimiter + `'`.
const SCRIPT_BODY = /^[sS]'([A-Za-z0-9_]*)\(/;
const scan = (text, onWord, onSemicolon, onParen) => {
  let i = 0;
  while (i < text.length) {
    const c = text[i];
    const script = (c === 's' || c === 'S') && !/[A-Za-z0-9_$#]/.test(text[i - 1] || '') ? SCRIPT_BODY.exec(text.slice(i, i + 200)) : null;
    if (script) {
      const close = `)${script[1]}'`;
      const end = text.indexOf(close, i + script[0].length);
      i = end < 0 ? text.length : end + close.length;
    } else if (c === '-' && text[i + 1] === '-') {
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

// Splits a run into statements at semicolons outside strings, quoted
// names, comments and script bodies.
const splitStatements = (sql) => {
  const text = String(sql || '');
  const statements = [];
  let start = 0;
  scan(text, null, (index) => {
    statements.push(text.slice(start, index));
    start = index + 1;
  });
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
// Kognitio accepts it, but does not keep the ORDER BY of a derived table
// (rows come back in any order), so the cap goes on the query itself:
// LIMIT n at its end, which keeps its ORDER BY and works with TOP. A query
// that ends with its own LIMIT k gets LIMIT min(k, n). A query with a LIMIT
// elsewhere (followed by a comment, say) keeps Studio's wrapper.
const ROW_CAP_WRAPPER = /^SELECT \* FROM \(\n([\s\S]*)\n\) AS rs_result LIMIT (\d+)$/;
const OWN_LIMIT = /\bLIMIT\s+(\d+)\s*$/i;

function studioPaging(sql) {
  if (typeof sql !== 'string') return sql;
  const cap = ROW_CAP_WRAPPER.exec(sql);
  if (!cap) return sql;
  const body = cap[1].replace(/[\s;]+$/, '');
  const n = Number(cap[2]);
  if (!topLevelWords(body).includes('LIMIT')) {
    // A trailing line comment would swallow the clause, hence the new line.
    return `${body}\nLIMIT ${n}`;
  }
  const own = OWN_LIMIT.exec(body);
  if (own) return `${body.slice(0, own.index)}LIMIT ${Math.min(Number(own[1]), n)}`;
  return `SELECT * FROM (\n${body}\n) AS rs_result LIMIT ${n}`;
}

// ------------------------------------------------------------ the Data tree

const SIZED = /^(CHAR|CHARACTER|VARCHAR|CHARACTER VARYING|NCHAR|NVARCHAR|BINARY|VARBINARY)$/i;

// VARCHAR(40), NVARCHAR(20), DECIMAL(10,2), TIMESTAMP(3), VARBINARY(4).
const typeLabel = (column) => {
  const name = String(column.typeName || '').trim().replace(/\(\s*\)/g, '').replace(/\s+/g, ' ');
  const size = Number(column.size) || 0;
  const digits = column.digits === null || column.digits === undefined ? null : Number(column.digits);
  if (/^(DECIMAL|NUMERIC)$/i.test(name) && size) return `${name}(${size},${digits || 0})`;
  if (/^(TIMESTAMP|TIME)$/i.test(name) && digits) return `${name}(${digits})`;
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
    list.push({
      name: row.name || `${row.table}_${row.column}_fk`,
      schema: row.refSchema,
      tableName: row.refTable,
      columnName: row.refColumn,
      keySeq: Number(row.seq) || 1,
    });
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
  if (/[/:?;]/.test(hostOf(conn))) throw new Error('Host is the server name only (such as localhost): no JDBC URL or port');
  if (conn.port !== undefined && conn.port !== '' && conn.port !== null) {
    const port = Number(conn.port);
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      throw new Error('Port must be a number between 1 and 65535');
    }
  }
  if (!userOf(conn)) throw new Error('User is required (such as SYS)');
  if (conn.encryption !== undefined && conn.encryption !== '' && !['on', 'off'].includes(conn.encryption)) {
    throw new Error('Encryption must be on or off');
  }
  if (conn.queryTimeout !== undefined && conn.queryTimeout !== '' && conn.queryTimeout !== null) {
    const seconds = Number(conn.queryTimeout);
    if (!Number.isInteger(seconds) || seconds < 0) throw new Error('Query timeout must be a whole number of seconds (0 for none)');
  }
};

// Errors in words a user can act on. The driver's own text keeps Windows
// line ends; they are made plain.
const messageOf = (text, sql, conn) => {
  const message = String(text || 'Unknown error').replace(/\r\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  const hints = [];
  const words = typeof sql === 'string' ? topLevelWords(sql) : [];
  if (/Unable to connect to database server|Connection refused|UnknownHost/i.test(message)) {
    hints.push('Is the Kognitio server running on this host and port (6550 by default), and does a firewall let it through?');
  }
  if (/PKIX|certification path|certificate_unknown|trustAnchors/i.test(message)) {
    hints.push(
      "The server's certificate is not trusted. Set Trust store (advanced settings) to the server's certificate, " +
        'servercert-<system id>.pem in /opt/kognitio/wx2/etc on the server, or to a trust store that holds it; ' +
        'or, for a test server on a network you trust, set Encryption to Off.',
    );
  }
  if (/Server rejected SSL encryption request/i.test(message)) {
    hints.push('This server does not offer encrypted sessions (Kognitio before 8.2.4): set Encryption to Off.');
  }
  if (/keystore password was incorrect/i.test(message)) {
    hints.push('Check the trust store password, or give the PEM certificate instead (it needs no password).');
  }
  if (/AM0020|Password check failed|AM0024|Unknown user/i.test(message)) {
    hints.push('Check the user (such as SYS) and the password.');
  }
  if (/CI3011|Schema .* does not exist/i.test(message) && /Could not set the schema/.test(message)) {
    hints.push('Check the Schema field: a plain name is folded to upper case (studio_demo is STUDIO_DEMO), like any unquoted name.');
  }
  if (/CI2012|Syntax error/i.test(message) && words.includes('OFFSET')) {
    hints.push('Kognitio has no OFFSET: use LIMIT n (or TOP n), with ROW_NUMBER() OVER (ORDER BY ...) to skip rows.');
  }
  if (/^Query timeout/.test(message) && conn && timeoutOf(conn)) {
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
  // and SELECT 1.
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

// Column names for a row object: SQL allows repeated ones, and an unnamed
// expression may come without a name.
const uniqueNames = (fields) => {
  const seen = new Map();
  return fields.map((field, index) => {
    const base = field && field.name ? field.name : `column${index + 1}`;
    const count = seen.get(base) || 0;
    seen.set(base, count + 1);
    return count === 0 ? base : `${base}_${count + 1}`;
  });
};

const sameTarget = (a, b) => hostOf(a).toLowerCase() === hostOf(b).toLowerCase() && portOf(a) === portOf(b);

const nameHint = (conn) => hostOf(conn) || conn.name;

const agentHint = () =>
  '\n\n## Dialect Specifics\nYou are connected to Kognitio (version 8), an in-memory analytical database. Write Kognitio SQL: ' +
  'double-quoted identifiers; unquoted names are folded to upper case (tables and columns come back in upper case); ' +
  'LIMIT n or SELECT TOP n to cap rows (FETCH FIRST n ROWS ONLY works too); there is no OFFSET: use ROW_NUMBER() OVER (ORDER BY ...) to skip rows; ' +
  'SELECT without FROM works (SELECT 1); WITH common table expressions, window functions, CAST, CURRENT_DATE, CURRENT_TIMESTAMP, USER, ' +
  'DECIMAL, VARCHAR, NVARCHAR, VARBINARY, DATE, TIME, TIMESTAMP and INTERVAL types; there is no BOOLEAN type. ' +
  'Tables live in schemas (CREATE SCHEMA, SET SCHEMA); the catalog is in SYS (SYS.IPE_TABLE, SYS.IPE_COLUMN, SYS.IPE_SCHEMA, SYS.IPE_SYSTEM). ' +
  'Each run is its own session with auto-commit.';

exports.activate = (api) => {
  const connector = makeConnector();
  // From here on Studio can save, test and query Kognitio connections and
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
  api.ipc.handle('kognitio:list-schemas', async (_event, conn) => {
    try {
      return { ok: true, items: await connector.listSchemas(conn || {}) };
    } catch (error) {
      return { ok: false, error: (error && error.message) || String(error) };
    }
  });
  api.log.info('Kognitio connections are available');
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
};
