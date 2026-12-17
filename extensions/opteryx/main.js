// Main-process half of the Opteryx extension: how Studio runs Opteryx.
//
// Opteryx is an SQL engine that runs inside a Python process and queries
// files (Parquet, CSV, JSONL, Avro, ORC, Arrow, Excel...) where they lie.
// There is no server: a connection is a folder of data files. Each test,
// query and Data tree read runs a small Python script
// (bridge/opteryx_bridge.py) with a Python that has the `opteryx` package
// from PyPI. Studio ships no native binaries, so the user's Python brings
// Opteryx: `python -m pip install opteryx`.
//
// A saved connection looks like:
//   { type: 'opteryx', name, dataPath, schemaName, showSamples, pythonPath }
//
// There is no dbt profile: the one dbt adapter for Opteryx (dbt-opteryx)
// talks to the hosted Opteryx service over HTTP, not to a local folder.

const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const BRIDGE = path.join(__dirname, 'bridge', 'opteryx_bridge.py');
const DBT_EXTENSION_ID = 'rosetta.dbt';
const DEFAULT_TIMEOUT_MS = 10 * 60 * 1000;
const MAX_ROWS = 100000;
const DEFAULT_SCHEMA = 'data';
const SAMPLES_SCHEMA = 'samples';

// Opteryx quotes names with backticks ("text" is a string), and keeps
// their case.
const SQL_RULES = { quote: 'backtick', folding: 'none', limit: 'limit' };

// The same facts are given to `api.connections.register` in renderer.js.
const descriptor = {
  type: 'opteryx',
  displayName: 'Opteryx',
  capabilities: { dbt: false },
  sql: { rules: SQL_RULES },
};

// --------------------------------------------------------- the bridge

const pythonNextTo = (executable) => {
  const folder = path.dirname(executable);
  const names = process.platform === 'win32' ? ['python.exe'] : ['python3', 'python'];
  return names.map((name) => path.join(folder, name)).find(fs.existsSync);
};

// A python3 (or python) on the PATH, without running a shell.
const pythonOnPath = (env = process.env) => {
  const names = process.platform === 'win32' ? ['python.exe'] : ['python3', 'python'];
  const folders = String(env.PATH || env.Path || '')
    .split(path.delimiter)
    .filter(Boolean);
  for (const name of names) {
    for (const folder of folders) {
      const candidate = path.join(folder, name);
      if (fs.existsSync(candidate)) return candidate;
    }
  }
  return undefined;
};

// Finds the Python to run the bridge with: the one the connection names,
// else the one of Studio's dbt install, else python3 on the PATH.
const makeResolvePython = (api, deps = {}) => async (conn) => {
  if (conn.pythonPath) {
    if (!fs.existsSync(conn.pythonPath)) {
      throw new Error(`Python not found at ${conn.pythonPath}`);
    }
    return conn.pythonPath;
  }
  const dbt = api.extensions && api.extensions.getExports(DBT_EXTENSION_ID);
  const runtime = dbt && typeof dbt.getRuntime === 'function' && (await dbt.getRuntime());
  const python =
    (runtime && runtime.executablePath && pythonNextTo(runtime.executablePath)) ||
    (deps.pythonOnPath || pythonOnPath)();
  if (!python) {
    throw new Error(
      'No Python was found. Install Python 3.10 or later and the opteryx ' +
        'package (python -m pip install opteryx), then set the Python ' +
        "executable in this connection's advanced settings.",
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
      finish(reject, new Error('Opteryx did not answer in time'));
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
        const answer = JSON.parse(stdout);
        if (stderr.trim() && options.onLog) options.onLog(stderr.trim());
        finish(resolve, answer);
      } catch {
        const detail = stderr.trim() || stdout.trim() || `exit code ${code}`;
        finish(reject, new Error(`The Opteryx bridge failed: ${detail}`));
      }
    });
    // A closed stdin (the process died at once) is reported on 'close'.
    child.stdin.on('error', () => {});
    child.stdin.end(JSON.stringify(request));
  });

// ------------------------------------------------- Studio's notebook row cap
// Studio's notebooks cap a statement with a wrapper:
//   SELECT * FROM (\n<query>\n) AS rs_result LIMIT <n>
// Opteryx refuses a `;` inside it, a WITH inside a derived table and a SHOW
// or EXPLAIN as one. So a plain SELECT stays wrapped (without its `;`), and
// anything else runs as it is, with the bridge stopping at <n> rows.

const ROW_CAP_WRAPPER = /^SELECT \* FROM \(\n([\s\S]*)\n\) AS rs_result LIMIT (\d+)$/;

// The first word of `sql`, past leading comments, in upper case.
const firstWord = (sql) => {
  const text = String(sql || '')
    .replace(/^(\s+|--[^\n]*(\n|$)|\/\*[\s\S]*?\*\/)+/, '');
  const match = /^[A-Za-z]+/.exec(text);
  return match ? match[0].toUpperCase() : '';
};

// The statement to run and the most rows to return.
const prepareSql = (sql, maxRows = MAX_ROWS) => {
  const text = String(sql == null ? '' : sql);
  const cap = ROW_CAP_WRAPPER.exec(text);
  if (!cap) return { sql: text.replace(/[\s;]+$/, ''), maxRows };
  const body = cap[1].replace(/[\s;]+$/, '');
  const limit = Math.min(Number(cap[2]), maxRows);
  if (firstWord(body) === 'SELECT') {
    return { sql: `SELECT * FROM (\n${body}\n) AS rs_result LIMIT ${cap[2]}`, maxRows };
  }
  return { sql: body, maxRows: limit };
};

// ------------------------------------------------------- the connector

const validate = async (conn) => {
  if (!conn.dataPath || !String(conn.dataPath).trim()) {
    throw new Error('Data folder is required');
  }
  const schema = String(conn.schemaName || '').trim();
  if (schema && !/^[A-Za-z_][A-Za-z0-9_]*$/.test(schema)) {
    throw new Error('Schema name must be letters, digits and underscores, starting with a letter');
  }
  if (schema.toLowerCase() === SAMPLES_SCHEMA) {
    throw new Error(`The schema name "${SAMPLES_SCHEMA}" is kept for the sample datasets`);
  }
};

const makeConnector = (api, deps = {}) => {
  const resolvePython = deps.resolvePython || makeResolvePython(api);
  const bridge = deps.runBridge || runBridge;
  const onLog = (text) => api.log.warn(text);

  const call = async (conn, request, options = {}) => {
    const python = await resolvePython(conn);
    return bridge(python, { ...request, conn }, { onLog, ...options });
  };

  const test = async (conn) => {
    await validate(conn);
    const answer = await call(conn, { action: 'test' }, { timeoutMs: 60000 });
    if (!answer.ok) throw new Error(answer.error);
    return true;
  };

  const query = async (conn, sql, ctx) => {
    try {
      const prepared = prepareSql(sql);
      const answer = await call(
        conn,
        { action: 'query', sql: prepared.sql, maxRows: prepared.maxRows },
        { onCancelable: ctx && ctx.onCancelable },
      );
      if (!answer.ok) return { success: false, error: answer.error };
      if (answer.truncated && prepared.maxRows === MAX_ROWS) {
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
    const answer = await call(conn, { action: 'schema' }, { timeoutMs: 5 * 60 * 1000 });
    if (!answer.ok) throw new Error(answer.error);
    return { tables: answer.tables };
  };

  return { validate, test, query, extractSchema };
};

const normalFolder = (folder) => path.resolve(String(folder || '')).replace(/[\\/]+$/, '');

const sameTarget = (a, b) => {
  const left = normalFolder(a.dataPath);
  const right = normalFolder(b.dataPath);
  return process.platform === 'win32' || process.platform === 'darwin'
    ? left.toLowerCase() === right.toLowerCase()
    : left === right;
};

const nameHint = (conn) => path.basename(normalFolder(conn.dataPath)) || conn.name;

const agentHint = () =>
  '\n\n## Dialect Specifics\nYou are connected to Opteryx, an SQL engine that ' +
  'reads files in place; it is read-only (SELECT, SHOW COLUMNS, EXPLAIN; no ' +
  'CREATE, INSERT or UPDATE). Each data file of the connection\'s folder is a ' +
  `table, named after the file without its extension, in the schema \`${DEFAULT_SCHEMA}\` ` +
  '(or the schema name the connection sets): `customers` or ' +
  `\`${DEFAULT_SCHEMA}.customers\` for customers.parquet. A file can also be read by its ` +
  "path in single quotes (`FROM 'sales/2026.csv'`, wildcards allowed). Quote " +
  'names with backticks; "text" is a string. Use `LIMIT n`. Integer types are ' +
  'INTEGER (64-bit) and DOUBLE; CAST to INTEGER, VARCHAR, DOUBLE, DECIMAL, DATE, ' +
  'TIMESTAMP. A WITH query cannot be put inside a subquery. Sample datasets: ' +
  `$planets, $satellites, $astronauts, $missions (also \`${SAMPLES_SCHEMA}.$planets\`). A ` +
  'column of a join is named `alias.column` in the result.';

exports.activate = (api) => {
  const connector = makeConnector(api);

  api.connections.register({
    descriptor,
    ...connector,
    sameTarget,
    nameHint,
    agentHint,
  });

  api.log.info('Opteryx connections are available');
};

// For the extension's own tests.
exports.internals = {
  descriptor,
  makeConnector,
  makeResolvePython,
  pythonOnPath,
  runBridge,
  validate,
  sameTarget,
  nameHint,
  agentHint,
  prepareSql,
  firstWord,
  BRIDGE,
  SQL_RULES,
};
