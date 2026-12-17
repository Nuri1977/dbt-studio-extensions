// The main half against a stand-in for node-postgres: what Studio is given,
// connection setup, results, Stop, errors (also in Chinese) and the Data tree.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const extension = require('../main.js');
const {
  descriptor,
  toConfig,
  setupOf,
  quoteIdent,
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
  closeAllClients,
  clients,
  SYSTEM_SCHEMAS,
  DEFAULT_PORT,
  DEFAULT_DATABASE,
  DEFAULT_USER,
  setDriver,
} = extension.internals;

// ------------------------------------------------- a stand-in driver

// `answer(sql, values, client, options)` gives a pg result or throws. SET
// statements answer empty unless `answer` throws for them. The statement
// 'WAIT' runs until it is cancelled (SYS_CANCEL_BACKEND by process id).
const makeDriver = (answer) => {
  const created = [];
  const running = new Map();
  let next = 100;
  class Client {
    constructor(config) {
      this.config = config;
      this.processID = (next += 1);
      this.ended = false;
      this.statements = [];
      this.listeners = {};
      created.push(this);
    }
    on(event, fn) {
      this.listeners[event] = fn;
      return this;
    }
    async connect() {
      if (this.config.host === 'unreachable') {
        throw Object.assign(new Error('connect ECONNREFUSED 10.0.0.1:54321'), {
          code: 'ECONNREFUSED',
          address: '10.0.0.1',
          port: 54321,
        });
      }
    }
    query(textOrOptions, values) {
      const sql = typeof textOrOptions === 'string' ? textOrOptions : textOrOptions.text;
      this.statements.push(sql);
      if (sql === 'WAIT') {
        return new Promise((_resolve, reject) => {
          running.set(this.processID, () =>
            reject(Object.assign(new Error('canceling statement due to user request'), { code: '57014' })),
          );
        });
      }
      if (/SYS_CANCEL_BACKEND/.test(sql)) {
        this.cancelValues = values;
        const stop = running.get(values[0]);
        running.delete(values[0]);
        if (stop) stop();
        return Promise.resolve({ rows: [], fields: [] });
      }
      return new Promise((resolve, reject) =>
        setImmediate(() => {
          try {
            const result = answer(sql, values || (textOrOptions && textOrOptions.values), this, textOrOptions);
            resolve(result === undefined && /^SET /.test(sql) ? { rows: [], fields: [] } : result);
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
  type: 'kingbase',
  name: 'flights',
  host: 'kes.example.com',
  port: 54321,
  username: 'ANALYST',
  password: 'secret',
  database: 'SHOP',
  schema: 'DEMO',
  sslmode: 'require',
  ...extra,
});

const userStatements = (client) => client.statements.filter((sql) => !/^SET /.test(sql));

test.afterEach(async () => {
  await closeAllClients();
});

// ------------------------------------------------------- descriptor

test('describes KingbaseES to Studio', () => {
  assert.equal(descriptor.type, 'kingbase');
  assert.equal(descriptor.displayName, 'KingbaseES');
  assert.deepEqual(descriptor.sql.rules, { quote: 'double', folding: 'upper', limit: 'limit' });
  assert.equal(descriptor.lineageDialect, 'postgres');
  assert.equal(descriptor.capabilities.dbt, false);
  assert.deepEqual(descriptor.aliases, ['kingbasees', 'kes', 'kingbase-es', 'kingbase8']);
  assert.equal(DEFAULT_PORT, 54321);
  assert.equal(DEFAULT_DATABASE, 'TEST');
  assert.equal(DEFAULT_USER, 'SYSTEM');
  assert.deepEqual(SYSTEM_SCHEMAS, [
    'SYS_CATALOG',
    'INFORMATION_SCHEMA',
    'SYS_TOAST',
    'SYS_HM',
    'SYSLOGICAL',
    'XLOG_RECORD_READ',
    'SYSAUDIT',
  ]);
});

test('activate registers the connection and the schema picker, with no dbt or Rosetta parts', async () => {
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
  assert.deepEqual(logged, ['KingbaseES connections are available']);

  setDriver(makeDriver(() => ({ rows: [{ schema_name: 'DEMO' }, { schema_name: 'PUBLIC' }] })));
  assert.deepEqual(await handlers['kingbase:list-schemas']({}, conn()), { ok: true, items: ['DEMO', 'PUBLIC'] });
  assert.deepEqual(await handlers['kingbase:list-schemas']({}, undefined), { ok: false, error: 'Host is required' });
});

test('the bundled driver loads and has what the extension uses', () => {
  const pg = require(path.join(__dirname, '..', 'vendor', 'pg.js'));
  assert.equal(typeof pg.Client, 'function');
  assert.equal(typeof pg.types.getTypeParser, 'function');
  const client = new pg.Client(toConfig(conn({ host: '127.0.0.1', port: 1 })));
  ['connect', 'query', 'end', 'on'].forEach((name) => assert.equal(typeof client[name], 'function', name));
});

// ------------------------------------------------------ connecting

test('client settings carry the login, database and TLS mode, with defaults', () => {
  const config = toConfig(conn());
  assert.equal(config.host, 'kes.example.com');
  assert.equal(config.port, 54321);
  assert.equal(config.user, 'ANALYST');
  assert.equal(config.password, 'secret');
  assert.equal(config.database, 'SHOP');
  assert.equal(config.application_name, 'Rosetta DBT Studio');
  assert.equal(config.options, undefined);
  assert.deepEqual(config.ssl, { rejectUnauthorized: false });
  assert.equal(toConfig(conn({ sslmode: 'disable' })).ssl, false);
  assert.equal(toConfig(conn({ sslmode: undefined })).ssl, false);
  assert.deepEqual(toConfig(conn({ sslmode: 'verify-full' })).ssl, { rejectUnauthorized: true });
  assert.equal(toConfig(conn({ sslmode: 'verify-ca' })).ssl.checkServerIdentity(), undefined);
  assert.equal(toConfig(conn({ port: '', database: ' ' })).port, 54321);
  assert.equal(toConfig(conn({ database: '' })).database, 'TEST');
  assert.equal(toConfig(conn({ password: undefined })).password, '');
});

test('each connection asks for English messages and puts the schema first on the search path', () => {
  assert.deepEqual(setupOf(conn()), [
    { sql: "SET lc_messages TO 'C'", optional: true },
    { sql: 'SET search_path TO "DEMO", PUBLIC', optional: false },
  ]);
  // PUBLIC or no schema: the server's own search path.
  assert.deepEqual(setupOf(conn({ schema: 'public' })), [{ sql: "SET lc_messages TO 'C'", optional: true }]);
  assert.deepEqual(setupOf(conn({ schema: '', englishMessages: false })), []);
  // A name is quoted, so it is taken as written.
  assert.equal(setupOf(conn({ schema: 'my "odd" Schema', englishMessages: false }))[0].sql, 'SET search_path TO "my ""odd"" Schema", PUBLIC');
  assert.equal(quoteIdent('a"b'), '"a""b"');
});

test('validate names the field that is wrong', async () => {
  await validate(conn());
  await validate(conn({ port: '', schema: '' }));
  await validate(conn({ schema: 'My Schema' }));
  await assert.rejects(validate(conn({ host: ' ' })), /Host is required/);
  await assert.rejects(validate(conn({ port: 'abc' })), /Port must be/);
  await assert.rejects(validate(conn({ port: 70000 })), /Port must be/);
  await assert.rejects(validate(conn({ username: '' })), /User is required/);
  await assert.rejects(validate(conn({ sslmode: 'prefer' })), /Unknown SSL mode/);
  await assert.rejects(validate(conn({ schema: 'a\nb' })), /control characters/);
});

test('the connection test opens its own client, checks the schema and closes it', async () => {
  const seen = [];
  const driver = makeDriver((sql, values) => {
    seen.push([sql, values]);
    if (/schemata/.test(sql)) return { rows: [[1]], fields: [] };
    return { rows: [[1]], fields: [{ name: 'ok' }] };
  });
  setDriver(driver);
  assert.equal(await testConnection(conn()), true);
  assert.equal(driver.created.length, 1);
  assert.equal(driver.created[0].ended, true);
  assert.equal(clients.size, 0);
  assert.deepEqual(
    seen.map(([sql]) => sql),
    [
      "SET lc_messages TO 'C'",
      'SET search_path TO "DEMO", PUBLIC',
      'SELECT 1 AS "ok"',
      'SELECT 1 FROM information_schema.schemata WHERE schema_name = $1',
    ],
  );
  assert.deepEqual(seen[3][1], ['DEMO']);
});

test('the connection test reports a schema that is not there', async () => {
  setDriver(makeDriver((sql) => (/schemata/.test(sql) ? { rows: [] } : { rows: [[1]] })));
  await assert.rejects(testConnection(conn({ schema: 'NOPE' })), /^Error: The schema NOPE was not found in database SHOP/);
});

test('English messages are optional: a user who may not set them still connects', async () => {
  const driver = makeDriver((sql) => {
    if (/lc_messages/.test(sql)) {
      throw Object.assign(new Error('permission denied to set parameter "lc_messages"'), { code: '42501' });
    }
    return { rows: [[1]] };
  });
  setDriver(driver);
  assert.equal(await testConnection(conn({ schema: '' })), true);
  // A search path that cannot be set is an error.
  setDriver(
    makeDriver((sql) => {
      if (/search_path/.test(sql)) throw new Error('invalid value for parameter "search_path"');
      return { rows: [[1]] };
    }),
  );
  await assert.rejects(testConnection(conn()), /invalid value for parameter "search_path"/);
});

test('a failed connection test says why, in English, also when the server answers in Chinese', async () => {
  setDriver(makeDriver(() => ({ rows: [] })));
  await assert.rejects(
    testConnection(conn({ host: 'unreachable' })),
    /Nothing answers at 10\.0\.0\.1:54321\. Is KingbaseES running on this port\?/,
  );
  setDriver(
    makeDriver(() => {
      throw Object.assign(new Error('用户 "ANALYST" Password 认证失败'), { code: '28P01' });
    }),
  );
  await assert.rejects(
    testConnection(conn()),
    /^Error: Wrong user name or password \(SQLSTATE 28P01\)\.\nServer message: 用户 "ANALYST" Password 认证失败$/,
  );
  assert.equal(
    messageOf(Object.assign(new Error('数据库 "NOPE" 不存在'), { code: '3D000' })),
    'The database does not exist (KingbaseES creates TEST by default) (SQLSTATE 3D000).\nServer message: 数据库 "NOPE" 不存在',
  );
  // An English message is kept as it is.
  assert.equal(
    messageOf(Object.assign(new Error('password authentication failed for user "X"'), { code: '28P01' })),
    'password authentication failed for user "X"',
  );
  assert.equal(messageOf(Object.assign(new Error('x'), { code: 'ENOTFOUND', hostname: 'nohost' })), 'The host nohost was not found');
  assert.match(messageOf(Object.assign(new Error('x'), { code: 'ETIMEDOUT' })), /did not answer in time/);
  assert.equal(messageOf(null), 'Unknown error');
});

// ------------------------------------------------------------ query

test('a query returns rows by column name, with text for dates, intervals and big numbers', async () => {
  const driver = makeDriver((sql, _values, _client, options) => {
    if (/^SET /.test(sql)) return undefined;
    assert.equal(options.rowMode, 'array');
    [1082, 1083, 1114, 1184, 1266, 1186, 20, 1700].forEach((oid) => assert.equal(options.types.getTypeParser(oid)('v'), 'v'));
    assert.equal(options.types.getTypeParser(23)('7'), 'parsed:7');
    return {
      rowCount: 2,
      fields: [
        { name: 'ID', dataTypeID: 20 },
        { name: '?COLUMN?', dataTypeID: 25 },
        { name: '?COLUMN?', dataTypeID: 25 },
        { name: 'RAW', dataTypeID: 17 },
      ],
      rows: [
        ['9007199254740993', 'a', 'b', Buffer.from([1, 255])],
        ['2', null, { k: 1 }, null],
      ],
    };
  });
  setDriver(driver);
  const result = await query(conn(), 'SELECT 1');
  assert.equal(result.success, true);
  assert.equal(result.rowCount, 2);
  assert.deepEqual(result.fields, [
    { name: 'ID', type: 20 },
    { name: '?COLUMN?', type: 25 },
    { name: '?COLUMN?_2', type: 25 },
    { name: 'RAW', type: 17 },
  ]);
  assert.deepEqual(result.data[0], { ID: '9007199254740993', '?COLUMN?': 'a', '?COLUMN?_2': 'b', RAW: '\\x01ff' });
  assert.deepEqual(result.data[1], { ID: '2', '?COLUMN?': null, '?COLUMN?_2': '{"k":1}', RAW: null });
});

test('queries reuse one client per connection settings, set up once', async () => {
  const driver = makeDriver(() => ({ rows: [], fields: [], rowCount: 0 }));
  setDriver(driver);
  await query(conn(), 'SELECT 1');
  await query(conn({ name: 'renamed' }), 'SELECT 2');
  assert.equal(driver.created.length, 1);
  assert.deepEqual(driver.created[0].statements, [
    "SET lc_messages TO 'C'",
    'SET search_path TO "DEMO", PUBLIC',
    'SELECT 1',
    'SELECT 2',
  ]);
  await query(conn({ schema: 'RAW' }), 'SELECT 3');
  await query(conn({ englishMessages: false }), 'SELECT 4');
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
    makeDriver((sql) =>
      /^SET /.test(sql)
        ? undefined
        : [
            { rows: [], fields: [], rowCount: 1 },
            { rows: [[5]], fields: [{ name: 'N', dataTypeID: 23 }], rowCount: 1 },
          ],
    ),
  );
  const result = await query(conn(), 'INSERT ...; SELECT N');
  assert.deepEqual(result.data, [{ N: 5 }]);

  setDriver(makeDriver(() => ({ rows: [], fields: [], rowCount: 3 })));
  const insert = await query(conn({ name: 'other', schema: 'X' }), 'INSERT INTO T VALUES (1),(2),(3)');
  assert.deepEqual(insert, { success: true, data: [], fields: [], rowCount: 3 });
});

test('Stop cancels the statement from a second connection with SYS_CANCEL_BACKEND', async () => {
  const driver = makeDriver(() => ({ rows: [[1]], fields: [{ name: 'ONE', dataTypeID: 23 }] }));
  setDriver(driver);
  let cancel = null;
  const running = query(conn(), 'WAIT', { onCancelable: (fn) => (cancel = fn) });
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(typeof cancel, 'function');
  await cancel();
  assert.deepEqual(await running, { success: false, error: 'Query cancelled' });
  const [first, other] = driver.created;
  assert.deepEqual(other.statements, ['SELECT SYS_CANCEL_BACKEND($1::integer)']);
  assert.deepEqual(other.cancelValues, [first.processID]);
  assert.equal(other.ended, true);
  // The first connection stays for the next statement.
  assert.deepEqual((await query(conn(), 'SELECT 1')).data, [{ ONE: 1 }]);
  assert.equal(first.ended, false);
});

test('a statement the server cancels on its own also reads as cancelled', async () => {
  setDriver(
    makeDriver((sql) => {
      if (/^SET /.test(sql)) return undefined;
      throw Object.assign(new Error('canceling statement due to statement timeout'), { code: '57014' });
    }),
  );
  assert.deepEqual(await query(conn(), 'SELECT 1'), { success: false, error: 'Query cancelled' });
});

test('a failed query gives the server message with its detail and a folding hint', async () => {
  setDriver(
    makeDriver((sql) => {
      if (/^SET /.test(sql)) return undefined;
      throw Object.assign(new Error('relation "nope" does not exist'), { code: '42P01', detail: 'searched DEMO' });
    }),
  );
  assert.deepEqual(await query(conn(), 'SELECT * FROM "nope"'), {
    success: false,
    error:
      'relation "nope" does not exist\nDETAIL: searched DEMO\nKingbaseES folds unquoted names to upper case; a name in double quotes must match its case unless the server was set up case-insensitive.',
  });
});

test('PostgreSQL names that KingbaseES renamed get a pointer', () => {
  const sleep = messageOf(
    Object.assign(new Error('function pg_sleep(INTEGER) does not exist'), { code: '42883', hint: 'No function matches.' }),
  );
  assert.equal(sleep, 'function pg_sleep(INTEGER) does not exist\nHINT: No function matches.\nKingbaseES names it sys_sleep(seconds).');
  const catalog = messageOf(Object.assign(new Error('relation "pg_namespace" does not exist'), { code: '42P01' }));
  assert.match(catalog, /sys_class, sys_namespace, sys_stat_activity/);
  // Other errors get no extra line.
  assert.equal(messageOf(Object.assign(new Error('syntax error at or near "FORM"'), { code: '42601' })), 'syntax error at or near "FORM"');
  assert.equal(
    messageOf(Object.assign(new Error('语法错误 在 "FORM" 或附近的'), { code: '42601' })),
    'Syntax error (SQLSTATE 42601).\nServer message: 语法错误 在 "FORM" 或附近的',
  );
});

test("Studio's notebook row cap goes on the query itself", async () => {
  const seen = [];
  setDriver(
    makeDriver((sql) => {
      seen.push(sql);
      return { rows: [], fields: [] };
    }),
  );
  await query(conn({ englishMessages: false, schema: '' }), 'SELECT * FROM (\nSELECT * FROM T ORDER BY ID\n) AS rs_result LIMIT 100');
  assert.deepEqual(seen, ['SELECT * FROM T ORDER BY ID\nLIMIT 100']);
});

test('studioPaging leaves a query that limits itself, and other text, alone', () => {
  const wrapped = 'SELECT * FROM (\nSELECT * FROM T LIMIT 5\n) AS rs_result LIMIT 100';
  assert.equal(studioPaging(wrapped), wrapped);
  const fetch = 'SELECT * FROM (\nSELECT * FROM T FETCH FIRST 5 ROWS ONLY\n) AS rs_result LIMIT 100';
  assert.equal(studioPaging(fetch), fetch);
  const rownum = 'SELECT * FROM (\nSELECT * FROM T WHERE ROWNUM <= 5\n) AS rs_result LIMIT 100';
  assert.equal(studioPaging(rownum), rownum);
  assert.equal(
    studioPaging("SELECT * FROM (\nSELECT 'limit' AS W, (SELECT 1 LIMIT 1) AS X -- note\n) AS rs_result LIMIT 10"),
    "SELECT 'limit' AS W, (SELECT 1 LIMIT 1) AS X -- note\nLIMIT 10",
  );
  assert.equal(studioPaging('SELECT * FROM (\nSELECT 1 FROM DUAL;\n) AS rs_result LIMIT 3'), 'SELECT 1 FROM DUAL\nLIMIT 3');
  assert.equal(studioPaging('SELECT 1'), 'SELECT 1');
  assert.equal(studioPaging(undefined), undefined);
});

// ----------------------------------------------------------- schema

const col = (schema, table, name, position, extra) => ({
  table_schema: schema,
  table_name: table,
  table_type: 'BASE TABLE',
  column_name: name,
  ordinal_position: position,
  data_type: 'INTEGER',
  udt_name: 'INT4',
  is_nullable: 'YES',
  column_default: null,
  is_identity: 'NO',
  character_maximum_length: null,
  numeric_precision: null,
  numeric_scale: null,
  full_type: 'INTEGER',
  ...extra,
});

const schemaDriver = (seen) =>
  makeDriver((sql, values) => {
    if (/^SET /.test(sql)) return undefined;
    seen.push([sql, values]);
    if (/table_constraints/.test(sql)) {
      return {
        rows: [
          { table_schema: 'DEMO', table_name: 'ORDERS', column_name: 'ID', ordinal_position: 1, constraint_type: 'PRIMARY KEY', constraint_name: 'ORDERS_PKEY' },
          { table_schema: 'DEMO', table_name: 'ITEMS', column_name: 'ORDER_ID', ordinal_position: 1, constraint_type: 'PRIMARY KEY', constraint_name: 'ITEMS_PKEY' },
          { table_schema: 'DEMO', table_name: 'ITEMS', column_name: 'LINE', ordinal_position: 2, constraint_type: 'PRIMARY KEY', constraint_name: 'ITEMS_PKEY' },
          {
            table_schema: 'DEMO', table_name: 'ITEMS', column_name: 'ORDER_ID', ordinal_position: 1, constraint_type: 'FOREIGN KEY',
            constraint_name: 'ITEMS_ORDER_FK', ref_schema: 'DEMO', ref_table: 'ORDERS', ref_column: 'ID',
          },
        ],
      };
    }
    return {
      rows: [
        col('DEMO', 'ORDERS', 'ID', 1, { is_nullable: 'NO', column_default: "NEXTVAL('DEMO.ORDERS_ID_SEQ'::REGCLASS)" }),
        col('DEMO', 'ORDERS', 'AMOUNT', 2, { data_type: 'NUMERIC', numeric_precision: 10, numeric_scale: 2, full_type: 'NUMERIC(10,2)' }),
        col('DEMO', 'ORDERS', 'NOTE', 3, { data_type: 'CHARACTER VARYING', character_maximum_length: 20, full_type: 'CHARACTER VARYING(20 byte)' }),
        col('DEMO', 'ORDERS', 'BODY', 4, { data_type: 'TEXT', full_type: 'CLOB' }),
        col('DEMO', 'ITEMS', 'ORDER_ID', 1, { data_type: 'BIGINT', is_nullable: 'NO', full_type: 'BIGINT' }),
        col('DEMO', 'ITEMS', 'LINE', 2, { is_nullable: 'NO' }),
        col('DEMO', 'LATE', 'ID', 1, { table_type: 'VIEW' }),
      ],
    };
  });

test('the Data tree gets tables, views, KingbaseES type names, primary keys and foreign keys', async () => {
  const seen = [];
  setDriver(schemaDriver(seen));
  const { tables } = await extractSchema(conn());
  assert.deepEqual(
    tables.map((t) => [t.schema, t.name, t.type, t.columns.map((c) => c.typeName)]),
    [
      ['DEMO', 'ORDERS', 'TABLE', ['INTEGER', 'NUMERIC(10,2)', 'CHARACTER VARYING(20 byte)', 'CLOB']],
      ['DEMO', 'ITEMS', 'TABLE', ['BIGINT', 'INTEGER']],
      ['DEMO', 'LATE', 'VIEW', ['INTEGER']],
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
  assert.equal(note.columnDisplaySize, 20);
  const [orderId, line] = tables[1].columns;
  assert.equal(line.primaryKeySequenceId, 2);
  assert.deepEqual(orderId.foreignKeys, [{ name: 'ITEMS_ORDER_FK', schema: 'DEMO', tableName: 'ORDERS', columnName: 'ID', keySeq: 1 }]);
  assert.deepEqual(line.foreignKeys, []);
  // The whole database, without a schema parameter.
  assert.deepEqual(seen.map(([, values]) => values), [[], []]);
});

test('the Data tree reads the sys_* catalog, with quoted aliases, and leaves out system and extension objects', async () => {
  const seen = [];
  setDriver(schemaDriver(seen));
  await extractSchema(conn());
  const [[columnsSql], [keysSql]] = seen;
  assert.match(columnsSql, /information_schema\.columns/);
  assert.match(columnsSql, /current_database\(\)/);
  assert.match(columnsSql, /format_type\(a\.atttypid, a\.atttypmod\) AS "full_type"/);
  assert.match(columnsSql, /JOIN sys_namespace AS ns/);
  assert.match(columnsSql, /JOIN sys_attribute AS a/);
  assert.doesNotMatch(columnsSql, /pg_/);
  assert.doesNotMatch(keysSql, /pg_/);
  // Every column has a lower-case alias (a server that folds to upper case
  // would otherwise answer TABLE_SCHEMA).
  assert.match(columnsSql, /c\.table_schema AS "table_schema"/);
  assert.match(keysSql, /ref\.column_name AS "ref_column"/);
  SYSTEM_SCHEMAS.forEach((name) => assert.ok(columnsSql.includes(`'${name}'`), name));
  assert.match(columnsSql, /UPPER\(c\.table_schema\) NOT IN/);
  assert.deepEqual(columnsSql.match(/NOT LIKE '[^']*'/g), ["NOT LIKE 'SYS\\_TEMP\\_%'", "NOT LIKE 'SYS\\_TOAST\\_TEMP\\_%'"]);
  assert.match(columnsSql, /'sys_class'::regclass AND d\.deptype = 'e'/);
  assert.match(keysSql, /'sys_class'::regclass AND d\.deptype = 'e'/);
});

test('"Show only this schema" passes the schema as a parameter', async () => {
  const seen = [];
  setDriver(schemaDriver(seen));
  await extractSchema(conn({ onlySchema: true }));
  assert.deepEqual(seen.map(([, values]) => values), [['DEMO'], ['DEMO']]);
  assert.match(seen[0][0], /AND c\.table_schema = \$1/);
  assert.match(seen[1][0], /AND tc\.table_schema = \$1/);
  // Without a schema the option does nothing.
  const again = [];
  setDriver(schemaDriver(again));
  await extractSchema(conn({ onlySchema: true, schema: '' }));
  assert.deepEqual(again.map(([, values]) => values), [[], []]);
});

test('a Data tree error reads like a query error', async () => {
  setDriver(
    makeDriver((sql) => {
      if (/^SET /.test(sql)) return undefined;
      throw Object.assign(new Error('权限不够'), { code: '42501' });
    }),
  );
  await assert.rejects(extractSchema(conn()), /^Error: Permission denied \(SQLSTATE 42501\)\.\nServer message: 权限不够$/);
});

test('the schema picker lists user schemas without the search path', async () => {
  const driver = makeDriver((sql) => {
    if (/^SET /.test(sql)) return undefined;
    assert.match(sql, /information_schema\.schemata/);
    assert.match(sql, /'sys_namespace'::regclass AND d\.deptype = 'e'/);
    assert.match(sql, /UPPER\(schema_name\) NOT IN/);
    return { rows: [{ schema_name: 'DEMO' }, { schema_name: 'PUBLIC' }] };
  });
  setDriver(driver);
  assert.deepEqual(await listSchemas(conn()), ['DEMO', 'PUBLIC']);
  assert.deepEqual(driver.created[0].statements.filter((sql) => /^SET /.test(sql)), ["SET lc_messages TO 'C'"]);
  assert.equal(userStatements(driver.created[0]).length, 1);
  assert.equal(driver.created[0].ended, true);
  await assert.rejects(listSchemas(conn({ host: '' })), /Host is required/);
});

// ------------------------------------------------------------ hints

test('sameTarget, nameHint and agentHint', () => {
  assert.equal(sameTarget(conn(), conn({ host: 'KES.example.com', schema: 'OTHER' })), true);
  assert.equal(sameTarget(conn(), conn({ database: 'shop' })), true);
  assert.equal(sameTarget(conn(), conn({ database: 'OTHER' })), false);
  assert.equal(sameTarget(conn(), conn({ port: 1 })), false);
  assert.equal(sameTarget(conn({ port: '' }), conn({ port: 54321 })), true);
  assert.equal(nameHint(conn()), 'SHOP');
  assert.equal(nameHint(conn({ database: 'TEST' })), 'kes.example.com');
  const hint = agentHint();
  assert.match(hint, /KingbaseES/);
  assert.match(hint, /UPPER case/);
  assert.match(hint, /sys_class/);
  assert.match(hint, /sys_sleep/);
  assert.match(hint, /empty string is stored as NULL/);
});

test('type labels, cells and column names', () => {
  assert.equal(typeLabel({ full_type: 'CHARACTER VARYING(8 byte)', data_type: 'CHARACTER VARYING' }), 'CHARACTER VARYING(8 byte)');
  assert.equal(typeLabel({ data_type: 'ARRAY', udt_name: '_INT4' }), 'INT4[]');
  assert.equal(typeLabel({ data_type: 'USER-DEFINED', udt_name: 'GEOMETRY' }), 'GEOMETRY');
  assert.equal(typeLabel({ data_type: 'CHARACTER', character_maximum_length: 3 }), 'CHARACTER(3)');
  assert.equal(typeLabel({ data_type: 'NUMERIC', numeric_precision: 10, numeric_scale: 2 }), 'NUMERIC(10,2)');
  assert.equal(typeLabel({ data_type: 'NUMERIC' }), 'NUMERIC');
  assert.equal(toCell(new Date('2026-01-02T03:04:05Z')), '2026-01-02T03:04:05.000Z');
  assert.equal(toCell(Buffer.from('ab')), '\\x6162');
  assert.equal(toCell('\\x6162'), '\\x6162');
  assert.equal(toCell(null), null);
  assert.deepEqual(uniqueNames([{ name: 'A' }, { name: 'A' }, {}]), ['A', 'A_2', 'column3']);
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
