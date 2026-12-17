// Main-process half of the Apache DataFusion extension: how Studio runs
// DataFusion.
//
// DataFusion is a query engine that runs inside a process; there is no
// server to connect to. A connection here is a folder of data files:
// every Parquet, CSV, TSV, JSON lines, Arrow IPC or Avro file in it becomes
// a table named after the file, and every subfolder of such files one more
// table (a partitioned dataset) or, if the connection says so, a schema.
//
// Studio does not ship native binaries, and DataFusion is one (Rust). Its
// Python package (`pip install datafusion`, from PyPI) brings it ready
// built for every platform, so this extension runs a small Python script
// (bridge/datafusion_bridge.py) for each test, query and Data tree read,
// with the Python the connection names, else the one of the user's dbt
// install, else python3 or python on PATH: the first of the last two that
// has the package. Stop kills the script's process.
//
// A saved connection looks like:
//   { type: 'datafusion', name, folder, subfolders: 'tables' | 'schemas',
//     csvDelimiter, csvHeader, tables, initSql, pythonPath }

const fs = require('fs');
const path = require('path');
const { spawn, spawnSync } = require('child_process');

const BRIDGE = path.join(__dirname, 'bridge', 'datafusion_bridge.py');
const DBT_EXTENSION_ID = 'rosetta.dbt';
const DEFAULT_TIMEOUT_MS = 10 * 60 * 1000;
const MAX_ROWS = 100000;
const LIST_CHANNEL = 'datafusion:list-tables';
const PICK_CHANNEL = 'datafusion:pick-folder';
const INSTALL_HINT = 'pip install datafusion';

// The same facts are given to `api.connections.register` in renderer.js.
// There is no maintained dbt adapter for DataFusion (dbt-datafusion had
// one release, for dbt 1.2, in 2022), so the connection has no dbt profile.
const descriptor = {
  type: 'datafusion',
  displayName: 'Apache DataFusion',
  aliases: ['datafusion', 'arrow-datafusion', 'apache-datafusion'],
  capabilities: { dbt: false },
  sql: { rules: { quote: 'double', folding: 'lower', limit: 'limit' } },
};

const trimmed = (value) => (value == null ? '' : String(value).trim());

// ------------------------------------------------------------- Python

const exists = (file) => {
  try {
    return fs.statSync(file).isFile();
  } catch {
    return false;
  }
};

const pythonNames = (platform = process.platform) =>
  platform === 'win32' ? ['python.exe', 'python3.exe'] : ['python3', 'python'];

// The Python in a folder: the folder itself, its bin/ (a virtual
// environment) or, on Windows, its Scripts\.
const pythonIn = (folder, platform = process.platform) => {
  const places = [folder, path.join(folder, platform === 'win32' ? 'Scripts' : 'bin')];
  for (const place of places) {
    const found = pythonNames(platform)
      .map((name) => path.join(place, name))
      .find(exists);
    if (found) return found;
  }
  return undefined;
};

// The connection's own setting: a python program, or a folder with one.
const pythonFromSetting = (setting, platform = process.platform) => {
  const value = trimmed(setting);
  if (exists(value)) return value;
  let isFolder = false;
  try {
    isFolder = fs.statSync(value).isDirectory();
  } catch {
    isFolder = false;
  }
  const found = isFolder ? pythonIn(value, platform) : undefined;
  if (!found) throw new Error(`Python not found at ${value}`);
  return found;
};

// python3 / python on PATH.
const pythonsOnPath = (envPath = process.env.PATH || '', platform = process.platform) => {
  const found = [];
  for (const folder of envPath.split(path.delimiter).filter(Boolean)) {
    for (const name of pythonNames(platform)) {
      const file = path.join(folder, name);
      if (exists(file) && !found.includes(file)) found.push(file);
    }
  }
  return found;
};

// Whether a Python can import datafusion. Asked once per Python and
// Studio session (a pip install while Studio runs is seen after a restart,
// or at once when the Python is set in the connection).
const probeCache = new Map();
const hasDataFusion = (python) => {
  if (!probeCache.has(python)) {
    const run = spawnSync(python, ['-I', '-c', 'import datafusion'], {
      timeout: 60000,
      windowsHide: true,
      stdio: 'ignore',
    });
    probeCache.set(python, run.status === 0);
  }
  return probeCache.get(python);
};

const makeResolvePython = (api, deps = {}) => {
  const probe = deps.hasDataFusion || hasDataFusion;
  const onPath = deps.pythonsOnPath || (() => pythonsOnPath());
  return async (conn) => {
    // Set in the connection: always that one, so its own error (no
    // datafusion package) reaches the user.
    if (trimmed(conn.pythonPath)) return pythonFromSetting(conn.pythonPath);
    const candidates = [];
    const dbt = api.extensions && api.extensions.getExports(DBT_EXTENSION_ID);
    const runtime = dbt && typeof dbt.getRuntime === 'function' ? await dbt.getRuntime() : null;
    if (runtime && runtime.executablePath) {
      const next = pythonIn(path.dirname(runtime.executablePath));
      if (next) candidates.push(next);
    }
    onPath().forEach((python) => {
      if (!candidates.includes(python)) candidates.push(python);
    });
    const ready = candidates.find((python) => probe(python));
    if (ready) return ready;
    if (candidates.length) {
      // None has the package: run the first, whose answer says how to
      // install it into that Python.
      return candidates[0];
    }
    throw new Error(
      'No Python was found. Install Python 3.10 or later and DataFusion ' +
        `(${INSTALL_HINT}), or set the Python executable in this ` +
        "connection's advanced settings.",
    );
  };
};

// ---------------------------------------------------------- the bridge

// Runs one request through the bridge. Resolves with the bridge's answer
// ({ ok, ... }). `onCancelable` gets the function that stops it.
const runBridge = (python, request, options = {}) =>
  new Promise((resolve, reject) => {
    // -I: isolated mode, so the user's PYTHON* variables and the current
    // folder cannot change which modules the bridge loads.
    const child = spawn(python, ['-I', options.bridge || BRIDGE], {
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
      shell: false,
    });
    let stdout = '';
    let stderr = '';
    let cancelled = false;
    let settled = false;
    let killTimer = null;
    // DataFusion's worker threads end with the process; a process that
    // ignores the polite signal gets the hard one after two seconds.
    const stop = () => {
      child.kill();
      killTimer = setTimeout(() => child.kill('SIGKILL'), 2000);
      if (killTimer.unref) killTimer.unref();
    };
    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      fn(value);
    };
    const timer = setTimeout(() => {
      stop();
      finish(reject, new Error('DataFusion did not answer in time'));
    }, options.timeoutMs || DEFAULT_TIMEOUT_MS);

    if (options.onCancelable) {
      options.onCancelable(() => {
        cancelled = true;
        stop();
        // Answer at once; the process ends in the background.
        finish(resolve, { ok: false, error: 'Query cancelled' });
      });
    }

    child.stdout.on('data', (chunk) => {
      stdout += chunk;
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk;
    });
    child.on('error', (error) =>
      finish(reject, new Error(`Could not start Python (${python}): ${error.message}`)),
    );
    child.on('close', (code) => {
      clearTimeout(killTimer);
      if (cancelled) {
        finish(resolve, { ok: false, error: 'Query cancelled' });
        return;
      }
      try {
        finish(resolve, JSON.parse(stdout));
      } catch {
        const detail = stderr.trim() || stdout.trim() || `exit code ${code}`;
        finish(reject, new Error(`The DataFusion bridge failed: ${detail}`));
      }
    });
    // A closed stdin (the process died at once) is reported on 'close'.
    child.stdin.on('error', () => {});
    child.stdin.end(JSON.stringify(request));
  });

// ------------------------------------------------------- the connector

// The connection as the bridge reads it: only the fields it uses.
const toBridgeConn = (conn) => ({
  folder: trimmed(conn.folder),
  subfolders: conn.subfolders === 'schemas' ? 'schemas' : 'tables',
  csvDelimiter: conn.csvDelimiter == null || conn.csvDelimiter === '' ? ',' : String(conn.csvDelimiter),
  csvHeader: conn.csvHeader !== false,
  tables: trimmed(conn.tables),
  initSql: conn.initSql == null ? '' : String(conn.initSql),
});

const validate = async (conn) => {
  if (!trimmed(conn.folder)) throw new Error('Data folder is required');
  const delimiter = conn.csvDelimiter == null ? '' : String(conn.csvDelimiter);
  if (delimiter && delimiter.length !== 1 && !/^(\\t|tab)$/i.test(delimiter)) {
    throw new Error('The CSV delimiter must be one character (or \\t for a tab)');
  }
};

const makeConnector = (api, deps = {}) => {
  const resolvePython = deps.resolvePython || makeResolvePython(api);
  const bridge = deps.runBridge || runBridge;

  const call = async (conn, request, options) => {
    await validate(conn);
    const python = await resolvePython(conn);
    return bridge(python, { ...request, conn: toBridgeConn(conn) }, options);
  };

  const test = async (conn) => {
    const answer = await call(conn, { action: 'test' }, { timeoutMs: 120000 });
    if (!answer.ok) throw new Error(answer.error);
    return true;
  };

  const query = async (conn, sql, ctx) => {
    try {
      const answer = await call(
        conn,
        { action: 'query', sql, maxRows: MAX_ROWS },
        { onCancelable: ctx && ctx.onCancelable },
      );
      if (!answer.ok) return { success: false, error: answer.error };
      if (answer.truncated && api.log) {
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
      return { success: false, error: (error && error.message) || String(error) };
    }
  };

  const extractSchema = async (conn) => {
    const answer = await call(conn, { action: 'schema' }, { timeoutMs: 120000 });
    if (!answer.ok) throw new Error(answer.error);
    return { tables: answer.tables };
  };

  // The tables the folder gives, for the form's "List tables" button.
  const listTables = async (conn) => {
    const answer = await call(conn, { action: 'files' }, { timeoutMs: 60000 });
    if (!answer.ok) throw new Error(answer.error);
    return answer.items;
  };

  return { validate, test, query, extractSchema, listTables };
};

// The same folder (and layout) is the same data.
const sameTarget = (a, b) =>
  path.resolve(trimmed(a.folder) || '.') === path.resolve(trimmed(b.folder) || '.') &&
  (a.subfolders === 'schemas') === (b.subfolders === 'schemas');

const nameHint = (conn) => path.basename(trimmed(conn.folder)) || conn.name;

const agentHint = () =>
  '\n\n## Dialect Specifics\nYou are connected to Apache DataFusion, a query ' +
  'engine over local files: each Parquet, CSV, JSON or Arrow file of the ' +
  'data folder is a table named after the file (lower case, in schema ' +
  'public). Use DataFusion SQL, close to PostgreSQL: double quotes for ' +
  'identifiers (unquoted names fold to lower case), LIMIT n, `::` casts, ' +
  "date_trunc, to_timestamp, regexp_like, array functions, and `arrow_typeof(x)`. " +
  'Each run is a new session: a CREATE VIEW lasts for that run only. ' +
  'There are no indexes or keys.';

// The folder picker of the form, through Electron's own dialog.
const defaultPickFolder = async (current) => {
  // Studio's main process runs in Electron.
  // eslint-disable-next-line global-require
  const { dialog, BrowserWindow } = require('electron');
  const window = BrowserWindow.getFocusedWindow();
  const options = {
    title: 'Data folder for DataFusion',
    properties: ['openDirectory'],
    ...(trimmed(current) ? { defaultPath: trimmed(current) } : {}),
  };
  const answer = window ? await dialog.showOpenDialog(window, options) : await dialog.showOpenDialog(options);
  return answer.canceled || !answer.filePaths.length ? null : answer.filePaths[0];
};

const registerChannels = (api, connector, pickFolder = defaultPickFolder) => {
  if (!api.ipc || typeof api.ipc.handle !== 'function') return;
  // Answers { ok: true, items } or { ok: false, error }.
  api.ipc.handle(LIST_CHANNEL, async (_event, conn) => {
    try {
      return { ok: true, items: await connector.listTables(conn || {}) };
    } catch (error) {
      return { ok: false, error: (error && error.message) || String(error) };
    }
  });
  // Answers { ok: true, path } or { ok: false, cancelled | error }.
  api.ipc.handle(PICK_CHANNEL, async (_event, current) => {
    try {
      const picked = await pickFolder(current);
      return picked ? { ok: true, path: picked } : { ok: false, cancelled: true };
    } catch (error) {
      return { ok: false, error: (error && error.message) || String(error) };
    }
  });
};

exports.activate = (api, deps = {}) => {
  const connector = makeConnector(api, deps);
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
  registerChannels(api, connector, deps.pickFolder);
  api.log.info('Apache DataFusion connections are available');
};

exports.deactivate = () => {
  probeCache.clear();
};

// For the extension's own tests.
exports.internals = {
  descriptor,
  BRIDGE,
  LIST_CHANNEL,
  PICK_CHANNEL,
  MAX_ROWS,
  makeConnector,
  makeResolvePython,
  pythonIn,
  pythonFromSetting,
  pythonsOnPath,
  probeCache,
  registerChannels,
  runBridge,
  toBridgeConn,
  validate,
  sameTarget,
  nameHint,
  agentHint,
};
