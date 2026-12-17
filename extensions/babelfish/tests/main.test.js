// The main half against stand-ins for both drivers (mssql on the TDS port,
// node-postgres on the PostgreSQL port): what Studio is given, the schema
// map, the dbt profile, the JDBC URL, both query paths, Stop, error hints,
// the Data tree and the form's pickers.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const extension = require('../main.js');
const {
  descriptor,
  dbtSupport,
  rosettaSupport,
  mappedSchema,
  pgSchemaOf,
  toTdsConfig,
  toPgConfig,
  validate,
  test: testConnection,
  query,
  languageFor,
  extractSchema,
  listDatabases,
  listSchemas,
  serverInfo,
  sameTarget,
  nameHint,
  agentHint,
  babelfishHint,
  tdsMessageOf,
  typeLabel,
  uniqueNames,
  withEmptyDefault,
  tsqlPaging,
  pgPaging,
  closeAll,
  setDrivers,
} = extension.internals;

// ------------------------------------------------- stand-in drivers

// One server behind both ports. `tds(sql, config)` and `pg(sql, values,
// config)` give { rows } or throw. The statement WAIT runs until it is
// stopped: by pg_cancel_backend of its process id (on the PostgreSQL port),
// by KILL (TDS) or by a TDS cancel, as the flags allow.
const makeServer = ({ tds = () => ({ rows: [] }), pg = () => ({ rows: [] }), pgDown = false, attentionWorks = true, killWorks = true } = {}) => {
  const running = new Map();
  const log = { tds: [], pg: [], cancels: [] };
  let nextSpid = 50;

  const settle = (fn) =>
    new Promise((resolve, reject) =>
      setImmediate(() => {
        try {
          resolve(fn());
        } catch (error) {
          reject(error);
        }
      }),
    );

  class Request {
    constructor(pool) {
      this.pool = pool;
      this.arrayRowMode = false;
    }
    query(sql) {
      log.tds.push({ sql, database: this.pool.config.database, arrayRowMode: this.arrayRowMode });
      if (sql === 'SELECT @@SPID AS spid') return settle(() => ({ recordset: [{ spid: this.pool.spid }], recordsets: [[{ spid: this.pool.spid }]] }));
      const kill = /^KILL (\d+)$/.exec(sql);
      if (kill) {
        return settle(() => {
          if (!killWorks) throw new Error('User does not have permission to use the KILL statement');
          log.cancels.push('KILL');
          const stop = running.get(Number(kill[1]));
          if (stop) stop(Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' }));
          return { recordset: [], recordsets: [] };
        });
      }
      if (sql === 'WAIT') {
        return new Promise((_resolve, reject) => {
          this.reject = reject;
          running.set(this.pool.spid, (error) => reject(error));
        });
      }
      return settle(() => {
        const answer = tds(sql, this.pool.config);
        const rows = answer.rows || [];
        const columns = answer.columns || (rows[0] ? Object.keys(rows[0]).map((name) => ({ name })) : []);
        const set = this.arrayRowMode ? rows.map((row) => columns.map((c) => row[c.name])) : rows;
        if (answer.noResult) return { recordsets: [], columns: [], rowsAffected: answer.rowsAffected || [] };
        return { recordset: set, recordsets: [set], columns: [columns], rowsAffected: [rows.length] };
      });
    }
    cancel() {
      log.cancels.push('attention');
      if (attentionWorks && this.reject) this.reject(Object.assign(new Error('Canceled.'), { code: 'ECANCEL' }));
    }
  }
  class ConnectionPool {
    constructor(config) {
      this.config = config;
      this.spid = (nextSpid += 1);
      this.closed = false;
    }
    async connect() {
      if (this.config.server === 'unreachable') {
        throw Object.assign(new Error('Failed to connect to unreachable:1433 - connect ECONNREFUSED'), { code: 'ESOCKET' });
      }
      return this;
    }
    request() {
      return new Request(this);
    }
    async close() {
      this.closed = true;
    }
  }

  let nextPid = 900;
  class Client {
    constructor(config) {
      this.config = config;
      this.processID = (nextPid += 1);
      this.handlers = {};
    }
    on(event, fn) {
      this.handlers[event] = fn;
      return this;
    }
    async connect() {
      if (pgDown || this.config.host === 'unreachable') {
        throw Object.assign(new Error('connect ECONNREFUSED 10.0.0.1:5432'), { code: 'ECONNREFUSED', address: '10.0.0.1', port: 5432 });
      }
    }
    query(textOrOptions, values) {
      const sql = typeof textOrOptions === 'string' ? textOrOptions : textOrOptions.text;
      log.pg.push({ sql, values, config: this.config });
      if (/pg_cancel_backend/.test(sql)) {
        const stop = running.get(Number(values[0]));
        running.delete(Number(values[0]));
        log.cancels.push('pg_cancel_backend');
        if (stop) stop(Object.assign(new Error('canceling statement due to user request'), { code: 'EREQUEST', number: 33557097 }));
        return settle(() => ({ rows: [{ cancelled: Boolean(stop) }], fields: [] }));
      }
      if (sql === 'WAIT') {
        return new Promise((_resolve, reject) => {
          running.set(this.processID, () => reject(Object.assign(new Error('canceling statement due to user request'), { code: '57014' })));
        });
      }
      return settle(() => pg(sql, values, this.config, textOrOptions));
    }
    async end() {}
  }

  setDrivers({
    tds: { ConnectionPool },
    pg: { Client, types: { getTypeParser: () => (value) => `parsed:${value}` } },
  });
  return log;
};

const conn = (extra) => ({
  type: 'babelfish',
  name: 'demo',
  host: 'bf.example.com',
  port: 1433,
  pgPort: 5432,
  database: 'demo',
  schema: 'dbo',
  username: 'babelfish_user',
  password: 'secret',
  pgDatabase: 'babelfish_db',
  migrationMode: 'multi-db',
  ...extra,
});

const refs = { env: (name) => `{{ env_var("db-${name}-demo") }}` };

test.afterEach(async () => {
  await closeAll();
});

// ------------------------------------------------------- descriptor

test('describes Babelfish to Studio: T-SQL rules, PostgreSQL lineage, dbt', () => {
  assert.equal(descriptor.type, 'babelfish');
  assert.equal(descriptor.displayName, 'Babelfish for PostgreSQL');
  assert.deepEqual(descriptor.sql.rules, { quote: 'bracket', folding: 'none', limit: 'top' });
  assert.equal(descriptor.lineageDialect, 'postgres');
  assert.equal(descriptor.capabilities.dbt, true);
});

test('activate registers the connection, its dbt and Rosetta blocks and three form channels', async () => {
  const registered = [];
  const handlers = {};
  extension.activate({
    connections: { register: (item) => registered.push(item) },
    ipc: { handle: (name, fn) => (handlers[name] = fn) },
    log: { info() {} },
  });
  assert.equal(registered.length, 1);
  ['validate', 'test', 'query', 'extractSchema', 'sameTarget', 'nameHint', 'agentHint', 'dispose'].forEach((key) =>
    assert.equal(typeof registered[0][key], 'function', key),
  );
  assert.equal(registered[0].integrations['rosetta.dbt'].adapterPackage, 'dbt-postgres');
  assert.equal(typeof registered[0].integrations['rosetta.rosetta-cli'].toJdbcUrl, 'function');
  assert.deepEqual(Object.keys(handlers).sort(), ['babelfish:list-databases', 'babelfish:list-schemas', 'babelfish:server-info']);
  makeServer({ tds: () => ({ rows: [{ name: 'master' }, { name: 'demo' }] }) });
  assert.deepEqual(await handlers['babelfish:list-databases']({}, conn()), { ok: true, items: ['master', 'demo'] });
  assert.deepEqual(await handlers['babelfish:list-schemas']({}, undefined), { ok: false, error: 'Host is required' });
});

test('the bundled drivers load and have what the extension uses', () => {
  const mssql = require(path.join(__dirname, '..', 'vendor', 'mssql.js'));
  const pg = require(path.join(__dirname, '..', 'vendor', 'pg.js'));
  assert.equal(typeof mssql.ConnectionPool, 'function');
  assert.equal(typeof mssql.Request.prototype.cancel, 'function');
  assert.equal(typeof pg.Client, 'function');
  assert.equal(typeof pg.types.getTypeParser, 'function');
});

// ------------------------------------------------------- schema map

test('maps a T-SQL database and schema to its PostgreSQL schema by migration mode', () => {
  assert.equal(mappedSchema('demo', 'dbo', 'multi-db'), 'demo_dbo');
  assert.equal(mappedSchema('Demo', 'Sales', 'multi-db'), 'demo_sales');
  assert.equal(mappedSchema('demo', 'dbo', 'single-db'), 'dbo');
  assert.equal(mappedSchema('master', 'dbo', 'single-db'), 'master_dbo');
  assert.equal(mappedSchema('msdb', 'dbo', 'single-db'), 'msdb_dbo');
  assert.equal(pgSchemaOf(conn()), 'demo_dbo');
  // Babelfish's default is single-db.
  assert.equal(pgSchemaOf(conn({ migrationMode: undefined })), 'dbo');
  assert.equal(pgSchemaOf(conn({ database: '', schema: '' })), 'master_dbo');
  // The server's map, saved by the form, wins.
  assert.equal(pgSchemaOf(conn({ pgSchema: 'demo_reporting' })), 'demo_reporting');
});

// ------------------------------------------------------- dbt and Rosetta

test('writes a dbt-postgres profile for the PostgreSQL port and the mapped schema', () => {
  assert.deepEqual(dbtSupport.toProfileOutput(conn({ sslmode: 'require' }), refs), {
    type: 'postgres',
    host: 'bf.example.com',
    port: 5432,
    user: '{{ env_var("db-user-demo") }}',
    pass: '{{ env_var("db-password-demo", "") }}',
    dbname: 'babelfish_db',
    schema: 'demo_dbo',
    sslmode: 'require',
    threads: 4,
  });
  const fallback = dbtSupport.toProfileOutput({ type: 'babelfish', host: 'h', username: 'u' }, refs);
  assert.equal(fallback.port, 5432);
  assert.equal(fallback.dbname, 'babelfish_db');
  assert.equal(fallback.schema, 'master_dbo');
  assert.equal(fallback.sslmode, 'disable');
  assert.equal(dbtSupport.adapterType, 'postgres');
});

test('reads an imported profiles.yml output back into the PostgreSQL side', () => {
  assert.deepEqual(
    dbtSupport.fromProfileOutput({ host: 'h', port: 5433, user: 'bob', dbname: 'bbf', schema: 'demo_dbo', sslmode: 'verify-full' }),
    { host: 'h', pgPort: 5433, pgDatabase: 'bbf', sslmode: 'verify-full', pgSchema: 'demo_dbo', username: 'bob' },
  );
  const system = dbtSupport.fromProfileOutput({ host: 'h', user: '{{ env_var("x") }}', schema: 'master_dbo' });
  assert.equal(system.database, 'master');
  assert.equal(system.schema, 'dbo');
  assert.equal(system.username, undefined);
  assert.equal(system.pgDatabase, 'babelfish_db');
  assert.equal(withEmptyDefault('{{ env_var("db-password-x") }}'), '{{ env_var("db-password-x", "") }}');
  assert.equal(withEmptyDefault('plain'), 'plain');
});

test('gives the Rosetta CLI a PostgreSQL JDBC URL with the mapped schema', () => {
  assert.equal(
    rosettaSupport.toJdbcUrl(conn()),
    'jdbc:postgresql://bf.example.com:5432/babelfish_db?sslmode=disable&currentSchema=demo_dbo',
  );
});

// ------------------------------------------------------- settings

test('TDS settings: no TLS by default, one session, the T-SQL database; PostgreSQL settings: search path', () => {
  const tds = toTdsConfig(conn());
  assert.equal(tds.server, 'bf.example.com');
  assert.equal(tds.port, 1433);
  assert.equal(tds.database, 'demo');
  assert.equal(tds.options.encrypt, false);
  assert.equal(tds.options.trustServerCertificate, true);
  assert.equal(tds.pool.max, 1);
  assert.equal(tds.requestTimeout, 0);
  assert.equal(toTdsConfig(conn({ encrypt: true, trustServerCertificate: false })).options.encrypt, true);
  assert.equal(toTdsConfig(conn(), 'master').database, 'master');
  const pg = toPgConfig(conn({ sslmode: 'verify-full' }));
  assert.equal(pg.port, 5432);
  assert.equal(pg.database, 'babelfish_db');
  assert.equal(pg.options, '-c search_path=demo_dbo,public');
  assert.deepEqual(pg.ssl, { rejectUnauthorized: true });
});

test('validate names the field that is wrong', async () => {
  await assert.rejects(validate({}), /Host is required/);
  await assert.rejects(validate(conn({ port: 99999 })), /TDS port must be/);
  await assert.rejects(validate(conn({ pgPort: 'x' })), /PostgreSQL port must be/);
  await assert.rejects(validate(conn({ username: ' ' })), /User is required/);
  await assert.rejects(validate(conn({ language: 'plsql' })), /Unknown query language/);
  await assert.rejects(validate(conn({ migrationMode: 'many' })), /Unknown migration mode/);
  await assert.rejects(validate(conn({ pgSchema: 'a b' })), /PostgreSQL schema name/);
  await validate(conn());
});

test('Test Connection tries the TDS port, and the PostgreSQL port when it is the default language', async () => {
  const log = makeServer({ tds: () => ({ rows: [{ ok: 1 }] }), pg: () => ({ rows: [{ ok: 1 }] }) });
  assert.equal(await testConnection(conn()), true);
  assert.equal(log.pg.length, 0);
  assert.equal(await testConnection(conn({ language: 'postgres' })), true);
  assert.equal(log.pg.length, 1);

  makeServer({ tds: () => ({ rows: [{ ok: 1 }] }), pgDown: true });
  assert.equal(await testConnection(conn()), true);
  await assert.rejects(testConnection(conn({ language: 'postgres' })), /PostgreSQL port 5432: Nothing answers/);
  await assert.rejects(testConnection(conn({ host: 'unreachable' })), /TDS port 1433: .*ECONNREFUSED[\s\S]*Is Babelfish running/);
});

// ------------------------------------------------------- queries

test('a first line "-- babelfish: postgres" or "-- babelfish: tsql" picks the port, also inside a notebook cell', () => {
  assert.equal(languageFor(conn(), 'SELECT 1'), 'tsql');
  assert.equal(languageFor(conn({ language: 'postgres' }), 'SELECT 1'), 'postgres');
  assert.equal(languageFor(conn(), '-- babelfish: postgres\nSELECT 1'), 'postgres');
  assert.equal(languageFor(conn(), '  --Babelfish:PG\nSELECT 1'), 'postgres');
  assert.equal(languageFor(conn({ language: 'postgres' }), '-- babelfish: t-sql\nSELECT 1'), 'tsql');
  assert.equal(languageFor(conn(), 'SELECT * FROM (\n-- babelfish: postgres\nSELECT 1\n) AS rs_result LIMIT 500'), 'postgres');
  assert.equal(languageFor(conn(), 'SELECT 1 -- babelfish: postgres'), 'tsql');
});

test('a T-SQL query returns rows by column name from the last result set', async () => {
  const log = makeServer({
    tds: (sql) =>
      /flights/.test(sql)
        ? { rows: [{ carrier: 'AA', fare: 329 }, { carrier: 'DL', fare: 341.1 }] }
        : { rows: [] },
  });
  const result = await query(conn(), 'SELECT TOP (2) carrier, fare FROM dbo.flights', {});
  assert.deepEqual(result, {
    success: true,
    data: [{ carrier: 'AA', fare: 329 }, { carrier: 'DL', fare: 341.1 }],
    fields: [{ name: 'carrier', type: -1 }, { name: 'fare', type: -1 }],
    rowCount: 2,
  });
  const run = log.tds.find((entry) => /flights/.test(entry.sql));
  assert.equal(run.database, 'demo');
  assert.equal(run.arrayRowMode, true);
  assert.equal(log.pg.length, 0);

  await closeAll();
  makeServer({ tds: () => ({ noResult: true, rowsAffected: [3, 2] }) });
  assert.deepEqual(await query(conn(), 'UPDATE dbo.flights SET fare = fare', {}), { success: true, data: [], fields: [], rowCount: 5 });
});

test('a PostgreSQL query runs on the PostgreSQL port with the mapped search path and text dates', async () => {
  const log = makeServer({
    pg: (_sql, _values, _config, options) => ({
      rows: [['DL', '341.10', '2026-12-04 22:55:00']],
      fields: [{ name: 'carrier', dataTypeID: 25 }, { name: 'fare', dataTypeID: 1700 }, { name: 'dep_time', dataTypeID: 1114 }],
      options,
    }),
  });
  const result = await query(conn(), '-- babelfish: postgres\nSELECT carrier, fare, dep_time FROM flights LIMIT 1', {});
  assert.equal(result.success, true);
  assert.deepEqual(result.data, [{ carrier: 'DL', fare: '341.10', dep_time: '2026-12-04 22:55:00' }]);
  assert.deepEqual(result.fields.map((f) => f.type), [25, 1700, 1114]);
  const sent = log.pg[0];
  assert.equal(sent.config.options, '-c search_path=demo_dbo,public');
  assert.equal(sent.config.database, 'babelfish_db');
  assert.equal(log.tds.length, 0);
});

test('Stop on a T-SQL statement cancels its server process through the PostgreSQL port', async () => {
  const log = makeServer({ attentionWorks: false });
  let cancel = null;
  const running = query(conn(), 'WAIT', { onCancelable: (fn) => (cancel = fn) });
  while (!cancel) await new Promise((resolve) => setImmediate(resolve));
  await new Promise((resolve) => setTimeout(resolve, 5));
  await cancel();
  assert.deepEqual(await running, { success: false, error: 'Query cancelled' });
  assert.deepEqual(log.cancels, ['pg_cancel_backend']);
  const cancelCall = log.pg.find((entry) => /pg_cancel_backend/.test(entry.sql));
  const spid = log.tds.find((entry) => entry.sql === 'SELECT @@SPID AS spid');
  assert.ok(spid, 'the session id was read');
  assert.equal(typeof cancelCall.values[0], 'number');
});

test('without the PostgreSQL port, Stop ends the session with KILL, then falls back to a TDS cancel', async () => {
  let log = makeServer({ pgDown: true, attentionWorks: false });
  let cancel = null;
  let running = query(conn(), 'WAIT', { onCancelable: (fn) => (cancel = fn) });
  while (!cancel) await new Promise((resolve) => setImmediate(resolve));
  await new Promise((resolve) => setTimeout(resolve, 5));
  await cancel();
  assert.deepEqual(await running, { success: false, error: 'Query cancelled' });
  assert.deepEqual(log.cancels, ['KILL']);

  await closeAll();
  log = makeServer({ pgDown: true, killWorks: false });
  cancel = null;
  running = query(conn(), 'WAIT', { onCancelable: (fn) => (cancel = fn) });
  while (!cancel) await new Promise((resolve) => setImmediate(resolve));
  await new Promise((resolve) => setTimeout(resolve, 5));
  await cancel();
  assert.deepEqual(await running, { success: false, error: 'Query cancelled' });
  assert.deepEqual(log.cancels, ['attention']);
});

test('Stop on a PostgreSQL statement cancels it from a second connection', async () => {
  const log = makeServer();
  let cancel = null;
  const running = query(conn({ language: 'postgres' }), 'WAIT', { onCancelable: (fn) => (cancel = fn) });
  await new Promise((resolve) => setTimeout(resolve, 5));
  await cancel();
  assert.deepEqual(await running, { success: false, error: 'Query cancelled' });
  assert.deepEqual(log.cancels, ['pg_cancel_backend']);
  assert.equal(log.tds.length, 0);
});

// ------------------------------------------------------- errors

test('T-SQL that Babelfish does not support gets a hint with what to do instead', async () => {
  makeServer({
    tds: () => {
      throw Object.assign(new Error("'MERGE' is not currently supported in Babelfish"), { code: 'EREQUEST', number: 33557097 });
    },
  });
  const result = await query(conn(), 'MERGE dbo.t USING s ON 1=1 WHEN MATCHED THEN DELETE;', {});
  assert.equal(result.success, false);
  assert.match(result.error, /^'MERGE' is not currently supported in Babelfish\nHINT: Babelfish does not support MERGE\./);
  assert.match(result.error, /-- babelfish: postgres/);

  assert.match(babelfishHint("'PARSE' is not currently supported in Babelfish"), /CAST, CONVERT or TRY_CONVERT/);
  assert.match(babelfishHint("'HIERARCHYID datatype' is not currently supported in Babelfish"), /does not support HIERARCHYID datatype\. Keep the path as text/);
  assert.match(babelfishHint("'FOR XML EXPLICIT mode' is not currently supported in Babelfish"), /FOR XML PATH/);
  assert.match(babelfishHint("'CREATE FULLTEXT CATALOG' is not currently supported in Babelfish"), /to_tsvector/);
  assert.match(babelfishHint("'SOMETHING NEW' is not currently supported in Babelfish"), /^HINT: Babelfish does not support SOMETHING NEW\.$/);
  assert.equal(babelfishHint('Invalid object name'), '');
});

test('an escape hatch, a missing TDS client library and TLS get their own hints', () => {
  assert.match(
    babelfishHint("'COLUMNSTORE' is not currently supported in Babelfish. please use babelfishpg_tsql.escape_hatch_index_columnstore to ignore"),
    /EXEC sp_babelfish_configure 'escape_hatch_index_columnstore', 'ignore'/,
  );
  assert.match(babelfishHint('use of TDS client library has been disabled'), /Linked servers/);
  assert.match(
    tdsMessageOf(new Error("Server did not negotiate encryption, but the 'encrypt' config option is set to `true`.")),
    /switch "Encrypt" off/,
  );
  const batch = Object.assign(new Error('second'), { precedingErrors: [{ message: 'first' }] });
  assert.equal(tdsMessageOf(batch), 'first\nsecond');
});

// ------------------------------------------------------- notebook row cap

test("T-SQL notebook cells are capped with TOP, or OFFSET/FETCH when they sort", () => {
  const wrap = (sql) => `SELECT * FROM (\n${sql}\n) AS rs_result LIMIT 500`;
  assert.equal(tsqlPaging(wrap('SELECT * FROM dbo.flights')), 'SELECT TOP (500) * FROM (\nSELECT * FROM dbo.flights\n) AS rs_result');
  assert.equal(tsqlPaging(wrap('SELECT * FROM dbo.flights ORDER BY fare')), 'SELECT * FROM dbo.flights ORDER BY fare\nOFFSET 0 ROWS FETCH NEXT 500 ROWS ONLY');
  assert.equal(tsqlPaging(wrap('SELECT TOP 3 * FROM dbo.flights')), 'SELECT TOP 3 * FROM dbo.flights');
  assert.equal(tsqlPaging(wrap('WITH x AS (SELECT 1 AS a) SELECT * FROM x')), 'WITH x AS (SELECT 1 AS a) SELECT * FROM x');
  assert.equal(tsqlPaging(wrap('EXEC sp_who')), 'EXEC sp_who');
  assert.equal(
    tsqlPaging('SELECT * FROM (SELECT * FROM t) AS subquery LIMIT 50 OFFSET 100'),
    'SELECT * FROM (SELECT * FROM t) AS subquery ORDER BY (SELECT NULL) OFFSET 100 ROWS FETCH NEXT 50 ROWS ONLY',
  );
  assert.equal(tsqlPaging('SELECT 1'), 'SELECT 1');
});

test('PostgreSQL notebook cells get LIMIT on the query itself', () => {
  const wrap = (sql) => `SELECT * FROM (\n${sql}\n) AS rs_result LIMIT 500`;
  assert.equal(pgPaging(wrap('-- babelfish: postgres\nSELECT * FROM flights ORDER BY fare;')), '-- babelfish: postgres\nSELECT * FROM flights ORDER BY fare\nLIMIT 500');
  assert.equal(pgPaging(wrap('SELECT * FROM flights LIMIT 3')), wrap('SELECT * FROM flights LIMIT 3'));
  assert.equal(pgPaging('SELECT 1'), 'SELECT 1');
});

// ------------------------------------------------------- Data tree

const CATALOG = [
  { schema_name: 'dbo', table_name: 'flights', object_type: 'U ', column_name: 'flight_id', column_id: 1, type_name: 'int', max_length: 4, precision: 10, scale: 0, is_nullable: false, is_identity: true, key_ordinal: 1 },
  { schema_name: 'dbo', table_name: 'flights', object_type: 'U ', column_name: 'carrier', column_id: 2, type_name: 'nvarchar', max_length: 20, precision: 0, scale: 0, is_nullable: false, is_identity: false, key_ordinal: null },
  { schema_name: 'dbo', table_name: 'flights', object_type: 'U ', column_name: 'fare', column_id: 3, type_name: 'decimal', max_length: 9, precision: 10, scale: 2, is_nullable: true, is_identity: false, key_ordinal: null },
  { schema_name: 'sales', table_name: 'carriers', object_type: 'U ', column_name: 'code', column_id: 1, type_name: 'nvarchar', max_length: 20, precision: 0, scale: 0, is_nullable: false, is_identity: false, key_ordinal: 1 },
  { schema_name: 'dbo', table_name: 'v_fares', object_type: 'V ', column_name: 'carrier', column_id: 1, type_name: 'nvarchar', max_length: -1, precision: 0, scale: 0, is_nullable: true, is_identity: false, key_ordinal: null },
];

const catalogServer = (extra = {}) =>
  makeServer({
    tds: (sql) => {
      if (/FROM sys\.objects/.test(sql)) return { rows: CATALOG };
      if (/sys\.foreign_keys/.test(sql)) {
        return { rows: [{ fk_name: 'fk_carrier', schema_name: 'dbo', table_name: 'flights', column_name: 'carrier', ref_schema_name: 'sales', ref_table_name: 'carriers', ref_column_name: 'code' }] };
      }
      if (/babelfish_namespace_ext/.test(sql)) {
        if (extra.noMap) throw new Error('permission denied');
        return { rows: [{ orig_name: 'dbo', nspname: 'demo_dbo' }, { orig_name: 'sales', nspname: 'demo_sales' }] };
      }
      return { rows: [] };
    },
    pg: (sql, values) => {
      if (/pg_get_userbyid/.test(sql)) {
        assert.deepEqual(values[0], ['demo_dbo', 'demo_sales']);
        return {
          rows: [
            { pg_schema: 'demo_dbo', table_name: 'flights', relkind: 'r', owner: 'demo_dbo', column_name: 'flight_id', ordinal_position: 1, type_name: 'integer', nullable: false },
            { pg_schema: 'demo_dbo', table_name: 'stg_flights', relkind: 'v', owner: 'babelfish_user', column_name: 'carrier', ordinal_position: 1, type_name: 'text', nullable: true },
            { pg_schema: 'demo_dbo', table_name: 'fct_routes', relkind: 'r', owner: 'babelfish_user', column_name: 'route', ordinal_position: 1, type_name: 'text', nullable: true },
          ],
        };
      }
      return { rows: [] };
    },
    ...extra,
  });

test('the Data tree reads the T-SQL catalog and marks each column with its PostgreSQL schema', async () => {
  catalogServer();
  const { tables } = await extractSchema(conn());
  const find = (schema, name) => tables.find((t) => t.schema === schema && t.name === name);
  const flights = find('dbo', 'flights');
  assert.equal(flights.type, 'TABLE');
  const [id, carrier, fare] = flights.columns;
  assert.equal(id.primaryKey, true);
  assert.equal(id.autoincrement, true);
  assert.equal(carrier.typeName, 'nvarchar(10)');
  assert.equal(fare.typeName, 'decimal(10,2)');
  assert.equal(fare.nullable, true);
  assert.deepEqual(carrier.columnProperties, [{ key: 'postgres_schema', value: 'demo_dbo' }]);
  assert.deepEqual(carrier.foreignKeys, [{ name: 'fk_carrier', schema: 'sales', tableName: 'carriers', columnName: 'code' }]);
  assert.deepEqual(find('sales', 'carriers').columns[0].columnProperties, [{ key: 'postgres_schema', value: 'demo_sales' }]);
  assert.equal(find('dbo', 'v_fares').type, 'VIEW');
  assert.equal(find('dbo', 'v_fares').columns[0].typeName, 'nvarchar(max)');
});

test('tables made on the PostgreSQL port (dbt models) join the tree under their T-SQL schema, marked', async () => {
  catalogServer();
  const { tables } = await extractSchema(conn());
  assert.equal(tables.filter((t) => t.name === 'flights').length, 1, 'flights is listed once');
  const model = tables.find((t) => t.name === 'fct_routes');
  assert.equal(model.schema, 'dbo');
  assert.equal(model.type, 'TABLE');
  assert.deepEqual(model.columns[0].columnProperties, [
    { key: 'postgres_schema', value: 'demo_dbo' },
    { key: 'tsql_catalog', value: 'not listed (owner babelfish_user); made on the PostgreSQL port' },
  ]);
  assert.equal(tables.find((t) => t.name === 'stg_flights').type, 'VIEW');
});

test('without the PostgreSQL port or the schema map, the tree is the T-SQL catalog with the naming rule', async () => {
  catalogServer({ pgDown: true, noMap: true });
  const { tables } = await extractSchema(conn({ migrationMode: 'single-db' }));
  assert.deepEqual(tables.map((t) => `${t.schema}.${t.name}`), ['dbo.flights', 'sales.carriers', 'dbo.v_fares']);
  assert.deepEqual(tables[1].columns[0].columnProperties, [{ key: 'postgres_schema', value: 'sales' }]);
});

// ------------------------------------------------------- form pickers

test('the pickers list databases (from master) and schemas with their PostgreSQL names', async () => {
  const log = makeServer({
    tds: (sql) => {
      if (/sys\.databases/.test(sql)) return { rows: [{ name: 'master' }, { name: 'msdb' }, { name: 'demo' }] };
      if (/sys\.schemas/.test(sql)) return { rows: [{ name: 'dbo' }, { name: 'guest' }, { name: 'sales' }] };
      if (/migration_mode/.test(sql)) return { rows: [{ migration_mode: 'multi-db' }] };
      if (/babelfish_namespace_ext/.test(sql)) return { rows: [{ orig_name: 'dbo', nspname: 'demo_dbo' }, { orig_name: 'sales', nspname: 'demo_sales' }] };
      return { rows: [] };
    },
  });
  assert.deepEqual(await listDatabases(conn()), ['master', 'msdb', 'demo']);
  assert.equal(log.tds.find((e) => /sys\.databases/.test(e.sql)).database, 'master');
  const answer = await listSchemas(conn({ migrationMode: undefined }));
  assert.equal(answer.migrationMode, 'multi-db');
  assert.deepEqual(answer.items.map((i) => [i.name, i.pgSchema]), [['dbo', 'demo_dbo'], ['guest', 'demo_guest'], ['sales', 'demo_sales']]);
  assert.equal(answer.items[0].label, 'dbo  (PostgreSQL: demo_dbo)');
});

test('Check server reports both ports: Babelfish version and mode, and whether the PostgreSQL port answers', async () => {
  makeServer({
    tds: () => ({ rows: [{ babelfish_version: '6.1.0', product_version: '12.0.2000.8', migration_mode: 'multi-db', database_name: 'demo' }] }),
    pg: () => ({ rows: [{ version: '18.4', database: 'babelfish_db', schema_exists: true }] }),
  });
  assert.deepEqual(await serverInfo(conn()), {
    tds: { ok: true, babelfishVersion: '6.1.0', productVersion: '12.0.2000.8', migrationMode: 'multi-db', database: 'demo' },
    postgres: { ok: true, version: '18.4', database: 'babelfish_db', schema: 'demo_dbo', schemaExists: true },
  });
  makeServer({ tds: () => ({ rows: [{ babelfish_version: '6.1.0' }] }), pgDown: true });
  const down = await serverInfo(conn());
  assert.equal(down.tds.ok, true);
  assert.equal(down.postgres.ok, false);
  assert.match(down.postgres.error, /PostgreSQL port of Babelfish/);
});

test('sameTarget, nameHint, agentHint, type labels and column names', () => {
  assert.equal(sameTarget(conn(), conn({ name: 'other', schema: 'sales', DATABASE: 'x' })), true);
  assert.equal(sameTarget(conn(), conn({ database: 'master' })), false);
  assert.equal(sameTarget(conn(), conn({ port: 1434 })), false);
  assert.equal(nameHint(conn()), 'demo');
  assert.equal(nameHint(conn({ database: '' })), 'bf.example.com');
  const hint = agentHint(conn());
  assert.match(hint, /T-SQL/);
  assert.match(hint, /-- babelfish: postgres/);
  assert.match(hint, /schema demo_dbo in database babelfish_db \(migration mode multi-db\)/);
  assert.doesNotMatch(agentHint({}), /connection's T-SQL database/);
  assert.equal(typeLabel('varchar', -1), 'varchar(max)');
  assert.equal(typeLabel('nchar', 6), 'nchar(3)');
  assert.equal(typeLabel('datetime2', 8, 27, 0), 'datetime2(0)');
  assert.equal(typeLabel('int'), 'int');
  assert.deepEqual(uniqueNames([{ name: 'a' }, { name: 'a' }, {}]), ['a', 'a_2', 'column3']);
});
