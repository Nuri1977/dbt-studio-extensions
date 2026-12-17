// Main-process half of the DolphinDB extension: how Studio reaches a
// DolphinDB server (data node or single node, port 8848).
//
// DolphinDB answers scripts and SQL over its own binary API protocol, whose
// many data forms (scalar, vector, pair, matrix, set, dictionary, table) and
// types are decoded by the vendor's API libraries. The JavaScript one needs
// a WebSocket that Studio's Node lacks and changes built-in prototypes, so
// each request runs a small Java program, helper/dolphindb-helper.jar (source
// in helper/src), with the bundled DolphinDB Java API
// (vendor/dolphindb-javaapi-3.00.6.1.jar, Apache-2.0, with slf4j-api and
// slf4j-nop, MIT) and the user's own Java 11 or later. It speaks JSON lines
// over stdin and stdout:
//   Studio -> helper: one request line, later {"action":"cancel"} for Stop
//   helper -> Studio: one answer line
// The Java used is the connection's own setting, else JAVA_HOME, else (on
// macOS) /usr/libexec/java_home, else `java` on PATH.
//
// A saved connection looks like:
//   { type: 'dolphindb', name, host, port, username, password, javaPath,
//     queryTimeout }

const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const DEFAULT_PORT = 8848;
const DEFAULT_USER = 'admin';
const MIN_JAVA = 11;
const MAX_ROWS = 10000;
const HELPER_CLASS = 'studio.dolphindb.DolphinDBHelper';
const HELPER_JARS = [
  path.join(__dirname, 'helper', 'dolphindb-helper.jar'),
  path.join(__dirname, 'vendor', 'dolphindb-javaapi-3.00.6.1.jar'),
  path.join(__dirname, 'vendor', 'slf4j-api-2.0.7.jar'),
  path.join(__dirname, 'vendor', 'slf4j-nop-2.0.7.jar'),
];
// Small heap and quick start: the helper only moves rows to Studio.
const JAVA_OPTIONS = ['-Xmx512m', '-XX:TieredStopAtLevel=1', '-Djava.awt.headless=true'];
const TEST_TIMEOUT_MS = 60000;
const SCHEMA_TIMEOUT_MS = 180000;
// After Stop, how long the helper may take to end before it is killed.
const KILL_AFTER_MS = 8000;

// The Data tree's group for shared in-memory tables (share t as name).
const SHARED_SCHEMA = '(shared)';

// The same facts are given to `api.connections.register` in renderer.js.
// There is no dbt adapter for DolphinDB, so there is no dbt profile.
const descriptor = {
  type: 'dolphindb',
  displayName: 'DolphinDB',
  aliases: ['dolphindb', 'ddb', 'dolphin-db'],
  capabilities: { dbt: false },
  sql: { rules: { quote: 'double', folding: 'none', limit: 'limit' } },
};

const hostOf = (conn) => String(conn.host || '').trim();
const portOf = (conn) => Number(conn.port) || DEFAULT_PORT;
const userOf = (conn) => String(conn.username || '').trim();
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
  `No Java ${MIN_JAVA} or later was found. The DolphinDB extension runs DolphinDB's own Java API with Java: ` +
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
// helper is told to cancel (it cancels the job on the server), the answer
// is "Query cancelled" at once, and the helper is killed if it has not
// ended a few seconds later.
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
        finish(reject, new Error(`DolphinDB did not answer within ${Math.round(options.timeoutMs / 1000)} seconds`));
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
          finish(reject, new Error(`The DolphinDB helper answered something that is not JSON: ${stdout.slice(0, 200)}`));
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
      finish(reject, new Error(`The DolphinDB helper ended without an answer (exit code ${code})${detail ? `:\n${detail}` : ''}`));
    });
    child.stdin.on('error', () => {});
    child.stdin.write(`${JSON.stringify(request)}\n`);
  });

// ------------------------------------------------ the row cap and the tree

// Studio's notebooks cap a SELECT with a wrapper:
//   SELECT * FROM (\n<query>\n) AS rs_result LIMIT <n>
// A DolphinDB cell may be any script (a vector, a dictionary, a loop), so
// the wrapper is taken off and the helper reads at most n rows of the
// script's own result.
const ROW_CAP_WRAPPER = /^SELECT \* FROM \(\n([\s\S]*)\n\) AS rs_result LIMIT (\d+)$/;

function studioPaging(sql) {
  if (typeof sql !== 'string') return { text: sql, cap: null };
  const match = ROW_CAP_WRAPPER.exec(sql);
  if (!match) return { text: sql, cap: null };
  return { text: match[1].replace(/[\s;]+$/, ''), cap: Number(match[2]) };
}

// Words Studio double-quotes in the SQL it writes for the Data tree menu
// (its list of reserved words), when they are column names.
const STUDIO_RESERVED = new Set(
  (
    'all alter and any as asc between by case check column constraint create cross current date day default delete ' +
    'desc distinct drop else end exists foreign from full group having hour in index inner insert into is join key ' +
    'left like limit minute month natural not null offset on or order outer primary references right role row rows ' +
    'second select set table then time timestamp to top union unique update user using values view when where with year'
  ).split(' '),
);

// Studio writes the Data tree menu's SQL (select rows, count rows, distinct
// values, count by value, insert) as "<schema>".<table> with double-quoted
// names. In DolphinDB a double-quoted text is a string, a DFS table is read
// with loadTable and a quoted column is _"name", so that SQL is turned into
// DolphinDB's:
//   "dfs://demo".trades   ->  loadTable("dfs://demo", "trades")
//   "(shared)".ticks      ->  ticks (a shared table is known by its name)
//   COUNT(*)              ->  count(*) (function names are case-sensitive)
//   "date" (a column)     ->  _"date"
// Anything else, and any script without such a name, is sent as typed.
const IDENT = '(?:"((?:[^"]|"")+)"|([A-Za-z_][A-Za-z0-9_]*))';
const TREE_NAME = new RegExp(`"((?:dfs://[^"]*)|\\(shared\\))"\\.${IDENT}`, 'g');

const dolphinString = (text) => `"${String(text).replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;

function treeSql(sql) {
  if (typeof sql !== 'string' || !/"(?:dfs:\/\/[^"]*|\(shared\))"\./.test(sql)) return sql;
  // One pass, so a table name made into loadTable's string is not taken for
  // a quoted column afterwards.
  const pattern = new RegExp(`${TREE_NAME.source}|(^|[^_A-Za-z0-9"\\\\])"([A-Za-z_][A-Za-z0-9_]*)"`, 'g');
  return sql
    .replace(pattern, (all, schema, quoted, bare, before, word) => {
      if (schema === undefined) {
        return STUDIO_RESERVED.has(word.toLowerCase()) ? `${before}_"${word}"` : all;
      }
      const name = quoted !== undefined ? quoted.replace(/""/g, '"') : bare;
      if (schema === SHARED_SCHEMA) {
        return /^[A-Za-z_][A-Za-z0-9_]*$/.test(name) ? name : `objByName(${dolphinString(name)}, true)`;
      }
      return `loadTable(${dolphinString(schema.replace(/""/g, '"'))}, ${dolphinString(name)})`;
    })
    .replace(/\bCOUNT\s*\(\s*\*\s*\)/g, 'count(*)');
}

// ------------------------------------------------------------ the Data tree

// The helper's rows (one per column; see TREE_SCRIPT in the helper) as
// Studio's Data tree wants them: each DFS database (dfs://...) is a schema
// with its tables, and the shared in-memory tables are under "(shared)".
const toTables = (answer) => {
  const tables = new Map();
  for (const row of answer.columns || []) {
    if (row.kind !== 'dfs' && row.kind !== 'shared') continue;
    const schema = row.kind === 'shared' ? SHARED_SCHEMA : row.db;
    const id = `${schema}\u0000${row.tbl}`;
    if (!tables.has(id)) tables.set(id, { name: row.tbl, schema, type: 'TABLE', columns: [] });
    tables.get(id).columns.push({
      name: row.col,
      typeName: row.typ,
      ordinalPosition: Number(row.pos) + 1,
      primaryKeySequenceId: 0,
      columnDisplaySize: 0,
      scale: 0,
      precision: 0,
      columnProperties: [],
      autoincrement: false,
      primaryKey: false,
      nullable: true,
      foreignKeys: [],
    });
  }
  return [...tables.values()].map((table) => ({
    ...table,
    columns: table.columns.sort((a, b) => a.ordinalPosition - b.ordinalPosition),
  }));
};

// ------------------------------------------------------- the connector

const validate = async (conn) => {
  if (!hostOf(conn)) throw new Error('Host is required');
  if (/^[a-z]+:\/\//i.test(hostOf(conn))) throw new Error('Host is the server name only (such as localhost): no ws:// or http://');
  if (conn.port !== undefined && conn.port !== '' && conn.port !== null) {
    const port = Number(conn.port);
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      throw new Error('Port must be a number between 1 and 65535');
    }
  }
  if (conn.queryTimeout !== undefined && conn.queryTimeout !== '' && conn.queryTimeout !== null) {
    const seconds = Number(conn.queryTimeout);
    if (!Number.isInteger(seconds) || seconds < 0) throw new Error('Query timeout must be a whole number of seconds (0 for none)');
  }
};

// The server's message without the Java API's "host:port Server response:"
// and the echo of the whole script after it, plus hints a user can act on.
const messageOf = (text, sql) => {
  let message = String(text || 'Unknown error');
  message = message.replace(/^\S+:\d+ Server response: /, '');
  const echo = message.search(/ (script|function): /);
  if (echo > 0) message = message.slice(0, echo);
  message = message.replace(/^'(.*)'$/s, '$1').trim();
  const hints = [];
  const script = typeof sql === 'string' ? sql : '';
  if (/Could not connect to DolphinDB/.test(message)) {
    hints.push('Is the DolphinDB server (or data node) running on this host and port? The API port is the node\'s port, 8848 by default.');
  }
  if (/user name or password is incorrect/i.test(message)) {
    hints.push('Check the user and password (a new server has the user admin).');
  }
  if (/Can't recognize function ([A-Z][A-Z_]*)\b/.test(message)) {
    hints.push('DolphinDB function names are case-sensitive and lower case: count, sum, avg, max (SQL keywords such as SELECT may be any case).');
  }
  if (/getMember method not supported/.test(message) && /dfs:\/\//.test(script)) {
    hints.push('Read a DFS table with loadTable("dfs://<database>", "<table>"), for example select * from loadTable("dfs://demo", "trades").');
  }
  if (/is not logged in|Not granted|Only administrators/i.test(message)) {
    hints.push('The signed-in user lacks this permission.');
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

  // Test Connection: Java 11+ first, then a real sign-in and version().
  const test = async (conn) => {
    await validate(conn);
    const answer = await call(conn, { action: 'test' }, { timeoutMs: TEST_TIMEOUT_MS });
    if (!answer.ok) throw new Error(messageOf(answer.error));
    return true;
  };

  const query = async (conn, studioSql, ctx) => {
    try {
      const { text, cap } = studioPaging(studioSql);
      const script = treeSql(text);
      if (!String(script || '').replace(/\/\/[^\n]*|\/\*[\s\S]*?\*\//g, '').trim()) {
        return { success: true, data: [], fields: [], rowCount: 0 };
      }
      const answer = await call(
        conn,
        { action: 'query', script, maxRows: cap ? Math.min(cap, MAX_ROWS) : MAX_ROWS },
        { onCancelable: ctx && ctx.onCancelable },
      );
      if (!answer.ok) {
        return { success: false, error: /^Query (cancelled|timeout)/.test(answer.error) ? answer.error : messageOf(answer.error, script) };
      }
      const fields = answer.fields || [];
      const names = uniqueNames(fields);
      const data = (answer.rows || []).map((row) => Object.fromEntries(names.map((name, i) => [name, row[i]])));
      return {
        success: true,
        data,
        fields: names.map((name, i) => ({ name, type: fields[i].type })),
        rowCount: data.length,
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

  return { validate, test, query, extractSchema };
};

// Column names for a row object: a result may repeat one (or have an empty
// one, such as a matrix's row labels).
const uniqueNames = (fields) => {
  const seen = new Map();
  return fields.map((field, index) => {
    const base = field && field.name ? field.name : index === 0 ? 'label' : `column${index + 1}`;
    const count = seen.get(base) || 0;
    seen.set(base, count + 1);
    return count === 0 ? base : `${base}_${count + 1}`;
  });
};

const sameTarget = (a, b) => hostOf(a).toLowerCase() === hostOf(b).toLowerCase() && portOf(a) === portOf(b);

const nameHint = (conn) => (hostOf(conn) ? `${hostOf(conn)}-${portOf(conn)}` : conn.name);

const agentHint = () =>
  '\n\n## Dialect Specifics\nYou are connected to DolphinDB, a time-series database. Queries are DolphinDB script, ' +
  'which includes SQL: select ... from ... where ... group by ... order by ... limit n (or select top n), context by and ' +
  'pivot by, cgroup by, and joins such as ej, lj, aj (as-of join) and wj (window join). DFS tables are read with ' +
  'loadTable("dfs://<database>", "<table>"), e.g. select * from loadTable("dfs://demo", "trades") where date = 2026.01.02; ' +
  'a database is not a schema name. Shared in-memory tables are used by their name. Function names are case-sensitive and ' +
  'lower case (count, sum, avg); strings are "text" or `symbol; dates are written 2026.01.02, timestamps 2026.01.02T09:30:00.000. ' +
  'A column whose name is a keyword is written _"name". getClusterDFSDatabases() lists databases, getTables(database("dfs://demo")) ' +
  'their tables and schema(loadTable(...)).colDefs the columns. Each run is its own session: variables do not carry over to the next run.';

exports.activate = (api) => {
  const connector = makeConnector();
  // From here on Studio can save, test and query DolphinDB connections and
  // show their databases and tables. No dbt profile and no Rosetta JDBC URL.
  // Removed again when the extension is disabled.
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
  api.log.info('DolphinDB connections are available');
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
  studioPaging,
  treeSql,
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
  SHARED_SCHEMA,
};
