// Main-process half of the OpenLink Virtuoso extension: how Studio reaches a
// Virtuoso server (open source or commercial edition) through its SQL port
// (ServerPort in virtuoso.ini, 1111 by default).
//
// That port speaks OpenLink's own binary protocol, with no client for Node,
// so each request runs a small Java program, helper/virtuoso-helper.jar
// (source in helper/src), with the user's own Java 11 or later and the
// Virtuoso JDBC driver, vendor/virtjdbc4_3-3.123.jar: OpenLink's unmodified
// jar from Maven Central (com.openlinksw:virtjdbc4_3), GPL-2.0 with
// OpenLink's exemption for its client libraries (see vendor/LICENSES.md).
// The connection's "JDBC driver jar" setting can point to another copy. The
// helper speaks JSON lines over stdin and stdout:
//   Studio -> helper: one request line, later {"action":"cancel"} for Stop
//   helper -> Studio: one answer line
// The Java used is the connection's own setting, else JAVA_HOME, else (on
// macOS) /usr/libexec/java_home, else `java` on PATH.
//
// Virtuoso answers SQL and, through the same port, SPARQL: a statement that
// starts with the keyword SPARQL is a SPARQL query (SPARQL SELECT ...).
//
// A saved connection looks like:
//   { type: 'virtuoso', name, host, port, catalog, username, password,
//     treeCatalogs, systemTables, attributes, driverJar, javaPath,
//     queryTimeout }

const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const DEFAULT_PORT = 1111;
const DEFAULT_USER = 'dba';
const DEFAULT_CATALOG = 'DB';
const MIN_JAVA = 11;
const MAX_ROWS = 10000;
const HELPER_CLASS = 'studio.virtuoso.VirtuosoHelper';
const HELPER_JAR = path.join(__dirname, 'helper', 'virtuoso-helper.jar');
const BUNDLED_DRIVER = path.join(__dirname, 'vendor', 'virtjdbc4_3-3.123.jar');
// Small heap and quick start: the helper only moves rows to Studio.
const JAVA_OPTIONS = ['-Xmx256m', '-XX:TieredStopAtLevel=1', '-Djava.awt.headless=true'];
const TEST_TIMEOUT_MS = 60000;
const SCHEMA_TIMEOUT_MS = 180000;
// After Stop, how long the helper may take to end before it is killed.
const KILL_AFTER_MS = 5000;

// The same facts are given to `api.connections.register` in renderer.js.
// There is no dbt adapter for Virtuoso, so there is no dbt profile.
const descriptor = {
  type: 'virtuoso',
  displayName: 'OpenLink Virtuoso',
  aliases: ['virtuoso', 'openlink-virtuoso', 'virtuoso-opensource', 'vos'],
  capabilities: { dbt: false },
  // "Double quotes" name things; names are not case-sensitive (CaseMode 2,
  // the default) and keep the case they were made with. Row limits are
  // SELECT TOP n: Virtuoso SQL has no LIMIT (SPARQL has).
  sql: { rules: { quote: 'double', folding: 'none', limit: 'top' } },
};

const hostOf = (conn) => String(conn.host || '').trim();
const portOf = (conn) => Number(conn.port) || DEFAULT_PORT;
const catalogOf = (conn) => String(conn.catalog || '').trim() || DEFAULT_CATALOG;
const userOf = (conn) => String(conn.username || '').trim();
const driverJarOf = (conn) => String(conn.driverJar || '').trim();
const timeoutOf = (conn) => {
  const seconds = Number(conn.queryTimeout);
  return Number.isInteger(seconds) && seconds > 0 ? seconds : 0;
};

// "SSL; TIMEOUT=60" as a list of URL attributes (KEY or KEY=VALUE).
const attributesOf = (conn) =>
  String(conn.attributes || '')
    .split(/[;\n]/)
    .map((part) => part.trim())
    .filter(Boolean);

// The catalogs the Data tree shows: empty is the connection's catalog, *
// is every catalog, else a list separated by commas.
const treeCatalogsOf = (conn) => {
  const text = String(conn.treeCatalogs || '').trim();
  if (!text) return [catalogOf(conn)];
  if (text === '*') return ['*'];
  return [...new Set(text.split(/[,;\s]+/).map((part) => part.trim()).filter(Boolean))];
};

// Whether the Data tree names schemas catalog.owner (several catalogs, or
// one that is not the connection's) or by the owner alone.
const qualifiesSchemas = (conn) => {
  const list = treeCatalogsOf(conn);
  return !(list.length === 1 && list[0] === catalogOf(conn));
};

// What the helper is told about the connection.
const toHelperConn = (conn) => ({
  host: hostOf(conn),
  port: portOf(conn),
  catalog: catalogOf(conn),
  user: userOf(conn),
  password: conn.password || '',
  attributes: attributesOf(conn).join(';'),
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
  `No Java ${MIN_JAVA} or later was found. The Virtuoso extension runs the Virtuoso JDBC driver with Java: ` +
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

// The bundled driver, or the jar set as "JDBC driver jar" (a .jar that is
// there). Answers the full path.
const driverJarFor = (conn, deps = {}) => {
  const exists = deps.exists || ((file) => fs.existsSync(file) && fs.statSync(file).isFile());
  const jar = driverJarOf(conn);
  if (!jar) return BUNDLED_DRIVER;
  if (!/\.jar$/i.test(jar)) throw new Error(`"JDBC driver jar" must be a .jar file (such as virtjdbc4_3.jar): ${jar}`);
  if (!exists(jar)) throw new Error(`The JDBC driver jar was not found: ${jar}\nLeave "JDBC driver jar" empty to use the driver inside the extension.`);
  return path.resolve(jar);
};

const classPathOf = (driverJar) => [HELPER_JAR, driverJar].join(path.delimiter);

// ------------------------------------------------------------ the helper

// Runs one request through the helper. Resolves with its answer
// ({ ok, ... }). `onCancelable` gets the function that stops it: the
// helper is told to cancel, sends the server a cancel, answers "Query
// cancelled" and ends, which closes its connection; it is killed if it has
// not ended a few seconds later.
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
        finish(reject, new Error(`Virtuoso did not answer within ${Math.round(options.timeoutMs / 1000)} seconds`));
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
          finish(reject, new Error(`The Virtuoso helper answered something that is not JSON: ${stdout.slice(0, 200)}`));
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
      finish(reject, new Error(`The Virtuoso helper ended without an answer (exit code ${code})${detail ? `:\n${detail}` : ''}`));
    });
    child.stdin.on('error', () => {});
    child.stdin.write(`${JSON.stringify(request)}\n`);
  });

// ------------------------------------------------ statements and row cap

// A SPARQL IRI such as <http://example.org/a#b> at i: answers the index
// after it, or -1 when the < is a "less than".
const IRI = /<[^<>"{}|^`\\\s]*>/y;
const iriEnd = (text, i) => {
  IRI.lastIndex = i;
  return IRI.test(text) ? IRI.lastIndex : -1;
};

// The first word of a statement, skipping blanks and comments.
const firstWord = (text) => {
  const match = /^(?:\s+|--[^\n]*(?:\n|$)|\/\*[\s\S]*?\*\/)*([A-Za-z_]+)/.exec(String(text || ''));
  return match ? match[1].toUpperCase() : '';
};

// Splits a run into statements at semicolons outside strings, quoted names,
// comments and { } blocks; the driver takes one statement at a time.
//   - SQL strings are '...' with '' or \' inside; "..." names a table or a
//     column.
//   - { } blocks hold SPARQL graph patterns (SPARQL SELECT ... WHERE
//     { ?s a ?t ; ?p ?o }) and the bodies of Virtuoso/PL procedures, whose
//     statements end with ; too.
//   - In a statement that starts with SPARQL, "..." is a string with \
//     escapes, <...> is an IRI (it may hold #) and # starts a comment.
const splitStatements = (sql) => {
  const statements = [];
  const text = String(sql || '');
  let start = 0;
  let depth = 0;
  let i = 0;
  let sparql = null;
  const isSparql = () => {
    if (sparql === null) sparql = firstWord(text.slice(start)) === 'SPARQL';
    return sparql;
  };
  const skipString = (j, quote, backslash) => {
    let k = j + 1;
    while (k < text.length) {
      const c = text[k];
      if (backslash && c === '\\') {
        k += 2;
        continue;
      }
      if (c === quote) {
        if (text[k + 1] === quote && !(backslash && quote === '"' && isSparql())) {
          k += 2;
          continue;
        }
        break;
      }
      k += 1;
    }
    return k + 1;
  };
  while (i < text.length) {
    const c = text[i];
    if (c === '-' && text[i + 1] === '-') {
      const end = text.indexOf('\n', i);
      i = end < 0 ? text.length : end;
    } else if (c === '/' && text[i + 1] === '*') {
      const end = text.indexOf('*/', i + 2);
      i = end < 0 ? text.length : end + 2;
    } else if (c === "'") {
      i = skipString(i, "'", true);
    } else if (c === '"') {
      i = skipString(i, '"', isSparql());
    } else if (c === '<' && isSparql() && iriEnd(text, i) > 0) {
      i = iriEnd(text, i);
    } else if (c === '#' && isSparql()) {
      const end = text.indexOf('\n', i);
      i = end < 0 ? text.length : end;
    } else if (c === '{') {
      depth += 1;
      i += 1;
    } else if (c === '}') {
      depth = Math.max(0, depth - 1);
      i += 1;
    } else if (c === ';' && depth === 0) {
      statements.push(text.slice(start, i));
      start = i + 1;
      sparql = null;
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

// The driver sends a SPARQL string that holds characters beyond ASCII in a
// form Virtuoso's SPARQL compiler cannot read ("Bad escape sequence"), but
// the compiler reads \uXXXX and \UXXXXXXXX escapes. So inside the strings
// of a SPARQL statement ("...", '...', """...""", '''...''') such characters
// are written as escapes; IRIs and the rest of the statement stay as typed.
const sparqlEscape = (char) => {
  const code = char.codePointAt(0);
  return code > 0xffff
    ? `\\U${code.toString(16).toUpperCase().padStart(8, '0')}`
    : `\\u${code.toString(16).toUpperCase().padStart(4, '0')}`;
};
const escapeSparqlStrings = (statement) => {
  const text = String(statement || '');
  if (firstWord(text) !== 'SPARQL' || !/[^\x00-\x7f]/.test(text)) return text;
  const head = /^(?:\s+|--[^\n]*(?:\n|$)|\/\*[\s\S]*?\*\/)*[A-Za-z_]+/.exec(text)[0];
  let out = head;
  let i = head.length;
  while (i < text.length) {
    const c = text[i];
    if (c === '#') {
      const end = text.indexOf('\n', i);
      const stop = end < 0 ? text.length : end;
      out += text.slice(i, stop);
      i = stop;
    } else if (c === '<' && iriEnd(text, i) > 0) {
      const stop = iriEnd(text, i);
      out += text.slice(i, stop);
      i = stop;
    } else if (c === '"' || c === "'") {
      const quote = text.startsWith(c.repeat(3), i) ? c.repeat(3) : c;
      out += quote;
      i += quote.length;
      while (i < text.length && !text.startsWith(quote, i)) {
        if (text[i] === '\\' && i + 1 < text.length) {
          out += text.slice(i, i + 2);
          i += 2;
          continue;
        }
        const char = String.fromCodePoint(text.codePointAt(i));
        out += char.charCodeAt(0) > 0x7f ? sparqlEscape(char) : char;
        i += char.length;
      }
      if (i < text.length) {
        out += quote;
        i += quote.length;
      }
    } else {
      out += c;
      i += 1;
    }
  }
  return out;
};

// The words of `sql` outside parentheses, braces, strings and comments,
// upper case.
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
      let j = i + 1;
      while (j < text.length) {
        if (c === "'" && text[j] === '\\') {
          j += 2;
          continue;
        }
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
    } else if (c === '(' || c === '{') {
      depth += 1;
      i += 1;
    } else if (c === ')' || c === '}') {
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
// Virtuoso SQL has no LIMIT, and a SPARQL query cannot sit in a derived
// table. So the query runs as typed and the cap is the driver's row limit
// (Statement.setMaxRows). Answers { sql, maxRows }.
const ROW_CAP_WRAPPER = /^SELECT \* FROM \(\n([\s\S]*)\n\) AS rs_result LIMIT (\d+)$/;

function studioPaging(sql) {
  if (typeof sql !== 'string') return { sql, maxRows: MAX_ROWS };
  const cap = ROW_CAP_WRAPPER.exec(sql);
  if (!cap) return { sql, maxRows: MAX_ROWS };
  const body = cap[1].replace(/[\s;]+$/, '');
  return { sql: body, maxRows: Math.max(1, Math.min(Number(cap[2]) || MAX_ROWS, MAX_ROWS)) };
}

// ------------------------------------------------------------ the Data tree

// VARCHAR(40), DECIMAL(10,2), NVARCHAR(20), VARBINARY(8).
const typeLabel = (column) => {
  const name = String(column.typeName || '').trim();
  const size = Number(column.size) || 0;
  if (/^(DECIMAL|NUMERIC)$/i.test(name) && size) return `${name}(${size},${Number(column.digits) || 0})`;
  if (/^(CHAR|VARCHAR|NCHAR|NVARCHAR|BINARY|VARBINARY|CHARACTER)$/i.test(name) && size) return `${name}(${size})`;
  return name;
};

// The helper's metadata as Studio's Data tree wants it. With one catalog
// (the connection's) a schema is its owner (DBA); with others it is
// catalog.owner (Demo.demo), which Virtuoso also reads as a quoted name
// ("Demo.demo".customers), so the Data tree's SQL works either way.
const toTables = (answer, qualify) => {
  const label = (catalog, owner) => (qualify ? `${catalog}.${owner}` : owner);
  const key = (catalog, schema, table, column) => `${catalog}.${schema}.${table}.${column}`;
  const primary = new Map();
  (answer.primaryKeys || []).forEach((row) =>
    primary.set(key(row.catalog, row.schema, row.table, row.column), Number(row.seq) || 1),
  );
  const foreign = new Map();
  (answer.foreignKeys || []).forEach((row) => {
    const id = key(row.catalog, row.schema, row.table, row.column);
    const list = foreign.get(id) || [];
    list.push({
      name: row.name,
      schema: label(row.refCatalog || row.catalog, row.refSchema),
      tableName: row.refTable,
      columnName: row.refColumn,
      keySeq: Number(row.seq) || 1,
    });
    foreign.set(id, list);
  });
  return (answer.tables || []).map((table) => ({
    name: table.name,
    schema: label(table.catalog, table.schema),
    type: /VIEW/i.test(table.type || '') ? 'VIEW' : 'TABLE',
    columns: (table.columns || [])
      .slice()
      .sort((a, b) => Number(a.position) - Number(b.position))
      .map((column) => {
        const sequence = primary.get(key(table.catalog, table.schema, table.name, column.name)) || 0;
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
          foreignKeys: foreign.get(key(table.catalog, table.schema, table.name, column.name)) || [],
        };
      }),
  }));
};

// ------------------------------------------------------------ connector

const NAME = /^[A-Za-z_][A-Za-z0-9_$-]*$/;

const validate = async (conn) => {
  if (!hostOf(conn)) throw new Error('Host is required');
  if (conn.port !== undefined && conn.port !== '' && conn.port !== null) {
    const port = Number(conn.port);
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      throw new Error('Port must be a number between 1 and 65535');
    }
  }
  if (/^jdbc:/i.test(catalogOf(conn)) || !NAME.test(catalogOf(conn))) {
    throw new Error('Catalog is a qualifier name only, such as DB or Demo (letters, digits and _)');
  }
  const tree = String(conn.treeCatalogs || '').trim();
  if (tree && tree !== '*') {
    const bad = treeCatalogsOf(conn).find((name) => !NAME.test(name));
    if (bad) throw new Error(`"Catalogs in the Data tree" takes catalog names separated by commas, or *: "${bad}"`);
  }
  const bad = attributesOf(conn).find((part) => !/^[A-Za-z_][A-Za-z0-9_]*(\s*=\s*[^/=;]*)?$/.test(part));
  if (bad) throw new Error(`URL attributes are KEY or KEY=VALUE separated by ";" (such as SSL or TIMEOUT=60), with no "/": "${bad}"`);
  const secret = attributesOf(conn).find((part) => /^(UID|PWD)\b/i.test(part));
  if (secret) throw new Error('Put the user and password in their own fields, not in the URL attributes');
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
  const sparql = typeof sql === 'string' && firstWord(sql) === 'SPARQL';
  if (/Connection refused|connect timed out|UnknownHost|Communications Link Failure/i.test(message)) {
    hints.push('Is Virtuoso running, and is this its SQL port (ServerPort in the [Parameters] section of virtuoso.ini, 1111 by default)? The HTTP port (8890) is not the SQL port.');
  }
  if (/Bad login|28000|password/i.test(message)) {
    hints.push('Check the user and password: Virtuoso signs in its own SQL users (dba is the administrator).');
  }
  if (/SQ200|No table|SQ199|No column/.test(message) && conn) {
    hints.push(
      `Names are catalog.owner.table (DB.DBA.SYS_USERS). One- and two-part names are looked up in this connection's catalog (${catalogOf(conn)}): write the catalog for a table in another one.`,
    );
  }
  if (/SQ074|syntax error/i.test(message) && !sparql && words.includes('LIMIT')) {
    hints.push('Virtuoso SQL has no LIMIT: use SELECT TOP n ... (or TOP skip, n ...). LIMIT is for SPARQL queries.');
  }
  if (/SQ074|syntax error/i.test(message) && !sparql && (words[0] === 'PREFIX' || /\?[A-Za-z_]/.test(String(sql || '')))) {
    hints.push('A SPARQL query starts with the keyword SPARQL: SPARQL SELECT ?s WHERE { ?s ?p ?o } LIMIT 10');
  }
  if (/SR186|No permission/i.test(message) && sparql) {
    hints.push('SPARQL needs the SPARQL_SELECT role (and SPARQL_UPDATE to change data): GRANT SPARQL_UPDATE TO <user>.');
  }
  if (/^Query timeout:/.test(message) && conn && timeoutOf(conn)) {
    hints.push(`This connection's query timeout (${timeoutOf(conn)} s) ended it: raise it under Advanced settings, or leave it empty for none.`);
  }
  if (/not in the driver jar|NoClassDefFound|ClassNotFound/i.test(message)) {
    hints.push('Leave "JDBC driver jar" empty to use the Virtuoso JDBC driver inside the extension, or point it to virtjdbc4_3.jar (or virtjdbc4_2.jar).');
  }
  return hints.length ? `${message}\n${hints.join('\n')}` : message;
};

const makeConnector = (deps = {}) => {
  const findJava = deps.resolveJava || resolveJava;
  const helper = deps.runHelper || runHelper;
  const findDriver = deps.driverJarFor || driverJarFor;

  const call = async (conn, request, options) => {
    const driverJar = findDriver(conn);
    const { java } = await findJava(conn);
    return helper(java, classPathOf(driverJar), { ...request, conn: toHelperConn(conn) }, options);
  };

  // Test Connection: the driver jar and Java 11+ first, then a real
  // sign-in, the catalog, and the server's version.
  const test = async (conn) => {
    await validate(conn);
    const answer = await call(conn, { action: 'test' }, { timeoutMs: TEST_TIMEOUT_MS });
    if (!answer.ok) throw new Error(messageOf(answer.error, null, conn));
    return true;
  };

  const query = async (conn, studioSql, ctx) => {
    try {
      const paged = studioPaging(studioSql);
      const statements = splitStatements(paged.sql).map(escapeSparqlStrings);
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
    const answer = await call(
      conn,
      { action: 'schema', catalogs: treeCatalogsOf(conn), system: conn.systemTables === true },
      { timeoutMs: SCHEMA_TIMEOUT_MS },
    );
    if (!answer.ok) throw new Error(messageOf(answer.error, null, conn));
    return { tables: toTables(answer, qualifiesSchemas(conn)) };
  };

  // The server's catalogs, for the form's picker.
  const listCatalogs = async (conn) => {
    await validate(conn);
    const answer = await call(conn, { action: 'catalogs' }, { timeoutMs: TEST_TIMEOUT_MS });
    if (!answer.ok) throw new Error(messageOf(answer.error, null, conn));
    return answer.catalogs || [];
  };

  return { validate, test, query, extractSchema, listCatalogs };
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
  hostOf(a).toLowerCase() === hostOf(b).toLowerCase() && portOf(a) === portOf(b) && catalogOf(a) === catalogOf(b);

const nameHint = (conn) => (catalogOf(conn) !== DEFAULT_CATALOG ? catalogOf(conn) : conn.host || conn.name);

const agentHint = (conn) =>
  '\n\n## Dialect Specifics\nYou are connected to OpenLink Virtuoso through its SQL port. Write Virtuoso SQL: ' +
  `names are catalog.owner.table (such as DB.DBA.SYS_USERS); one- and two-part names are looked up in the current catalog (${conn ? catalogOf(conn) : DEFAULT_CATALOG}), ` +
  'and the Data tree\'s schemas are owners (or catalog.owner). Names are not case-sensitive; "double quotes" name things, \'single quotes\' are strings (\\ escapes work in them). ' +
  'Row limits: SELECT TOP n ... or SELECT TOP skip, n ...; there is no LIMIT in SQL. ' +
  'Types: INTEGER, BIGINT, DECIMAL(p,s), DOUBLE PRECISION, VARCHAR (8-bit), NVARCHAR and N\'...\' for Unicode text, LONG VARCHAR, DATE, TIME, DATETIME/TIMESTAMP, VARBINARY, IDENTITY columns. ' +
  'Functions: now(), curdate(), datediff(\'day\', a, b), dateadd(\'day\', n, d), sprintf, subseq, length, ucase, lcase, coalesce, cast. ' +
  'SPARQL runs through SQL when the statement starts with the keyword SPARQL: SPARQL SELECT ?s ?p ?o FROM <graph-iri> WHERE { ?s ?p ?o } LIMIT 10 ' +
  '(PREFIX declarations follow the keyword; SPARQL INSERT DATA { GRAPH <g> { ... } } changes data). RDF triples live in DB.DBA.RDF_QUAD; graphs are listed with SPARQL SELECT DISTINCT ?g WHERE { GRAPH ?g { ?s ?p ?o } }. ' +
  'Each run is its own session with auto-commit. Columns of type LONG NVARCHAR cannot be read through this connection: select CAST(column AS NVARCHAR).';

exports.activate = (api) => {
  const connector = makeConnector();
  // From here on Studio can save, test and query Virtuoso connections and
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
  // The form's catalog picker. It answers { ok: true, items } or
  // { ok: false, error }.
  api.ipc.handle('virtuoso:list-catalogs', async (_event, conn) => {
    try {
      return { ok: true, items: await connector.listCatalogs(conn || {}) };
    } catch (error) {
      return { ok: false, error: (error && error.message) || String(error) };
    }
  });
  api.log.info('OpenLink Virtuoso connections are available');
};

exports.deactivate = () => {
  javaCache.clear();
};

// For the extension's own tests.
exports.internals = {
  descriptor,
  toHelperConn,
  attributesOf,
  treeCatalogsOf,
  qualifiesSchemas,
  javaVersionOf,
  javaCandidates,
  resolveJava,
  javaCache,
  driverJarFor,
  classPathOf,
  runHelper,
  firstWord,
  escapeSparqlStrings,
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
  BUNDLED_DRIVER,
  JAVA_OPTIONS,
  NO_JAVA,
  MAX_ROWS,
  DEFAULT_CATALOG,
};
