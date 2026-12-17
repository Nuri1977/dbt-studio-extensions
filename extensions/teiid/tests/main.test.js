// The main half against a stand-in for node-postgres: what Studio is given,
// connection settings with the VDB and its version, results, Stop (which
// closes the session), Teiid's errors and the Data tree from the SYS schema.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const extension = require('../main.js');
const {
  descriptor,
  toConfig,
  databaseOf,
  validate,
  test: testConnection,
  query,
  extractSchema,
  listSchemas,
  sameTarget,
  nameHint,
  agentHint,
  messageOf,
  typeLabel,
  uniqueNames,
  toCell,
  studioPaging,
  schemaFilter,
  closeAllClients,
  clients,
  SYSTEM_SCHEMAS,
  DEFAULT_PORT,
  setDriver,
} = extension.internals;

// ------------------------------------------------- a stand-in driver

// `answer(sql, values, client, options)` gives a pg result or throws. The
// statement 'WAIT' runs until the client's socket is destroyed, and then
// fails the way node-postgres does. A cancel request is never sent: Teiid
// ignores it.
const makeDriver = (answer) => {
  const created = [];
  class Client {
    constructor(config) {
      this.config = config;
      this.ended = false;
      this.destroyed = false;
      this.statements = [];
      this.listeners = {};
      this.waiting = null;
      const client = this;
      this.connection = {
        stream: {
          destroy() {
            client.destroyed = true;
            if (client.waiting) client.waiting(new Error('Connection terminated unexpectedly'));
            if (client.listeners.error) client.listeners.error(new Error('Connection terminated unexpectedly'));
          },
        },
      };
      created.push(this);
    }
    on(event, fn) {
      // The extension adds a quiet error listener first, then its own.
      this.listeners[event] = fn;
      return this;
    }
    async connect() {
      if (this.config.host === 'unreachable') {
        throw Object.assign(new Error('connect ECONNREFUSED 10.0.0.1:35432'), {
          code: 'ECONNREFUSED',
          address: '10.0.0.1',
          port: 35432,
        });
      }
    }
    query(textOrOptions, values) {
      const sql = typeof textOrOptions === 'string' ? textOrOptions : textOrOptions.text;
      this.statements.push(sql);
      if (this.destroyed) return Promise.reject(new Error('Client was closed and is not queryable'));
      if (sql === 'WAIT') {
        return new Promise((_resolve, reject) => {
          this.waiting = reject;
        });
      }
      return new Promise((resolve, reject) =>
        setImmediate(() => {
          try {
            resolve(answer(sql, values || (textOrOptions && textOrOptions.values), this, textOrOptions));
          } catch (error) {
            reject(error);
          }
        }),
      );
    }
    async end() {
      this.ended = true;
    }
  }
  const types = { getTypeParser: () => (value) => `parsed:${value}` };
  return { Client, types, created };
};

const conn = (extra) => ({
  type: 'teiid',
  name: 'sales',
  host: 'teiid.example.com',
  port: 35432,
  username: 'analyst',
  password: 'secret',
  database: 'sales',
  vdbVersion: '',
  schema: '',
  sslmode: 'disable',
  ...extra,
});

test.afterEach(async () => {
  await closeAllClients();
});

// ------------------------------------------------------- descriptor

test('describes Teiid to Studio', () => {
  assert.equal(descriptor.type, 'teiid');
  assert.equal(descriptor.displayName, 'Teiid');
  assert.deepEqual(descriptor.sql.rules, { quote: 'double', folding: 'none', limit: 'limit' });
  assert.equal(descriptor.lineageDialect, 'postgres');
  assert.equal(descriptor.capabilities.dbt, false);
  assert.deepEqual(descriptor.aliases, ['teiid-vdb', 'teiid-odbc']);
  assert.equal(DEFAULT_PORT, 35432);
  assert.deepEqual(SYSTEM_SCHEMAS, ['SYS', 'SYSADMIN', 'pg_catalog']);
});

test('activate registers the connection and the model picker, with no dbt or Rosetta parts', async () => {
  const registered = [];
  const handlers = {};
  const logged = [];
  extension.activate({
    connections: { register: (item) => registered.push(item) },
    ipc: { handle: (name, fn) => (handlers[name] = fn) },
    log: { info: (text) => logged.push(text) },
  });
  assert.equal(registered.length, 1);
  const item = registered[0];
  ['validate', 'test', 'query', 'extractSchema', 'sameTarget', 'nameHint', 'agentHint', 'dispose'].forEach((key) =>
    assert.equal(typeof item[key], 'function', key),
  );
  assert.equal(item.integrations, undefined);
  assert.deepEqual(logged, ['Teiid connections are available']);

  setDriver(makeDriver(() => ({ rows: [{ name: 'crm' }, { name: 'shop' }] })));
  assert.deepEqual(await handlers['teiid:list-models']({}, conn()), { ok: true, items: ['crm', 'shop'] });
  assert.deepEqual(await handlers['teiid:list-models']({}, undefined), { ok: false, error: 'Host is required' });
});

test('the bundled driver loads and has what the extension uses', () => {
  const pg = require(path.join(__dirname, '..', 'vendor', 'pg.js'));
  assert.equal(typeof pg.Client, 'function');
  assert.equal(typeof pg.types.getTypeParser, 'function');
  const client = new pg.Client(toConfig(conn({ host: '127.0.0.1', port: 1 })));
  ['connect', 'query', 'end', 'on'].forEach((name) => assert.equal(typeof client[name], 'function', name));
  assert.equal(typeof client.connection.stream.destroy, 'function');
});

// ------------------------------------------------------ connecting

test('client settings carry the login, the VDB with its version and the TLS mode', () => {
  const config = toConfig(conn());
  assert.equal(config.host, 'teiid.example.com');
  assert.equal(config.port, 35432);
  assert.equal(config.user, 'analyst');
  assert.equal(config.password, 'secret');
  assert.equal(config.database, 'sales');
  assert.equal(config.application_name, 'Rosetta DBT Studio');
  assert.equal(config.ssl, false);
  assert.equal(toConfig(conn({ vdbVersion: '2' })).database, 'sales.2');
  assert.equal(toConfig(conn({ vdbVersion: 3 })).database, 'sales.3');
  assert.equal(toConfig(conn({ vdbVersion: ' ' })).database, 'sales');
  assert.equal(databaseOf(conn({ database: ' sales ', vdbVersion: '1.0.0' })), 'sales.1.0.0');
  assert.deepEqual(toConfig(conn({ sslmode: 'require' })).ssl, { rejectUnauthorized: false });
  assert.deepEqual(toConfig(conn({ sslmode: 'verify-full' })).ssl, { rejectUnauthorized: true });
  assert.equal(toConfig(conn({ sslmode: 'verify-ca' })).ssl.checkServerIdentity(), undefined);
  assert.equal(toConfig(conn({ sslmode: undefined })).ssl, false);
  assert.equal(toConfig(conn({ port: '' })).port, 35432);
  assert.equal(toConfig(conn({ password: undefined })).password, '');
});

test('validate names the field that is wrong', async () => {
  await validate(conn());
  await validate(conn({ port: '', vdbVersion: '1', schema: 'My Model' }));
  await assert.rejects(validate(conn({ host: ' ' })), /Host is required/);
  await assert.rejects(validate(conn({ port: 'abc' })), /Port must be/);
  await assert.rejects(validate(conn({ port: 70000 })), /Port must be/);
  await assert.rejects(validate(conn({ database: '' })), /VDB is required/);
  await assert.rejects(validate(conn({ database: 'sales.1' })), /put the version in VDB version/);
  await assert.rejects(validate(conn({ vdbVersion: 'v1' })), /VDB version must be like 1/);
  await assert.rejects(validate(conn({ username: '' })), /User is required/);
  await assert.rejects(validate(conn({ sslmode: 'prefer' })), /Unknown SSL mode/);
  await assert.rejects(validate(conn({ schema: 'a\nb' })), /control characters/);
});

test('the connection test opens its own client, checks the model and closes it', async () => {
  const seen = [];
  const driver = makeDriver((sql, values) => {
    seen.push([sql, values]);
    return { rows: [[1]], fields: [{ name: 'ok' }] };
  });
  setDriver(driver);
  assert.equal(await testConnection(conn({ schema: 'crm' })), true);
  assert.equal(driver.created.length, 1);
  assert.equal(driver.created[0].ended, true);
  assert.equal(clients.size, 0);
  assert.deepEqual(
    seen.map(([sql]) => sql),
    ['SELECT 1 AS "ok"', 'SELECT 1 FROM SYS.Schemas WHERE UCASE(Name) = UCASE($1)'],
  );
  assert.deepEqual(seen[1][1], ['crm']);
  // No model: no model check.
  setDriver(makeDriver(() => ({ rows: [[1]] })));
  assert.equal(await testConnection(conn()), true);
});

test('the connection test reports a model that is not there', async () => {
  setDriver(makeDriver((sql) => (/SYS\.Schemas/.test(sql) ? { rows: [] } : { rows: [[1]] })));
  await assert.rejects(testConnection(conn({ schema: 'nope', vdbVersion: '2' })), /^Error: The model nope was not found in VDB sales\.2$/);
});

test('a failed connection test says why, with a line of help for Teiid\'s codes', async () => {
  setDriver(makeDriver(() => ({ rows: [] })));
  await assert.rejects(
    testConnection(conn({ host: 'unreachable' })),
    /Nothing answers at 10\.0\.0\.1:35432\. Is Teiid running, with its ODBC \(PostgreSQL\) port on this port/,
  );
  const login = 'TEIID50072 The username "analyst" and/or password and/or payload token could not be authenticated by security domain teiid-security.';
  setDriver(
    makeDriver(() => {
      throw Object.assign(new Error(login), { code: '08001', detail: `org.teiid.jdbc.TeiidSQLException: ${login}` });
    }),
  );
  await assert.rejects(
    testConnection(conn()),
    (error) => error.message === `Wrong user name or password (Teiid's security domain refused the login).\n${login}`,
  );
  assert.equal(
    messageOf(Object.assign(new Error('TEIID40046 VDB "nope" version "null" does not exist.'), { code: '08001' })),
    'The VDB does not exist on this server, or is not active (yet). Check its name and version.\nTEIID40046 VDB "nope" version "null" does not exist.',
  );
  assert.match(messageOf(new Error('The server does not support SSL connections')), /pick SSL mode disable/);
  assert.match(messageOf(new Error('Connection terminated unexpectedly')), /JDBC port \(31000\) speaks another protocol/);
  assert.match(messageOf(new Error('timeout expired')), /Is this Teiid's ODBC/);
  assert.equal(messageOf(Object.assign(new Error('x'), { code: 'ENOTFOUND', hostname: 'nohost' })), 'The host nohost was not found');
  assert.match(messageOf(Object.assign(new Error('x'), { code: 'ETIMEDOUT' })), /did not answer in time/);
  assert.equal(messageOf(null), 'Unknown error');
});

// ------------------------------------------------------------ query

test('a query returns rows by column name, with text for dates, times and big numbers', async () => {
  const driver = makeDriver((sql, _values, _client, options) => {
    assert.equal(options.rowMode, 'array');
    [1082, 1083, 1114, 1184, 1266, 1186, 20, 1700].forEach((oid) => assert.equal(options.types.getTypeParser(oid)('v'), 'v'));
    assert.equal(options.types.getTypeParser(23)('7'), 'parsed:7');
    return {
      rowCount: 2,
      fields: [
        { name: 'id', dataTypeID: 20 },
        { name: 'expr1', dataTypeID: 1043 },
        { name: 'expr1', dataTypeID: 1043 },
        { name: 'raw', dataTypeID: 17 },
        { name: 'list', dataTypeID: 1007 },
      ],
      rows: [
        ['9007199254740993', 'a', 'b', Buffer.from([1, 255]), [1, 2]],
        ['2', null, { k: 1 }, null, null],
      ],
    };
  });
  setDriver(driver);
  const result = await query(conn(), 'SELECT 1');
  assert.equal(result.success, true);
  assert.equal(result.rowCount, 2);
  assert.deepEqual(result.fields, [
    { name: 'id', type: 20 },
    { name: 'expr1', type: 1043 },
    { name: 'expr1_2', type: 1043 },
    { name: 'raw', type: 17 },
    { name: 'list', type: 1007 },
  ]);
  assert.deepEqual(result.data[0], { id: '9007199254740993', expr1: 'a', expr1_2: 'b', raw: '\\x01ff', list: '[1,2]' });
  assert.deepEqual(result.data[1], { id: '2', expr1: null, expr1_2: '{"k":1}', raw: null, list: null });
});

test('queries reuse one session per connection settings', async () => {
  const driver = makeDriver(() => ({ rows: [], fields: [], rowCount: 0 }));
  setDriver(driver);
  await query(conn(), 'SELECT 1');
  await query(conn({ name: 'renamed', schema: 'crm' }), 'SELECT 2');
  assert.equal(driver.created.length, 1);
  assert.deepEqual(driver.created[0].statements, ['SELECT 1', 'SELECT 2']);
  await query(conn({ vdbVersion: '2' }), 'SELECT 3');
  await query(conn({ username: 'other' }), 'SELECT 4');
  assert.equal(driver.created.length, 3);
  assert.equal(clients.size, 3);
  await closeAllClients();
  assert.equal(clients.size, 0);
  assert.equal(driver.created[0].ended, true);
});

test('a client the server drops is not reused', async () => {
  const driver = makeDriver(() => ({ rows: [], fields: [], rowCount: 0 }));
  setDriver(driver);
  await query(conn(), 'SELECT 1');
  driver.created[0].listeners.end();
  assert.equal(clients.size, 0);
  await query(conn(), 'SELECT 1');
  assert.equal(driver.created.length, 2);
});

test('several statements show the last result; a statement without rows gives a count', async () => {
  setDriver(
    makeDriver(() => [
      { rows: [], fields: [], rowCount: 1 },
      { rows: [[5]], fields: [{ name: 'n', dataTypeID: 23 }], rowCount: 1 },
    ]),
  );
  const result = await query(conn(), 'INSERT ...; SELECT n');
  assert.deepEqual(result.data, [{ n: 5 }]);

  setDriver(makeDriver(() => ({ rows: [], fields: [], rowCount: 3 })));
  const insert = await query(conn({ name: 'other', vdbVersion: '9' }), 'INSERT INTO shop.t VALUES (1),(2),(3)');
  assert.deepEqual(insert, { success: true, data: [], fields: [], rowCount: 3 });
});

test('Stop closes the session, and the next query opens a new one', async () => {
  const driver = makeDriver(() => ({ rows: [[1]], fields: [{ name: 'one', dataTypeID: 23 }] }));
  setDriver(driver);
  let cancel = null;
  const running = query(conn(), 'WAIT', { onCancelable: (fn) => (cancel = fn) });
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(typeof cancel, 'function');
  await cancel();
  assert.deepEqual(await running, { success: false, error: 'Query cancelled' });
  const [first] = driver.created;
  assert.equal(first.destroyed, true);
  // No second connection is opened to cancel: Teiid ignores cancel requests.
  assert.equal(driver.created.length, 1);
  assert.equal(clients.size, 0);
  assert.deepEqual((await query(conn(), 'SELECT 1')).data, [{ one: 1 }]);
  assert.equal(driver.created.length, 2);
  assert.deepEqual(driver.created[1].statements, ['SELECT 1']);
});

test('Stop after the query ended still only closes that session', async () => {
  const driver = makeDriver(() => ({ rows: [[1]], fields: [{ name: 'one', dataTypeID: 23 }] }));
  setDriver(driver);
  let cancel = null;
  assert.equal((await query(conn(), 'SELECT 1', { onCancelable: (fn) => (cancel = fn) })).success, true);
  const other = makeDriver(() => ({ rows: [[2]], fields: [{ name: 'two', dataTypeID: 23 }] }));
  setDriver(other);
  // A new session for other settings is untouched by the late Stop.
  await query(conn({ vdbVersion: '2' }), 'SELECT 2');
  await cancel();
  assert.equal(driver.created[0].destroyed, true);
  assert.equal(other.created[0].destroyed, false);
  assert.equal(clients.size, 1);
});

test('a failed query gives Teiid\'s message with a line of help, without the repeated DETAIL', async () => {
  const message = 'Group does not exist: nosuch';
  setDriver(
    makeDriver(() => {
      throw Object.assign(new Error(message), { code: '50000', detail: `org.teiid.jdbc.TeiidSQLException: ${message}` });
    }),
  );
  assert.deepEqual(await query(conn(), 'SELECT * FROM nosuch'), {
    success: false,
    error:
      'The table or view was not found. Teiid names it model.table (the models are the schemas in the Data tree); a name that more than one model has must be qualified.\nGroup does not exist: nosuch',
  });
  assert.equal(
    messageOf(Object.assign(new Error('TEIID31100 Parsing error: Encountered "[*]SELEC[*] 1"'), { detail: 'other words', hint: 'try' })),
    'Syntax error.\nTEIID31100 Parsing error: Encountered "[*]SELEC[*] 1"\nDETAIL: other words\nHINT: try',
  );
  assert.match(messageOf(new Error('TEIID31118 Element "x" is not defined by any relevant group.')), /^The column was not found/);
  // A message without a known code is kept as it is.
  assert.equal(messageOf(new Error('TEIID30328 Unable to evaluate (1 / 0)')), 'TEIID30328 Unable to evaluate (1 / 0)');
});

test("Studio's notebook row cap goes on the query itself", async () => {
  const seen = [];
  setDriver(
    makeDriver((sql) => {
      seen.push(sql);
      return { rows: [], fields: [] };
    }),
  );
  await query(conn(), 'SELECT * FROM (\nSELECT * FROM shop.t ORDER BY id\n) AS rs_result LIMIT 100');
  assert.deepEqual(seen, ['SELECT * FROM shop.t ORDER BY id\nLIMIT 100']);
});

test('studioPaging leaves a query that limits itself, and other text, alone', () => {
  const wrapped = 'SELECT * FROM (\nSELECT * FROM t LIMIT 5\n) AS rs_result LIMIT 100';
  assert.equal(studioPaging(wrapped), wrapped);
  const fetch = 'SELECT * FROM (\nSELECT * FROM t OFFSET 1 ROWS FETCH NEXT 5 ROWS ONLY\n) AS rs_result LIMIT 100';
  assert.equal(studioPaging(fetch), fetch);
  assert.equal(
    studioPaging("SELECT * FROM (\nSELECT 'limit' AS w, (SELECT 1 LIMIT 1) AS x -- note\n) AS rs_result LIMIT 10"),
    "SELECT 'limit' AS w, (SELECT 1 LIMIT 1) AS x -- note\nLIMIT 10",
  );
  assert.equal(studioPaging('SELECT * FROM (\nSELECT 1;\n) AS rs_result LIMIT 3'), 'SELECT 1\nLIMIT 3');
  assert.equal(studioPaging('SELECT 1'), 'SELECT 1');
  assert.equal(studioPaging(undefined), undefined);
});

// ----------------------------------------------------------- schema

const col = (schema, table, name, position, extra) => ({
  table_schema: schema,
  table_name: table,
  table_type: 'Table',
  is_physical: true,
  column_name: name,
  ordinal_position: position,
  data_type: 'integer',
  length: 10,
  precision: 10,
  scale: 0,
  null_type: 'Nullable',
  is_auto: false,
  column_default: null,
  ...extra,
});

const schemaDriver = (seen) =>
  makeDriver((sql, values) => {
    seen.push([sql, values]);
    if (/SYS\.KeyColumns/.test(sql)) {
      return {
        rows: [
          { table_schema: 'shop', table_name: 'orders', column_name: 'id', ordinal_position: 1, constraint_type: 'Primary', constraint_name: 'PK_ORDERS' },
          { table_schema: 'shop', table_name: 'lines', column_name: 'order_id', ordinal_position: 1, constraint_type: 'Primary', constraint_name: 'PK_LINES' },
          { table_schema: 'shop', table_name: 'lines', column_name: 'line', ordinal_position: 2, constraint_type: 'Primary', constraint_name: 'PK_LINES' },
          {
            table_schema: 'shop', table_name: 'lines', column_name: 'order_id', ordinal_position: 1, constraint_type: 'Foreign',
            constraint_name: 'lines_order_fk', ref_schema: 'shop', ref_table: 'orders', ref_column: 'id',
          },
          // A foreign key to a table the VDB does not have.
          { table_schema: 'shop', table_name: 'lines', column_name: 'line', ordinal_position: 1, constraint_type: 'Foreign', constraint_name: 'lost_fk' },
        ],
      };
    }
    return {
      rows: [
        col('shop', 'orders', 'id', 1, { null_type: 'No Nulls', is_auto: true }),
        col('shop', 'orders', 'amount', 2, { data_type: 'bigdecimal', precision: 10, scale: 2, length: 10 }),
        col('shop', 'orders', 'note', 3, { data_type: 'string', length: 20 }),
        col('shop', 'orders', 'body', 4, { data_type: 'clob', length: 2147483647 }),
        col('shop', 'lines', 'order_id', 1, { data_type: 'long', null_type: 'No Nulls' }),
        col('shop', 'lines', 'line', 2, { null_type: 'No Nulls' }),
        col('shop', 'source_view', 'id', 1, { table_type: 'View' }),
        col('reports', 'totals', 'name', 1, { is_physical: false, data_type: 'string', length: 4000 }),
        col('reports', 'totals', 'total', 2, { is_physical: false, data_type: 'bigdecimal', precision: 32767, scale: 16383 }),
      ],
    };
  });

test('the Data tree gets models, tables, views, Teiid type names, primary keys and foreign keys', async () => {
  const seen = [];
  setDriver(schemaDriver(seen));
  const { tables } = await extractSchema(conn());
  assert.deepEqual(
    tables.map((t) => [t.schema, t.name, t.type, t.columns.map((c) => c.typeName)]),
    [
      ['shop', 'orders', 'TABLE', ['integer', 'bigdecimal(10,2)', 'string(20)', 'clob']],
      ['shop', 'lines', 'TABLE', ['long', 'integer']],
      ['shop', 'source_view', 'VIEW', ['integer']],
      ['reports', 'totals', 'VIEW', ['string', 'bigdecimal']],
    ],
  );
  const [id, amount, note] = tables[0].columns;
  assert.equal(id.primaryKey, true);
  assert.equal(id.primaryKeySequenceId, 1);
  assert.equal(id.autoincrement, true);
  assert.equal(id.nullable, false);
  assert.equal(amount.precision, 10);
  assert.equal(amount.scale, 2);
  assert.equal(amount.autoincrement, false);
  assert.equal(amount.nullable, true);
  assert.equal(note.columnDisplaySize, 20);
  const [orderId, line] = tables[1].columns;
  assert.equal(line.primaryKeySequenceId, 2);
  assert.deepEqual(orderId.foreignKeys, [{ name: 'lines_order_fk', schema: 'shop', tableName: 'orders', columnName: 'id', keySeq: 1 }]);
  assert.deepEqual(line.foreignKeys, []);
  // The whole VDB, without a model parameter.
  assert.deepEqual(seen.map(([, values]) => values), [[], []]);
});

test('the Data tree reads the SYS schema, with quoted aliases, and leaves out Teiid\'s own schemas', async () => {
  const seen = [];
  setDriver(schemaDriver(seen));
  await extractSchema(conn());
  const [[columnsSql], [keysSql]] = seen;
  assert.match(columnsSql, /FROM SYS\.Columns AS c/);
  assert.match(columnsSql, /JOIN SYS\.Tables AS t ON t\.SchemaName = c\.SchemaName AND t\.Name = c\.TableName/);
  assert.match(columnsSql, /c\.SchemaName AS "table_schema"/);
  assert.match(columnsSql, /t\.IsPhysical AS "is_physical"/);
  assert.match(columnsSql, /c\.SchemaName NOT IN \('SYS', 'SYSADMIN', 'pg_catalog'\)/);
  assert.match(keysSql, /FROM SYS\.KeyColumns AS k/);
  assert.match(keysSql, /r\.UID = k\.RefKeyUID AND r\.Position = k\.Position/);
  assert.match(keysSql, /k\.KeyType IN \('Primary', 'Foreign'\)/);
  assert.match(keysSql, /k\.SchemaName NOT IN \('SYS', 'SYSADMIN', 'pg_catalog'\)/);
  assert.doesNotMatch(columnsSql, /information_schema/);
});

test('a model on the connection keeps the Data tree to it; system schemas show when asked', async () => {
  const seen = [];
  setDriver(schemaDriver(seen));
  await extractSchema(conn({ schema: 'shop' }));
  assert.deepEqual(seen.map(([, values]) => values), [['shop'], ['shop']]);
  assert.match(seen[0][0], /AND UCASE\(c\.SchemaName\) = UCASE\(\$1\)/);
  assert.match(seen[1][0], /AND UCASE\(k\.SchemaName\) = UCASE\(\$1\)/);
  // The same session serves both settings: only the SQL differs.
  const again = [];
  await closeAllClients();
  setDriver(schemaDriver(again));
  await extractSchema(conn({ showSystem: true }));
  assert.doesNotMatch(again[0][0], /NOT IN/);
  assert.equal(schemaFilter('x', { showSystem: true }), '1 = 1');
  assert.equal(schemaFilter('x', {}), "x NOT IN ('SYS', 'SYSADMIN', 'pg_catalog')");
});

test('a Data tree error reads like a query error', async () => {
  setDriver(
    makeDriver(() => {
      throw new Error('TEIID31095 User analyst is not authorized');
    }),
  );
  await assert.rejects(extractSchema(conn()), /^Error: This user may not do that \(the VDB's data roles\)\.\nTEIID31095/);
});

test('the model picker lists the VDB\'s models from SYS.Schemas', async () => {
  const driver = makeDriver((sql) => {
    assert.match(sql, /FROM SYS\.Schemas WHERE Name NOT IN \('SYS', 'SYSADMIN', 'pg_catalog'\) ORDER BY Name/);
    return { rows: [{ name: 'reports' }, { name: 'shop' }] };
  });
  setDriver(driver);
  assert.deepEqual(await listSchemas(conn({ schema: 'shop' })), ['reports', 'shop']);
  assert.equal(driver.created[0].statements.length, 1);
  assert.equal(driver.created[0].ended, true);
  await assert.rejects(listSchemas(conn({ host: '' })), /Host is required/);
  await assert.rejects(listSchemas(conn({ database: '' })), /VDB is required/);
});

// ------------------------------------------------------------ hints

test('sameTarget, nameHint and agentHint', () => {
  assert.equal(sameTarget(conn(), conn({ host: 'TEIID.example.com', schema: 'other' })), true);
  assert.equal(sameTarget(conn(), conn({ database: 'SALES' })), true);
  assert.equal(sameTarget(conn(), conn({ database: 'other' })), false);
  assert.equal(sameTarget(conn(), conn({ vdbVersion: '2' })), false);
  assert.equal(sameTarget(conn(), conn({ port: 1 })), false);
  assert.equal(sameTarget(conn({ port: '' }), conn({ port: 35432 })), true);
  assert.equal(nameHint(conn()), 'sales');
  assert.equal(nameHint(conn({ database: '' })), 'teiid.example.com');
  const hint = agentHint();
  assert.match(hint, /Teiid/);
  assert.match(hint, /model\.table/);
  assert.match(hint, /SYS\.Tables/);
  assert.match(hint, /LIMIT n/);
});

test('type labels, cells and column names', () => {
  assert.equal(typeLabel({ data_type: 'string', length: 100 }), 'string(100)');
  assert.equal(typeLabel({ data_type: 'string', length: 4000 }), 'string');
  assert.equal(typeLabel({ data_type: 'varbinary', length: 16 }), 'varbinary(16)');
  assert.equal(typeLabel({ data_type: 'bigdecimal', precision: 10, scale: 2 }), 'bigdecimal(10,2)');
  assert.equal(typeLabel({ data_type: 'bigdecimal', precision: 32767, scale: 16383 }), 'bigdecimal');
  assert.equal(typeLabel({ data_type: 'integer', length: 10, precision: 10 }), 'integer');
  assert.equal(typeLabel({ data_type: 'timestamp' }), 'timestamp');
  assert.equal(toCell(new Date('2026-01-02T03:04:05Z')), '2026-01-02T03:04:05.000Z');
  assert.equal(toCell(Buffer.from('ab')), '\\x6162');
  assert.equal(toCell(null), null);
  assert.deepEqual(uniqueNames([{ name: 'a' }, { name: 'a' }, {}]), ['a', 'a_2', 'column3']);
});

test('deactivate closes every client', async () => {
  const driver = makeDriver(() => ({ rows: [], fields: [] }));
  setDriver(driver);
  await query(conn(), 'SELECT 1');
  assert.equal(clients.size, 1);
  await extension.deactivate();
  assert.equal(clients.size, 0);
  assert.equal(driver.created[0].ended, true);
});
