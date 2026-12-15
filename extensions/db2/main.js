// Main-process half of the IBM Db2 extension: how Studio reaches Db2.
//
// Two databases are added:
//   db2   IBM Db2 for Linux, UNIX and Windows (and Db2 for z/OS)
//   db2i  IBM Db2 for i (IBM i, AS/400)
//
// Studio does not ship native binaries, and Node's Db2 driver (ibm_db) is
// one. So this extension talks to Db2 through a small Python script
// (bridge/db2_bridge.py) run with the Python of the user's dbt install:
// the dbt adapters for Db2 bring the drivers with them (ibm-dbt-db2 brings
// ibm_db with IBM's CLI driver; dbt-db2fori brings pyodbc). Installing the
// adapter in Settings > dbt Core is therefore the only setup for Db2 LUW.
//
// A saved connection looks like:
//   { type: 'db2', name, host, port, database, schema, username, password,
//     ssl, sslServerCertificate, extraOptions, schemaFilter, pythonPath }
//   { type: 'db2i', name, host, database, schema, username, password,
//     odbcDriver, schemaFilter, pythonPath }

const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const BRIDGE = path.join(__dirname, 'bridge', 'db2_bridge.py');
const DBT_EXTENSION_ID = 'rosetta.dbt';
const DEFAULT_TIMEOUT_MS = 10 * 60 * 1000;
const MAX_ROWS = 100000;

const SQL_RULES = { quote: 'double', folding: 'upper', limit: 'fetch' };

// The same facts are given to `api.connections.register` in renderer.js.
const descriptors = {
  db2: {
    type: 'db2',
    displayName: 'IBM Db2',
    capabilities: { dbt: true },
    sql: { rules: SQL_RULES },
  },
  db2i: {
    type: 'db2i',
    displayName: 'IBM Db2 for i',
    capabilities: { dbt: true },
    sql: { rules: SQL_RULES },
  },
};

// ------------------------------------------------------------------ dbt

// IBM's own adapter (type `db2`), listed in dbt's docs. Needs dbt Core
// 1.11; the v2 (Rust) engine has no Db2 adapter.
const db2DbtSupport = {
  adapterType: 'db2',
  adapterPackage: 'ibm-dbt-db2',
  toProfileOutput: (conn, refs) => {
    const output = {
      type: 'db2',
      host: conn.host,
      port: Number(conn.port) || 50000,
      database: conn.database,
      schema: conn.schema,
      username: refs.env('user'),
      password: refs.env('password'),
      threads: 4,
    };
    if (conn.ssl) {
      output.security = 'SSL';
      if (conn.sslServerCertificate) {
        output.ssl_server_certificate = conn.sslServerCertificate;
      }
    }
    return output;
  },
  fromProfileOutput: (output) => ({
    host: output.host,
    port: Number(output.port) || 50000,
    database: output.database,
    schema: output.schema,
    ssl: String(output.security || '').toUpperCase() === 'SSL',
    sslServerCertificate: output.ssl_server_certificate || '',
  }),
};

// The community adapter for Db2 for i (type `db2_for_i`), over ODBC.
const db2iDbtSupport = {
  adapterType: 'db2_for_i',
  adapterPackage: 'dbt-db2fori',
  toProfileOutput: (conn, refs) => {
    const output = {
      type: 'db2_for_i',
      driver: conn.odbcDriver || 'IBM i Access ODBC Driver',
      system: conn.host,
      username: refs.env('user'),
      password: refs.env('password'),
      schema: conn.schema,
      threads: 4,
    };
    if (conn.database) output.database = conn.database;
    return output;
  },
  fromProfileOutput: (output) => ({
    host: output.system,
    database: output.database || '',
    schema: output.schema,
    odbcDriver: output.driver || 'IBM i Access ODBC Driver',
  }),
};

// ------------------------------------------------------------- Rosetta

// IBM's JDBC driver (db2jcc) for Db2 LUW and z/OS.
const db2RosettaSupport = {
  toJdbcUrl: (conn, refs) => {
    const port = Number(conn.port) || 50000;
    const options = [];
    if (conn.schema) options.push(`currentSchema=${refs.ref('schema')}`);
    if (conn.ssl) options.push('sslConnection=true');
    const suffix = options.length ? `:${options.join(';')};` : '';
    return `jdbc:db2://${conn.host}:${port}/${conn.database}${suffix}`;
  },
};

// The open-source Toolbox for Java driver (jt400) for Db2 for i.
const db2iRosettaSupport = {
  toJdbcUrl: (conn, refs) => {
    const options = ['naming=sql'];
    if (conn.schema) options.push(`libraries=${refs.ref('schema')}`);
    return `jdbc:as400://${conn.host};${options.join(';')}`;
  },
};

// --------------------------------------------------------- the bridge

// Finds the Python to run the bridge with: the one the connection names,
// else the one of Studio's dbt install (dbt's venv holds the adapter and,
// with it, the driver).
const pythonNextTo = (executable) => {
  const folder = path.dirname(executable);
  const names =
    process.platform === 'win32'
      ? ['python.exe']
      : ['python3', 'python'];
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
    runtime && runtime.executablePath
      ? pythonNextTo(runtime.executablePath)
      : undefined;
  if (!python) {
    const adapter =
      conn.type === 'db2i' ? 'dbt-db2fori' : 'ibm-dbt-db2';
    throw new Error(
      `No Python with a Db2 driver was found. Install dbt Core (the Python ` +
        `engine) and the ${adapter} adapter in Settings > dbt Core, or set ` +
        `the Python executable in this connection's advanced settings.`,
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
      finish(reject, new Error('Db2 did not answer in time'));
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
        finish(reject, new Error(`The Db2 bridge failed: ${detail}`));
      }
    });
    // A closed stdin (the process died at once) is reported on 'close'.
    child.stdin.on('error', () => {});
    child.stdin.end(JSON.stringify(request));
  });

// ------------------------------------------------------- the connector

const validate = async (conn) => {
  if (!conn.host) throw new Error('Host is required');
  if (conn.type !== 'db2i' && !conn.database) {
    throw new Error('Database is required');
  }
  if (conn.port && !Number.isInteger(Number(conn.port))) {
    throw new Error('Port must be a number');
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
    const answer = await call(conn, { action: 'test' }, { timeoutMs: 60000 });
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
  Number(a.port || 0) === Number(b.port || 0) &&
  (a.database || '').toUpperCase() === (b.database || '').toUpperCase();

const agentHint = (platform) => () =>
  `\n\n## Dialect Specifics\nYou are connected to ${platform}. Use Db2 SQL: ` +
  'double quotes for identifiers (unquoted names are folded to upper case), ' +
  '`FETCH FIRST n ROWS ONLY` to limit rows, `FROM SYSIBM.SYSDUMMY1` for a ' +
  'query without a table, and Db2 functions (VARCHAR_FORMAT, TIMESTAMPDIFF, ' +
  'LISTAGG, CURRENT DATE).';

exports.activate = (api) => {
  const connector = makeConnector(api);

  api.connections.register({
    descriptor: descriptors.db2,
    ...connector,
    sameTarget,
    nameHint: (conn) => conn.database || conn.host || conn.name,
    agentHint: agentHint('IBM Db2'),
    integrations: {
      'rosetta.dbt': db2DbtSupport,
      'rosetta.rosetta-cli': db2RosettaSupport,
    },
  });

  api.connections.register({
    descriptor: descriptors.db2i,
    ...connector,
    sameTarget,
    nameHint: (conn) => conn.schema || conn.host || conn.name,
    agentHint: agentHint('IBM Db2 for i (IBM i). Tables are in libraries, used as schemas'),
    integrations: {
      'rosetta.dbt': db2iDbtSupport,
      'rosetta.rosetta-cli': db2iRosettaSupport,
    },
  });

  api.log.info('IBM Db2 connections are available');
};

// For the extension's own tests.
exports.internals = {
  descriptors,
  db2DbtSupport,
  db2iDbtSupport,
  db2RosettaSupport,
  db2iRosettaSupport,
  makeConnector,
  makeResolvePython,
  runBridge,
  validate,
  sameTarget,
  BRIDGE,
};
