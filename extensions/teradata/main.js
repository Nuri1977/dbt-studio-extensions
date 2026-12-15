// Main-process half of the Teradata extension: how Studio reaches Teradata
// Vantage.
//
// Studio does not ship native binaries, and Teradata's Node.js driver
// (teradatasql on npm) is one: it loads a native addon (koffi) and a Go
// shared library. So this extension talks to Teradata through a small
// Python script (bridge/teradata_bridge.py) run with the Python of the
// user's dbt install: the dbt-teradata adapter brings Teradata's Python
// driver (teradatasql, a wheel with the driver library inside, nothing to
// compile). Installing the adapter in Settings > dbt Core is therefore the
// only setup.
//
// A saved connection looks like:
//   { type: 'teradata', name, host, port, database, username, password,
//     logmech, tmode, sslmode, sslca, encryptdata, extraOptions,
//     schemaFilter, pythonPath }
//
// `database` is the default database. Teradata has no separate schemas:
// a database is what dbt calls a schema, and dbt builds models there.

const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const BRIDGE = path.join(__dirname, 'bridge', 'teradata_bridge.py');
const DBT_EXTENSION_ID = 'rosetta.dbt';
const DEFAULT_PORT = 1025;
const DEFAULT_TIMEOUT_MS = 10 * 60 * 1000;
const MAX_ROWS = 100000;

const LOGMECHS = ['TD2', 'LDAP'];
const TMODES = ['ANSI', 'TERA'];
const SSLMODES = ['DISABLE', 'ALLOW', 'PREFER', 'REQUIRE', 'VERIFY-CA', 'VERIFY-FULL'];

// Names are not folded: Teradata keeps the case they were created with and
// compares them without case. `TOP n` limits rows.
const SQL_RULES = { quote: 'double', folding: 'none', limit: 'top' };

// The same facts are given to `api.connections.register` in renderer.js.
const descriptor = {
  type: 'teradata',
  displayName: 'Teradata',
  capabilities: { dbt: true },
  sql: { rules: SQL_RULES },
};

const upperOr = (value, allowed, fallback) => {
  const text = String(value || '').trim().toUpperCase();
  return allowed.includes(text) ? text : fallback;
};

const logmechOf = (conn) => upperOr(conn.logmech, LOGMECHS, 'TD2');
const tmodeOf = (conn) => upperOr(conn.tmode, TMODES, 'ANSI');
const sslmodeOf = (conn) => upperOr(conn.sslmode, SSLMODES, 'PREFER');
const portOf = (conn) => Number(conn.port) || DEFAULT_PORT;
const isTrue = (value) => value === true || String(value).toLowerCase() === 'true';

// ------------------------------------------------------------------ dbt

// Teradata's own adapter (type `teradata`). It reads `port` and the other
// driver settings as text, so they are written as strings. The v2 (Rust)
// engine has no Teradata adapter.
const dbtSupport = {
  adapterType: 'teradata',
  adapterPackage: 'dbt-teradata',
  toProfileOutput: (conn, refs) => {
    const output = {
      type: 'teradata',
      host: conn.host,
      port: String(portOf(conn)),
      user: refs.env('user'),
      password: refs.env('password'),
      schema: conn.database,
      tmode: tmodeOf(conn),
      logmech: logmechOf(conn),
      threads: 4,
    };
    const sslmode = sslmodeOf(conn);
    if (sslmode !== 'PREFER') output.sslmode = sslmode;
    if (conn.sslca) output.sslca = conn.sslca;
    if (isTrue(conn.encryptdata)) output.encryptdata = 'true';
    return output;
  },
  fromProfileOutput: (output) => ({
    host: output.host || output.server,
    port: Number(output.port) || DEFAULT_PORT,
    database: output.schema || output.database || '',
    logmech: upperOr(output.logmech, LOGMECHS, 'TD2'),
    tmode: upperOr(output.tmode, TMODES, 'ANSI'),
    sslmode: upperOr(output.sslmode, SSLMODES, 'PREFER'),
    sslca: output.sslca || '',
    encryptdata: isTrue(output.encryptdata),
  }),
};

// ------------------------------------------------------------- Rosetta

// Teradata's JDBC driver (Maven com.teradata.jdbc:terajdbc). Its settings
// follow the host as NAME=value pairs separated by commas; a value with a
// comma or a quote is put in single quotes, with quotes doubled.
const jdbcValue = (value) => {
  const text = String(value);
  return /[,'=\s]/.test(text) ? `'${text.replace(/'/g, "''")}'` : text;
};

const rosettaSupport = {
  toJdbcUrl: (conn) => {
    const options = [['DBS_PORT', portOf(conn)]];
    if (conn.database) options.push(['DATABASE', conn.database]);
    options.push(['TMODE', tmodeOf(conn)]);
    if (logmechOf(conn) !== 'TD2') options.push(['LOGMECH', logmechOf(conn)]);
    const sslmode = sslmodeOf(conn);
    if (sslmode !== 'PREFER') options.push(['SSLMODE', sslmode]);
    if (conn.sslca) options.push(['SSLCA', conn.sslca]);
    if (isTrue(conn.encryptdata)) options.push(['ENCRYPTDATA', 'ON']);
    options.push(['CHARSET', 'UTF8']);
    const text = options.map(([key, value]) => `${key}=${jdbcValue(value)}`).join(',');
    return `jdbc:teradata://${conn.host}/${text}`;
  },
};

// --------------------------------------------------------- the bridge

// Finds the Python to run the bridge with: the one the connection names,
// else the one of Studio's dbt install (dbt's venv holds the adapter and,
// with it, the driver).
const pythonNextTo = (executable) => {
  const folder = path.dirname(executable);
  const names = process.platform === 'win32' ? ['python.exe'] : ['python3', 'python'];
  return names.map((name) => path.join(folder, name)).find(fs.existsSync);
};

const makeResolvePython = (api) => async (conn) => {
  if (conn.pythonPath) {
    if (!fs.existsSync(conn.pythonPath)) {
      throw new Error(`Python not found at ${conn.pythonPath}`);
    }
    return conn.pythonPath;
  }
  const dbt = api.extensions.getExports(DBT_EXTENSION_ID);
  const runtime = dbt && (await dbt.getRuntime());
  const python =
    runtime && runtime.executablePath ? pythonNextTo(runtime.executablePath) : undefined;
  if (!python) {
    throw new Error(
      'No Python with the Teradata driver was found. Install dbt Core (the ' +
        'Python engine) and the dbt-teradata adapter in Settings > dbt Core, ' +
        "or set the Python executable in this connection's advanced settings.",
    );
  }
  return python;
};

// Runs one request through the bridge. Resolves with the bridge's answer
// ({ ok, ... }). `onCancelable` gets the function that stops it.
const runBridge = (python, request, options = {}) =>
  new Promise((resolve, reject) => {
    // -I: isolated mode, so the user's PYTHON* variables and the current
    // folder cannot change which modules the bridge loads.
    const child = spawn(python, ['-I', BRIDGE], {
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
      shell: false,
    });
    let stdout = '';
    let stderr = '';
    let cancelled = false;
    let settled = false;
    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      fn(value);
    };
    const timer = setTimeout(() => {
      child.kill();
      finish(reject, new Error('Teradata did not answer in time'));
    }, options.timeoutMs || DEFAULT_TIMEOUT_MS);

    if (options.onCancelable) {
      options.onCancelable(() => {
        cancelled = true;
        child.kill();
      });
    }

    child.stdout.on('data', (chunk) => {
      stdout += chunk;
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk;
    });
    child.on('error', (error) =>
      finish(reject, new Error(`Could not start Python: ${error.message}`)),
    );
    child.on('close', (code) => {
      if (cancelled) {
        finish(resolve, { ok: false, error: 'Query cancelled' });
        return;
      }
      try {
        finish(resolve, JSON.parse(stdout));
      } catch {
        const detail = stderr.trim() || stdout.trim() || `exit code ${code}`;
        finish(reject, new Error(`The Teradata bridge failed: ${detail}`));
      }
    });
    // A closed stdin (the process died at once) is reported on 'close'.
    child.stdin.on('error', () => {});
    child.stdin.end(JSON.stringify(request));
  });

// ------------------------------------------------------- the connector

const validate = async (conn) => {
  if (!conn.host) throw new Error('Host is required');
  if (conn.port && !Number.isInteger(Number(conn.port))) {
    throw new Error('Port must be a number');
  }
  if (conn.logmech && !LOGMECHS.includes(String(conn.logmech).toUpperCase())) {
    throw new Error(`Sign-in method must be one of ${LOGMECHS.join(', ')}`);
  }
};

const makeConnector = (api, deps = {}) => {
  const resolvePython = deps.resolvePython || makeResolvePython(api);
  const bridge = deps.runBridge || runBridge;

  const call = async (conn, request, options) => {
    const python = await resolvePython(conn);
    return bridge(python, { ...request, conn }, options);
  };

  const test = async (conn) => {
    const answer = await call(conn, { action: 'test' }, { timeoutMs: 90000 });
    if (!answer.ok) throw new Error(answer.error);
    return true;
  };

  const query = async (conn, studioSql, ctx) => {
    const sql = studioPaging(studioSql);
    try {
      const answer = await call(
        conn,
        { action: 'query', sql, maxRows: MAX_ROWS },
        { onCancelable: ctx && ctx.onCancelable },
      );
      if (!answer.ok) return { success: false, error: answer.error };
      if (answer.truncated) {
        api.log.warn(`Result cut at ${MAX_ROWS} rows`);
      }
      const data = answer.rows.map((row) =>
        Object.fromEntries(answer.fields.map((name, i) => [name, row[i]])),
      );
      return {
        success: true,
        data,
        fields: answer.fields.map((name) => ({ name, type: -1 })),
        rowCount: answer.fields.length ? data.length : answer.rowCount,
      };
    } catch (error) {
      return { success: false, error: error.message || String(error) };
    }
  };

  const extractSchema = async (conn) => {
    const answer = await call(conn, { action: 'schema' });
    if (!answer.ok) throw new Error(answer.error);
    return { tables: answer.tables };
  };

  return { validate, test, query, extractSchema };
};

const sameTarget = (a, b) =>
  (a.host || '').toLowerCase() === (b.host || '').toLowerCase() &&
  portOf(a) === portOf(b) &&
  (a.database || '').toLowerCase() === (b.database || '').toLowerCase();

const agentHint = () =>
  '\n\n## Dialect Specifics\nYou are connected to Teradata Vantage. Use ' +
  'Teradata SQL: double quotes for identifiers, `SELECT TOP n` or ' +
  '`SAMPLE n` to limit rows (there is no LIMIT), databases in place of ' +
  'schemas (`database.table`), `SELECT 1` needs no FROM, `DATE` and ' +
  '`CURRENT_TIMESTAMP` for the date and time, and `QUALIFY` to filter on ' +
  'window functions. HELP TABLE, HELP DATABASE and SHOW TABLE describe objects.';

exports.activate = (api) => {
  const connector = makeConnector(api);

  api.connections.register({
    descriptor,
    ...connector,
    sameTarget,
    nameHint: (conn) => conn.database || conn.host || conn.name,
    agentHint,
    integrations: {
      'rosetta.dbt': dbtSupport,
      'rosetta.rosetta-cli': rosettaSupport,
    },
  });

  api.log.info('Teradata connections are available');
};

// For the extension's own tests.
exports.internals = {
  studioPaging,
  descriptor,
  dbtSupport,
  rosettaSupport,
  makeConnector,
  makeResolvePython,
  runBridge,
  validate,
  sameTarget,
  BRIDGE,
  LOGMECHS,
  TMODES,
  SSLMODES,
};

// ------------------------------------------------- Studio's notebook row cap
// Studio's notebooks cap a SELECT with ANSI-style wrappers:
//   SELECT * FROM (\n<query>\n) AS rs_result LIMIT <n>
//   SELECT * FROM (<query>) AS subquery [ORDER BY ...] LIMIT <n> OFFSET <m>
// Studio has no hook for a database to give its own form, so the query
// function rewrites these two (and only these two) into this database's SQL.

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
    } else if (c === "'" || c === '"' || c === '`' || c === '[') {
      const close = c === '[' ? ']' : c;
      let j = i + 1;
      while (j < sql.length) {
        if (sql[j] === close) {
          if (close !== ']' && sql[j + 1] === close) {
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
      while (j < sql.length && /[A-Za-z0-9_$#@]/.test(sql[j])) j += 1;
      if (depth === 0) words.push(sql.slice(i, j).toUpperCase());
      i = j;
    } else {
      i += 1;
    }
  }
  return words;
}

function clausesOf(body) {
  const words = topLevelWords(body);
  const has = (w) => words.includes(w);
  const orderBy = words.some((w, k) => w === 'ORDER' && words[k + 1] === 'BY');
  return {
    first: words[0] || '',
    orderBy,
    paging: has('LIMIT') || has('OFFSET') || has('FETCH') || has('TOP') || has('SAMPLE'),
  };
}

const ROW_CAP_WRAPPER = /^SELECT \* FROM \(\n([\s\S]*)\n\) AS rs_result LIMIT (\d+)$/;
const PAGED_WRAPPER = /^SELECT \* FROM \(([\s\S]*)\) AS subquery( ORDER BY [\s\S]+)? LIMIT (\d+) OFFSET (\d+)$/;

// Teradata has no LIMIT and no ORDER BY in a derived table: cap with TOP,
// on the query itself when it sorts.
function studioPaging(sql) {
  if (typeof sql !== 'string') return sql;
  const cap = ROW_CAP_WRAPPER.exec(sql);
  if (!cap) return sql;
  const [, body, n] = cap;
  const c = clausesOf(body);
  const words = topLevelWords(body);
  const setOp = ['UNION', 'INTERSECT', 'EXCEPT', 'MINUS'].some((w) => words.includes(w));
  if (c.paging || c.first === 'WITH' || setOp) return body;
  if (c.orderBy) {
    if (c.first !== 'SELECT') return body;
    return body.replace(
      /^((?:\s|--[^\n]*(?:\n|$)|\/\*[\s\S]*?\*\/)*SELECT)(\s+DISTINCT\b)?/i,
      (all, select, distinct) => `${select}${distinct || ''} TOP ${n}`,
    );
  }
  return `SELECT TOP ${n} * FROM (\n${body}\n) AS rs_result`;
}
