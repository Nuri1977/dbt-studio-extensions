// Live tests: each extension's tests/live.js runs its own main.js against a
// real database, the way Studio does: activate() with a stand-in host API,
// then the registered test, query and extractSchema, the form's pickers and,
// where the extension has a dbt adapter, `dbt debug` with the profile the
// extension writes.
//
// They never run with `npm test`. Run them with `npm run test:live` (all of
// them) or `node --test extensions/<name>/tests/live.js` (one). Settings come
// from environment variables named <PREFIX>_HOST, <PREFIX>_PORT,
// <PREFIX>_USER, <PREFIX>_PASSWORD and so on (see scripts/live/README.md).
// Without <PREFIX>_HOST, or when the server does not answer on its port,
// every test of the extension is skipped with the reason, not failed.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

// The host API that activate() gets: it records what the extension registers.
const activate = (extensionDir, extra = {}) => {
  const registered = [];
  const handlers = new Map();
  const quiet = () => {};
  const api = {
    connections: { register: (definition) => registered.push(definition) },
    ipc: { handle: (channel, handler) => handlers.set(channel, handler) },
    log: { info: quiet, warn: quiet, error: quiet, debug: quiet },
    extensions: { getExports: () => undefined },
    ...extra,
  };
  const main = require(path.join(extensionDir, 'main.js'));
  main.activate(api);
  return {
    main,
    definitions: registered,
    definition: (type) =>
      registered.find((d) => d.descriptor && d.descriptor.type === type) || registered[0],
    // Calls a form picker the way the renderer's ipc.invoke does.
    invoke: (channel, ...args) => {
      const handler = handlers.get(channel);
      if (!handler) throw new Error(`no handler for ${channel}`);
      return handler({}, ...args);
    },
    channels: [...handlers.keys()],
  };
};

const env = (prefix) => {
  const read = (name, fallback) => {
    const value = process.env[`${prefix}_${name}`];
    return value === undefined || value === '' ? fallback : value;
  };
  return {
    has: (name) => read(name) !== undefined,
    text: read,
    number: (name, fallback) => {
      const value = read(name);
      return value === undefined ? fallback : Number(value);
    },
    flag: (name, fallback = false) => {
      const value = read(name);
      return value === undefined ? fallback : /^(1|true|yes|on)$/i.test(value);
    },
  };
};

const reachable = (host, port, timeoutMs = 4000) =>
  new Promise((resolve) => {
    const socket = net.connect({ host, port });
    const done = (ok) => {
      socket.destroy();
      resolve(ok);
    };
    socket.setTimeout(timeoutMs, () => done(false));
    socket.once('connect', () => done(true));
    socket.once('error', () => done(false));
  });

// Finds a dbt that has the adapter installed: $LIVE_DBT, then `dbt` on PATH.
const findDbt = (adapterType, prefix) => {
  const candidates = [prefix && process.env[`${prefix}_DBT`], process.env.LIVE_DBT, 'dbt'].filter(Boolean);
  for (const dbt of candidates) {
    const version = spawnSync(dbt, ['--version'], { encoding: 'utf8' });
    if (version.status !== 0 && !version.stdout) continue;
    const text = `${version.stdout || ''}${version.stderr || ''}`;
    if (new RegExp(`-\\s*${adapterType}\\s*:`, 'i').test(text)) return { dbt, text };
    return { dbt: null, reason: `${dbt} has no ${adapterType} adapter (pip install the adapter package)` };
  }
  return { dbt: null, reason: 'dbt is not installed (set LIVE_DBT to the dbt executable)' };
};

const yamlScalar = (value) => {
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return JSON.stringify(String(value));
};
const toYaml = (value, indent = '') => {
  if (Array.isArray(value)) {
    return value.map((item) => `${indent}- ${typeof item === 'object' ? `\n${toYaml(item, `${indent}  `)}` : yamlScalar(item)}`).join('\n');
  }
  return Object.entries(value)
    .filter(([, v]) => v !== undefined && v !== null)
    .map(([key, v]) =>
      typeof v === 'object'
        ? `${indent}${JSON.stringify(key)}:\n${toYaml(v, `${indent}  `)}`
        : `${indent}${JSON.stringify(key)}: ${yamlScalar(v)}`,
    )
    .join('\n');
};

// `dbt debug` with the profile output the extension writes for Studio. The
// user, password and token go in through env_var(), as in Studio.
const dbtDebug = (dbtSupport, conn, dbt) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-live-dbt-'));
  try {
    const refs = {
      env: (field) => `{{ env_var('db-${field}-live') }}`,
      ref: (field) => `\${db-${field}-live}`,
    };
    const output = dbtSupport.toProfileOutput(conn, refs);
    fs.writeFileSync(
      path.join(dir, 'dbt_project.yml'),
      'name: live_check\nversion: "1.0.0"\nprofile: live_check\nconfig-version: 2\n',
    );
    fs.writeFileSync(
      path.join(dir, 'profiles.yml'),
      `live_check:\n  target: live\n  outputs:\n    live:\n${toYaml(output, '      ')}\n`,
    );
    const values = {
      user: conn.username !== undefined ? conn.username : conn.user,
      password: conn.password,
      token: conn.token,
    };
    const childEnv = { ...process.env, DBT_SEND_ANONYMOUS_USAGE_STATS: 'false' };
    for (const [field, value] of Object.entries(values)) {
      childEnv[`db-${field}-live`] = value === undefined || value === null ? '' : String(value);
    }
    const run = spawnSync(dbt, ['debug', '--project-dir', dir, '--profiles-dir', dir, '--no-use-colors'], {
      cwd: dir,
      env: childEnv,
      encoding: 'utf8',
      timeout: 300000,
    });
    return { status: run.status, output: `${run.stdout || ''}${run.stderr || ''}`, output_profile: output };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
};

// Studio's notebook sends a SQL cell wrapped like this; extensions that
// rewrite the cap for their dialect recognise exactly this text.
const notebook = (sql, limit = 500) => `SELECT * FROM (\n${sql}\n) AS rs_result LIMIT ${limit}`;

// A picker's items are names or { name } / { value } objects.
const hasItem = (items, name) =>
  Array.isArray(items) &&
  items.some((item) => {
    const value = item && typeof item === 'object' ? item.name || item.value || item.id || item.label : item;
    return String(value).toLowerCase() === String(name).toLowerCase();
  });

const rowsOf = (result) => {
  assert.equal(result.success, true, result.error);
  return result.data;
};

// Declares the live tests of one extension.
//   name       display name, e.g. 'Trino'
//   prefix     environment prefix, e.g. 'TRINO'
//   dir        the extension folder
//   type       connection type to use, when it registers several
//   conn(e)    the connection settings, from env(prefix)
//   needs      env names that must be set besides HOST (e.g. a password for a
//              cloud service); missing ones skip the tests
//   apiExtra   extra host API members for activate()
//   setup      statements run first (may fail with ignoreSetupErrors), as
//              setupConn(conn) when given (e.g. before the database exists)
//   checkSql   a statement whose rows are checked by expect(rows, result)
//   notebookSql  a statement sent the way a notebook cell is (row-cap wrapper)
//   table      { schema, name } the Data tree must show
//   pickers    [{ channel, args(conn), expect(items) }]
//   teardown   statements run at the end (errors ignored)
//   dbt        false for no adapter; otherwise checks `dbt debug`
//   extra      more tests: (live) => void, using live.it(name, fn)
const suite = (options) => {
  const e = env(options.prefix);
  const conn = options.conn(e);
  const host = e.text('HOST');
  const port = e.number('PORT', conn.port);
  const missing = (options.needs || []).filter((name) => !e.has(name));
  let gate = null;
  const skipReason = async () => {
    if (!gate) {
      gate = (async () => {
        if (!host) return `${options.prefix}_HOST is not set (no ${options.name} server configured)`;
        if (missing.length) return `${missing.map((n) => `${options.prefix}_${n}`).join(', ')} not set`;
        if (!(await reachable(host, port))) return `${options.name} at ${host}:${port} is not reachable`;
        return null;
      })();
    }
    return gate;
  };
  const ext = activate(options.dir, options.apiExtra);
  const def = ext.definition(options.type);
  const it = (name, fn) =>
    test(`${options.name} live: ${name}`, async (t) => {
      const reason = await skipReason();
      if (reason) return t.skip(reason);
      return fn(t);
    });
  const run = (sql) => def.query(conn, sql, {});
  const setupConn = options.setupConn ? options.setupConn(conn) : conn;

  if (options.setup && options.setup.length) {
    it('creates the check data', async () => {
      for (const sql of options.setup) {
        const result = await def.query(setupConn, sql, {});
        if (!result.success && !options.ignoreSetupErrors) {
          assert.fail(`${sql}\n${result.error}`);
        }
      }
    });
  }

  it('Test Connection answers connected', async () => {
    assert.equal(await def.test(conn), true);
  });

  if (options.checkSql) {
    it('runs a query and returns typed rows', async () => {
      // Some servers make new data queryable a little later (Druid loads
      // segments after ingestion): retry for checkRetrySeconds.
      const until = Date.now() + (options.checkRetrySeconds || 0) * 1000;
      let result = await run(options.checkSql);
      while (Date.now() < until && !(result.success && result.data.length)) {
        await new Promise((resolve) => setTimeout(resolve, 2000));
        result = await run(options.checkSql);
      }
      const rows = rowsOf(result);
      assert.ok(Array.isArray(result.fields) && result.fields.length > 0, 'no fields');
      options.expect(rows, result);
    });
  }

  if (options.notebookSql) {
    it('answers a notebook cell (Studio\'s row-cap wrapper)', async () => {
      const result = await run(notebook(options.notebookSql));
      const rows = rowsOf(result);
      if (options.expectNotebook) options.expectNotebook(rows, result);
      else assert.ok(rows.length > 0, 'no rows');
    });
  }

  it('shows a clear error for a bad query', async () => {
    const result = await run(options.badSql || 'SELECT * FROM studio_live_no_such_table_x');
    assert.equal(result.success, false);
    assert.ok(result.error && String(result.error).length > 0, 'empty error');
  });

  if (options.table) {
    it('lists the check table in the Data tree', async () => {
      const { tables } = await def.extractSchema(conn);
      assert.ok(Array.isArray(tables) && tables.length > 0, 'no tables');
      const match = (a, b) => String(a || '').toLowerCase() === String(b || '').toLowerCase();
      const found = tables.find(
        (table) => match(table.name, options.table.name) && (!options.table.schema || match(table.schema, options.table.schema)),
      );
      assert.ok(found, `${options.table.schema || ''}.${options.table.name} not in ${tables.map((t) => `${t.schema}.${t.name}`).slice(0, 20).join(', ')}`);
      assert.ok(found.columns && found.columns.length > 0, 'table has no columns');
    });
  }

  for (const picker of options.pickers || []) {
    it(`form picker ${picker.channel} answers`, async () => {
      const answer = await ext.invoke(picker.channel, ...(picker.args ? picker.args(conn) : [conn]));
      assert.equal(answer.ok, true, answer.error);
      picker.expect(answer.items);
    });
  }

  if (options.extra) options.extra({ it, run, def, conn, ext, e, notebook });

  if (options.dbt !== false) {
    const dbtSupport = def.integrations && def.integrations['rosetta.dbt'];
    if (dbtSupport) {
      it(`dbt debug passes (${dbtSupport.adapterPackage})`, async (t) => {
        const found = findDbt(dbtSupport.adapterType, options.prefix);
        if (!found.dbt) return t.skip(found.reason);
        const answer = dbtDebug(dbtSupport, conn, found.dbt);
        assert.equal(answer.status, 0, answer.output.split('\n').slice(-40).join('\n'));
        assert.match(answer.output, /All checks passed/);
      });
    }
  }

  test.after(async () => {
    if (await skipReason()) return;
    for (const sql of options.teardown || []) {
      try {
        await run(sql);
      } catch {
        // best effort
      }
    }
    if (typeof ext.main.deactivate === 'function') await ext.main.deactivate();
    for (const d of ext.definitions) if (typeof d.dispose === 'function') await d.dispose();
  });
};

module.exports = { suite, notebook, hasItem, activate, env, reachable, findDbt, dbtDebug, toYaml };
