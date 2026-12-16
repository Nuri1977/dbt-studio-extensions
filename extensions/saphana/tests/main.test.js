// The main half against a stand-in for SAP's hdb driver: what Studio is
// given, the dbt profile, the JDBC URL, results, Stop and errors.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const extension = require('../main.js');
const {
  descriptor,
  dbtSupport,
  rosettaSupport,
  toConfig,
  validate,
  query,
  extractSchema,
  listSchemas,
  sameTarget,
  nameHint,
  agentHint,
  uniqueNames,
  typeLabel,
  toCell,
  withEmptyDefault,
  studioPaging,
  splitStatements,
  closeAllClients,
  clients,
  messageOf,
  setDriver,
} = extension.internals;

// ------------------------------------------------- a stand-in driver

// Rows as hdb gives them with rowsAsArray and rowsWithMetadata: arrays, with
// the column metadata on the list.
const rowsOf = (columns, rows) => {
  const list = rows.slice();
  Object.defineProperty(list, 'metadata', {
    value: columns.map((column) =>
      typeof column === 'string' ? { columnDisplayName: column, dataType: 11 } : { columnDisplayName: column[0], dataType: column[1] },
    ),
  });
  return list;
};

// `answer(sql, options, client)` gives the callback's results after the
// error (rows, a row count, or nothing) or throws. A statement 'WAIT' runs
// until ALTER SYSTEM CANCEL SESSION names its connection; with
// `refuseCancel` the cancel fails as for a user without SESSION ADMIN.
const makeDriver = (answer, { refuseCancel = false } = {}) => {
  const created = [];
  const running = new Map();
  let nextConnection = 200100;
  const createClient = (settings) => {
    const id = (nextConnection += 1);
    const client = {
      settings,
      id,
      closed: false,
      statements: [],
      listeners: {},
      on(event, fn) {
        (client.listeners[event] = client.listeners[event] || []).push(fn);
        return client;
      },
      emit(event, ...args) {
        (client.listeners[event] || []).forEach((fn) => fn(...args));
      },
      connect(callback) {
        setImmediate(() => {
          if (settings.host === 'unreachable') {
            callback(
              Object.assign(new Error('Could not connect to any host: [ unreachable:443 - connect ECONNREFUSED 10.0.0.9:443 ]'), {
                code: 'EHDBOPENCONN',
              }),
            );
          } else callback(null);
        });
      },
      exec(sql, options, callback) {
        client.statements.push({ sql, options });
        if (sql === 'WAIT') {
          running.set(String(id), () =>
            callback(Object.assign(new Error('current operation cancelled by request and transaction rolled back'), { code: 139 })),
          );
          return;
        }
        setImmediate(() => {
          if (/^SET SCHEMA /.test(sql)) return callback(null);
          if (sql === 'SELECT CURRENT_CONNECTION FROM DUMMY') return callback(null, rowsOf([['CURRENT_CONNECTION', 3]], [[id]]));
          const cancel = /^ALTER SYSTEM CANCEL SESSION '(\d+)'$/.exec(sql);
          if (cancel) {
            if (refuseCancel) return callback(Object.assign(new Error('insufficient privilege: Not authorized'), { code: 258 }));
            const stop = running.get(cancel[1]);
            running.delete(cancel[1]);
            if (stop) stop();
            return callback(null);
          }
          try {
            callback(null, ...answer(sql, options, client));
          } catch (error) {
            callback(error);
          }
        });
      },
      close() {
        client.closed = true;
        const stop = running.get(String(id));
        if (stop) {
          running.delete(String(id));
          stop();
        }
      },
    };
    created.push(client);
    return client;
  };
  return { createClient, created };
};

const conn = (extra) => ({
  type: 'saphana',
  name: 'warehouse',
  host: 'abc123.hana.prod-eu10.hanacloud.ondemand.com',
  port: 443,
  username: 'analyst',
  password: 'secret',
  database: '',
  schema: 'SALES',
  ssl: true,
  trustServerCertificate: false,
  ...extra,
});

const refs = {
  env: (name) => `{{ env_var("db-${name}-warehouse") }}`,
  envInt: (name) => `{{ env_var("db-${name}-warehouse") | int }}`,
};

// The statements a client ran, without the two it runs when it opens.
const userStatements = (client) =>
  client.statements.map((s) => s.sql).filter((sql) => !/^SET SCHEMA |^SELECT CURRENT_CONNECTION/.test(sql));

test.afterEach(async () => {
  await closeAllClients();
});

// --------------------------------------------------------- activation

test('registers one connection with dbt and Rosetta support, and the schema picker', async () => {
  const registered = [];
  const handlers = {};
  extension.activate({
    connections: { register: (connection) => registered.push(connection) },
    ipc: { handle: (channel, fn) => { handlers[channel] = fn; } },
    log: { info() {} },
  });
  assert.equal(registered.length, 1);
  const [connection] = registered;
  assert.equal(connection.descriptor.type, 'saphana');
  assert.equal(connection.descriptor.displayName, 'SAP HANA');
  assert.deepEqual(connection.descriptor.aliases, ['hana', 'hanacloud', 'sap-hana']);
  assert.equal(connection.descriptor.capabilities.dbt, true);
  assert.deepEqual(connection.descriptor.sql.rules, { quote: 'double', folding: 'upper', limit: 'limit' });
  assert.equal(connection.integrations['rosetta.dbt'].adapterType, 'saphanacloud');
  assert.equal(connection.integrations['rosetta.dbt'].adapterPackage, 'dbt-saphanacloud');
  assert.equal(typeof connection.integrations['rosetta.rosetta-cli'].toJdbcUrl, 'function');
  ['validate', 'test', 'query', 'extractSchema', 'sameTarget', 'nameHint', 'agentHint', 'dispose'].forEach(
    (name) => assert.equal(typeof connection[name], 'function', name),
  );

  setDriver(makeDriver(() => [rowsOf(['SCHEMA_NAME'], [['ANALYTICS'], ['SALES']])]));
  assert.deepEqual(await handlers['saphana:list-schemas']({}, conn()), { ok: true, items: ['ANALYTICS', 'SALES'] });
  assert.deepEqual(await handlers['saphana:list-schemas']({}, conn({ host: '' })), { ok: false, error: 'Host is required' });
  assert.deepEqual(await handlers['saphana:list-schemas']({}, undefined), { ok: false, error: 'Host is required' });
});

test('the bundled driver loads and has what the extension uses', () => {
  const hdb = require(path.join(__dirname, '..', 'vendor', 'hdb.js'));
  assert.equal(typeof hdb.createClient, 'function');
  const { schema, ...settings } = toConfig(conn({ host: '127.0.0.1', port: 1, ssl: false }));
  const client = hdb.createClient(settings);
  ['connect', 'exec', 'close', 'on'].forEach((name) => assert.equal(typeof client[name], 'function', name));
  assert.equal(client.readyState, 'new');
  client.close();
});

// ----------------------------------------------------------- validate

test('validate asks for the host, a port in range and the user', async () => {
  await validate(conn());
  await validate(conn({ port: '' }));
  await validate(conn({ schema: '' }));
  await assert.rejects(validate(conn({ host: ' ' })), /Host is required/);
  await assert.rejects(validate(conn({ port: 'abc' })), /Port must be a number/);
  await assert.rejects(validate(conn({ port: 70000 })), /Port must be a number/);
  await assert.rejects(validate(conn({ username: '' })), /User is required/);
  await assert.rejects(validate(conn({ schema: 'A"B' })), /double quotes/);
});

// ------------------------------------------------------ driver config

test('driver settings: TLS, the tenant and the schema', () => {
  assert.deepEqual(toConfig(conn()), {
    host: 'abc123.hana.prod-eu10.hanacloud.ondemand.com',
    port: 443,
    user: 'analyst',
    password: 'secret',
    schema: 'SALES',
    useTLS: true,
    rejectUnauthorized: true,
  });
  assert.equal(toConfig(conn({ ssl: true, trustServerCertificate: true })).rejectUnauthorized, false);
  const express = toConfig(conn({ host: ' localhost ', port: '39017', database: ' HXE ', ssl: false, schema: '', username: 'system' }));
  assert.deepEqual(express, { host: 'localhost', port: 39017, user: 'system', password: 'secret', schema: 'SYSTEM', databaseName: 'HXE' });
  assert.equal(toConfig(conn({ port: '' })).port, 443);
});

// ---------------------------------------------------------------- dbt

test('dbt profile keeps secrets out of the file', () => {
  assert.deepEqual(dbtSupport.toProfileOutput(conn(), refs), {
    type: 'saphanacloud',
    host: 'abc123.hana.prod-eu10.hanacloud.ondemand.com',
    port: 443,
    user: '{{ env_var("db-user-warehouse") }}',
    // An empty default: Studio sets no variable for an empty password.
    password: '{{ env_var("db-password-warehouse", "") }}',
    database: 'H00',
    schema: 'SALES',
    threads: 4,
  });
  const express = dbtSupport.toProfileOutput(conn({ host: 'localhost', port: 39017, database: 'HXE', schema: '', username: 'dbt_user' }), refs);
  assert.equal(express.database, 'HXE');
  assert.equal(express.schema, 'DBT_USER');
  assert.equal(express.port, 39017);
  assert.doesNotMatch(JSON.stringify(dbtSupport.toProfileOutput(conn(), refs)), /secret|analyst/);
});

test('a dbt profile reads back into a connection', () => {
  assert.deepEqual(
    dbtSupport.fromProfileOutput({
      type: 'saphanacloud',
      host: 'abc.hanacloud.ondemand.com',
      port: 443,
      database: 'H00',
      schema: 'ANALYTICS',
      user: 'DBT',
      password: '{{ env_var("HANA_PASSWORD") }}',
    }),
    {
      host: 'abc.hanacloud.ondemand.com',
      port: 443,
      database: '',
      schema: 'ANALYTICS',
      ssl: true,
      trustServerCertificate: false,
      username: 'DBT',
    },
  );
  const express = dbtSupport.fromProfileOutput({ host: 'localhost', port: '39017', database: 'HXE', schema: 'S', username: 'u' });
  assert.equal(express.database, 'HXE');
  assert.equal(express.port, 39017);
  assert.equal(express.ssl, false);
  assert.equal(express.username, 'u');
  const templated = dbtSupport.fromProfileOutput({ host: 'h', schema: '{{ env_var("S") }}', user: '{{ env_var("U") }}' });
  assert.equal(templated.username, undefined);
  assert.equal(templated.schema, '');
  assert.equal(templated.port, 443);
  assert.equal(templated.ssl, true);
});

test('the password reference gets an empty default, other text is left alone', () => {
  assert.equal(withEmptyDefault('{{ env_var("db-password-x") }}'), '{{ env_var("db-password-x", "") }}');
  assert.equal(withEmptyDefault("{{ env_var('db-password-x') }}"), '{{ env_var("db-password-x", "") }}');
  assert.equal(withEmptyDefault('plain'), 'plain');
  assert.equal(withEmptyDefault(undefined), undefined);
});

// ------------------------------------------------------------ Rosetta

test("JDBC URLs for SAP's ngdbc driver", () => {
  assert.equal(
    rosettaSupport.toJdbcUrl(conn()),
    'jdbc:sap://abc123.hana.prod-eu10.hanacloud.ondemand.com:443/?encrypt=true&validateCertificate=true&currentschema=SALES',
  );
  assert.equal(
    rosettaSupport.toJdbcUrl(conn({ host: 'localhost', port: 39017, database: 'HXE', ssl: false, schema: '', username: 'system' })),
    'jdbc:sap://localhost:39017/?databaseName=HXE&currentschema=SYSTEM',
  );
  assert.match(rosettaSupport.toJdbcUrl(conn({ trustServerCertificate: true })), /encrypt=true&validateCertificate=false/);
  assert.doesNotMatch(rosettaSupport.toJdbcUrl(conn()), /secret|analyst/);
});

// ------------------------------------------------------------- query

test('a result set comes back as rows, with exact numbers and repeated and unnamed columns kept', async () => {
  setDriver(
    makeDriver((sql, options) => {
      assert.equal(options.rowsAsArray, true);
      assert.equal(options.rowsWithMetadata, true);
      return [
        rowsOf(
          [['ID', 4], ['AMOUNT', 5], ['PLACED', 14], 'NOTE', 'NOTE', ['RAW', 13], ['', 3], ['BODY', 26], ['V', 96]],
          [['9007199254740993', '10.50', '2024-02-29', 'a', 'b', Buffer.from([0xca, 0xfe]), 7, Buffer.from('größe'), [1, 2]]],
        ),
      ];
    }),
  );
  assert.deepEqual(await query(conn(), 'SELECT ...', {}), {
    success: true,
    data: [
      {
        ID: '9007199254740993',
        AMOUNT: '10.50',
        PLACED: '2024-02-29',
        NOTE: 'a',
        NOTE_2: 'b',
        RAW: '0xCAFE',
        column7: 7,
        BODY: 'größe',
        V: '[1,2]',
      },
    ],
    fields: [
      { name: 'ID', type: 4 },
      { name: 'AMOUNT', type: 5 },
      { name: 'PLACED', type: 14 },
      { name: 'NOTE', type: 11 },
      { name: 'NOTE_2', type: 11 },
      { name: 'RAW', type: 13 },
      { name: 'column7', type: 3 },
      { name: 'BODY', type: 26 },
      { name: 'V', type: 96 },
    ],
    rowCount: 1,
  });
});

test('several statements run one after the other and show the last result', async () => {
  const driver = makeDriver((sql) => {
    if (sql.startsWith('INSERT')) return [3];
    if (sql.startsWith('CREATE')) return [];
    if (sql.startsWith('CALL')) return [{ OUT_COUNT: 2 }, rowsOf(['X'], [[1]]), rowsOf(['Y'], [[2], [3]])];
    return [rowsOf(['A'], [[Number(sql.replace(/\D/g, ''))]])];
  });
  setDriver(driver);
  const several = await query(conn(), 'SELECT 1 FROM DUMMY;\nSELECT 2 FROM DUMMY;', {});
  assert.deepEqual(several.data, [{ A: 2 }]);
  assert.deepEqual(userStatements(driver.created[0]), ['SELECT 1 FROM DUMMY', 'SELECT 2 FROM DUMMY']);
  assert.deepEqual(await query(conn(), 'INSERT INTO T VALUES (1)', {}), { success: true, data: [], fields: [], rowCount: 3 });
  assert.deepEqual(await query(conn(), 'CREATE TABLE T (A INT)', {}), { success: true, data: [], fields: [], rowCount: 0 });
  // A procedure's output parameters come first; the grid shows its last result set.
  assert.deepEqual((await query(conn(), 'CALL P(?)', {})).data, [{ Y: 2 }, { Y: 3 }]);
  // A SQLScript block is one statement.
  await query(conn(), 'DO BEGIN DECLARE X INT; X := 1; END; SELECT 4 FROM DUMMY', {});
  assert.deepEqual(userStatements(driver.created[0]).slice(-2), ['DO BEGIN DECLARE X INT; X := 1; END', 'SELECT 4 FROM DUMMY']);
});

test('a new connection sets the schema and reads its connection id', async () => {
  const driver = makeDriver(() => [rowsOf(['A'], [[1]])]);
  setDriver(driver);
  await query(conn({ schema: '', username: 'dbt_user' }), 'SELECT 1 FROM DUMMY', {});
  const [client] = driver.created;
  assert.deepEqual(client.statements.slice(0, 2).map((s) => s.sql), ['SET SCHEMA "DBT_USER"', 'SELECT CURRENT_CONNECTION FROM DUMMY']);
  assert.equal(client.connectionId, client.id);
  assert.equal(client.settings.schema, undefined);
  assert.equal(client.settings.user, 'dbt_user');
});

test('queries share one connection per setting; the test opens its own', async () => {
  const driver = makeDriver(() => [rowsOf([['OK', 3]], [[1]])]);
  setDriver(driver);
  await query(conn(), 'SELECT 1 FROM DUMMY', {});
  await query(conn({ name: 'renamed' }), 'SELECT 2 FROM DUMMY', {});
  assert.equal(driver.created.length, 1);
  assert.equal(clients.size, 1);
  await query(conn({ schema: 'OTHER' }), 'SELECT 3 FROM DUMMY', {});
  assert.equal(driver.created.length, 2);

  const tester = makeDriver(() => [rowsOf([['OK', 3]], [[1]])]);
  setDriver(tester);
  assert.equal(await extension.internals.test(conn()), true);
  assert.equal(tester.created[0].closed, true);
  assert.equal(userStatements(tester.created[0])[0], 'SELECT 1 AS OK FROM DUMMY');

  await closeAllClients();
  assert.equal(clients.size, 0);
  assert.equal(driver.created[0].closed, true);
});

test('a connection the server closes is not reused', async () => {
  const driver = makeDriver(() => [rowsOf(['A'], [[1]])]);
  setDriver(driver);
  await query(conn(), 'SELECT 1 FROM DUMMY', {});
  driver.created[0].emit('close', true);
  assert.equal(clients.size, 0);
  await query(conn(), 'SELECT 1 FROM DUMMY', {});
  assert.equal(driver.created.length, 2);
});

test('Stop cancels the running statement from a second connection', async () => {
  const driver = makeDriver(() => [rowsOf(['ANSWER'], [[42]])]);
  setDriver(driver);
  let cancel;
  const running = query(conn(), 'WAIT', { onCancelable: (fn) => { cancel = fn; } });
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(typeof cancel, 'function');
  await cancel();
  assert.deepEqual(await running, { success: false, error: 'Query cancelled' });
  const [first, other] = driver.created;
  assert.deepEqual(userStatements(other), [`ALTER SYSTEM CANCEL SESSION '${first.id}'`]);
  assert.equal(other.statements.some((s) => /^SET SCHEMA/.test(s.sql)), false);
  assert.equal(other.closed, true);
  // The first connection stays for the next statement.
  assert.equal((await query(conn(), 'SELECT 42 FROM DUMMY', {})).data[0].ANSWER, 42);
  assert.equal(driver.created.length, 2);
  assert.equal(first.closed, false);
});

test('when SAP HANA refuses the cancel, Stop closes the running connection', async () => {
  const driver = makeDriver(() => [rowsOf(['A'], [[1]])], { refuseCancel: true });
  setDriver(driver);
  let cancel;
  const running = query(conn(), 'WAIT', { onCancelable: (fn) => { cancel = fn; } });
  await new Promise((resolve) => setTimeout(resolve, 20));
  await cancel();
  assert.deepEqual(await running, { success: false, error: 'Query cancelled' });
  assert.equal(driver.created[0].closed, true);
  assert.equal(clients.size, 0);
  // The next statement opens a new connection.
  await query(conn(), 'SELECT 1 FROM DUMMY', {});
  assert.equal(driver.created.length, 3);
});

test("errors come back with SAP HANA's message, network errors in plain words", async () => {
  setDriver(
    makeDriver(() => {
      throw Object.assign(new Error('invalid table name:  Could not find table/view NOPE in schema SALES: line 1 col 15 (at pos 14)'), {
        code: 259,
        sqlState: 'HY000',
      });
    }),
  );
  assert.deepEqual(await query(conn(), 'SELECT * FROM NOPE', {}), {
    success: false,
    error: 'invalid table name:  Could not find table/view NOPE in schema SALES: line 1 col 15 (at pos 14)',
  });

  // A connection that could not open is not kept for the next query.
  const before = clients.size;
  const unreachable = await query(conn({ host: 'unreachable' }), 'SELECT 1 FROM DUMMY', {});
  assert.equal(unreachable.success, false);
  assert.match(unreachable.error, /^Nothing answers at unreachable:443\. Is SAP HANA running on this port\?/);
  assert.equal(clients.size, before);

  await assert.rejects(extension.internals.test(conn({ host: 'unreachable' })), /Nothing answers at/);
  await assert.rejects(extension.internals.test(conn({ host: '' })), /Host is required/);
});

test('messages for timeouts, TLS, sign-in and cancelled statements', () => {
  assert.equal(
    messageOf(new Error('Could not connect to any host: [ nohost.example:443 - getaddrinfo ENOTFOUND nohost.example ]')),
    'The host nohost.example was not found',
  );
  assert.match(messageOf(Object.assign(new Error('x'), { code: 'ETIMEDOUT' })), /IP address is allowed/);
  assert.match(messageOf(new Error('Could not connect to any host: [ h:443 - connect ETIMEDOUT 1.2.3.4:443 ]')), /^No answer from h:443\. On SAP HANA Cloud/);
  assert.match(messageOf(Object.assign(new Error('No initialization reply received within 5 sec'), { code: 'EHDBTIMEOUT' })), /Use TLS/);
  assert.equal(
    messageOf(Object.assign(new Error('Could not connect to any host: [ h:443 - No initialization reply received within 5 sec ]'), { code: 'EHDBOPENCONN' })),
    'No initialization reply received within 5 sec (h:443). Does the server expect TLS? SAP HANA Cloud needs Use TLS.',
  );
  assert.match(messageOf(Object.assign(new Error('self-signed certificate'), { code: 'DEPTH_ZERO_SELF_SIGNED_CERT' })), /Trust the server certificate/);
  assert.equal(messageOf(Object.assign(new Error('authentication failed'), { code: 10 })), 'authentication failed. Check the user name and password.');
  assert.match(messageOf(Object.assign(new Error('user is forced to change password'), { code: 414 })), /new password/);
  assert.equal(messageOf(null), 'Unknown error');
});

// ------------------------------------------------------ extractSchema

const columnRow = (schema, table, kind, name, position, type, extra) => [
  schema,
  table,
  kind,
  name,
  position,
  type,
  extra && extra.LENGTH !== undefined ? extra.LENGTH : null,
  extra && extra.SCALE !== undefined ? extra.SCALE : null,
  extra && extra.IS_NULLABLE ? extra.IS_NULLABLE : 'TRUE',
  extra && extra.GENERATION_TYPE ? extra.GENERATION_TYPE : null,
];
const COLUMN_NAMES = ['SCHEMA_NAME', 'TABLE_NAME', 'OBJECT_TYPE', 'COLUMN_NAME', 'POSITION', 'DATA_TYPE_NAME', 'LENGTH', 'SCALE', 'IS_NULLABLE', 'GENERATION_TYPE'];
const KEY_NAMES = ['SCHEMA_NAME', 'TABLE_NAME', 'COLUMN_NAME', 'POSITION', 'CONSTRAINT_NAME', 'CONSTRAINT_TYPE', 'REFERENCED_SCHEMA_NAME', 'REFERENCED_TABLE_NAME', 'REFERENCED_COLUMN_NAME'];

test('the Data tree gets tables, views, primary keys, foreign keys and identity columns', async () => {
  const seen = [];
  setDriver(
    makeDriver((sql) => {
      seen.push(sql);
      if (/SYS\.TABLE_COLUMNS/.test(sql)) {
        return [
          rowsOf(COLUMN_NAMES, [
            columnRow('SALES', 'ORDERS', 'TABLE', 'ID', 1, 'BIGINT', { LENGTH: 19, SCALE: 0, IS_NULLABLE: 'FALSE', GENERATION_TYPE: 'BY DEFAULT AS IDENTITY' }),
            columnRow('SALES', 'ORDERS', 'TABLE', 'AMOUNT', 2, 'DECIMAL', { LENGTH: 10, SCALE: 2 }),
            columnRow('SALES', 'ORDERS', 'TABLE', 'NOTE', 3, 'NVARCHAR', { LENGTH: 40 }),
            columnRow('SALES', 'ORDER_ITEMS', 'TABLE', 'ORDER_ID', 1, 'BIGINT', { LENGTH: 19, IS_NULLABLE: 'FALSE' }),
            columnRow('SALES', 'ORDER_ITEMS', 'TABLE', 'LINE', 2, 'INTEGER', { LENGTH: 10, IS_NULLABLE: 'FALSE' }),
            columnRow('SALES', 'BIG_ORDERS', 'VIEW', 'ID', 1, 'BIGINT', { LENGTH: 19 }),
          ]),
        ];
      }
      if (/SYS\.CONSTRAINTS/.test(sql)) {
        return [
          rowsOf(KEY_NAMES, [
            ['SALES', 'ORDERS', 'ID', 1, '_SYS_TREE_CS_#1_#0_#P0', 'PRIMARY KEY', null, null, null],
            ['SALES', 'ORDER_ITEMS', 'ORDER_ID', 1, 'PK_ITEMS', 'PRIMARY KEY', null, null, null],
            ['SALES', 'ORDER_ITEMS', 'LINE', 2, 'PK_ITEMS', 'PRIMARY KEY', null, null, null],
            ['SALES', 'ORDER_ITEMS', 'ORDER_ID', 1, 'FK_ORDER', 'FOREIGN KEY', 'SALES', 'ORDERS', 'ID'],
          ]),
        ];
      }
      throw new Error(`unexpected ${sql}`);
    }),
  );
  const { tables } = await extractSchema(conn());
  assert.deepEqual(
    tables.map((table) => [table.schema, table.name, table.type, table.columns.map((c) => c.typeName)]),
    [
      ['SALES', 'ORDERS', 'TABLE', ['BIGINT', 'DECIMAL(10,2)', 'NVARCHAR(40)']],
      ['SALES', 'ORDER_ITEMS', 'TABLE', ['BIGINT', 'INTEGER']],
      ['SALES', 'BIG_ORDERS', 'VIEW', ['BIGINT']],
    ],
  );
  const [id, amount, note] = tables[0].columns;
  assert.equal(id.primaryKey, true);
  assert.equal(id.primaryKeySequenceId, 1);
  assert.equal(id.autoincrement, true);
  assert.equal(id.nullable, false);
  assert.equal(amount.precision, 10);
  assert.equal(amount.scale, 2);
  assert.equal(note.columnDisplaySize, 40);
  assert.equal(note.primaryKey, false);
  assert.equal(note.nullable, true);
  assert.equal(note.autoincrement, false);
  const [orderId, line] = tables[1].columns;
  assert.equal(orderId.primaryKeySequenceId, 1);
  assert.equal(line.primaryKeySequenceId, 2);
  assert.deepEqual(orderId.foreignKeys, [{ name: 'FK_ORDER', schema: 'SALES', tableName: 'ORDERS', columnName: 'ID', keySeq: 1 }]);
  assert.deepEqual(line.foreignKeys, []);
  assert.equal(tables[2].columns[0].primaryKey, false);

  const [columnsSql, keysSql] = seen.filter((sql) => /SYS\./.test(sql));
  assert.match(columnsSql, /FROM SYS\.TABLE_COLUMNS C/);
  assert.match(columnsSql, /FROM SYS\.VIEW_COLUMNS/);
  assert.match(columnsSql, /IS_SYSTEM_TABLE = 'FALSE'/);
  assert.match(keysSql, /FROM SYS\.CONSTRAINTS/);
  assert.match(keysSql, /FROM SYS\.REFERENTIAL_CONSTRAINTS/);
});

test("system schemas are left out of the Data tree and the picker, the connection's own schema is kept", async () => {
  const driver = makeDriver(() => [rowsOf(['SCHEMA_NAME'], [['A'], ['SYSTEM']])]);
  setDriver(driver);
  assert.deepEqual(await listSchemas(conn({ schema: '', username: 'system' })), ['A', 'SYSTEM']);
  const [client] = driver.created;
  // The picker needs no schema yet.
  assert.equal(client.statements.some((s) => /^SET SCHEMA/.test(s.sql)), false);
  assert.equal(client.closed, true);
  const sql = userStatements(client)[0];
  assert.match(sql, /FROM SYS\.SCHEMAS/);
  assert.match(sql, /SCHEMA_NAME NOT IN \('SYS', 'SYSTEM', 'PUBLIC', 'UIS', 'HANA_XS_BASE', 'SAPDBCTRL'\)/);
  assert.match(sql, /SCHEMA_NAME NOT LIKE '\\_SYS%' ESCAPE '\\'/);
  assert.match(sql, /SCHEMA_OWNER <> 'SYS'/);
  assert.match(sql, /SCHEMA_NAME NOT LIKE '%#DI'/);
  assert.match(sql, /OR SCHEMA_NAME = 'SYSTEM'\n ORDER BY SCHEMA_NAME$/);
  // A quote in the schema name stays inside the string.
  const quoted = makeDriver(() => [rowsOf(['SCHEMA_NAME'], [])]);
  setDriver(quoted);
  await listSchemas(conn({ schema: "O'BRIEN" }));
  assert.match(userStatements(quoted.created[0])[0], /OR SCHEMA_NAME = 'O''BRIEN'/);
});

// ------------------------------------------------------------ helpers

test('helpers', () => {
  assert.deepEqual(uniqueNames([{ columnDisplayName: 'A' }, { columnDisplayName: 'A' }, { columnDisplayName: 'A' }, {}]), ['A', 'A_2', 'A_3', 'column4']);
  assert.equal(typeLabel({ DATA_TYPE_NAME: 'DECIMAL', LENGTH: 34, SCALE: null }), 'DECIMAL');
  assert.equal(typeLabel({ DATA_TYPE_NAME: 'DECIMAL', LENGTH: 18, SCALE: 4 }), 'DECIMAL(18,4)');
  assert.equal(typeLabel({ DATA_TYPE_NAME: 'VARBINARY', LENGTH: 16 }), 'VARBINARY(16)');
  assert.equal(typeLabel({ DATA_TYPE_NAME: 'TIMESTAMP', LENGTH: 27, SCALE: 7 }), 'TIMESTAMP');
  assert.equal(toCell(null), null);
  assert.equal(toCell(Buffer.from('hi'), 25), 'hi');
  assert.equal(toCell(Buffer.from('hi'), 27), '0x6869');
  assert.equal(sameTarget(conn(), conn({ host: 'ABC123.hana.prod-eu10.hanacloud.ondemand.com', port: '443', name: 'x', schema: 'OTHER' })), true);
  assert.equal(sameTarget(conn({ database: 'HXE' }), conn({ database: 'hxe' })), true);
  assert.equal(sameTarget(conn(), conn({ database: 'HXE' })), false);
  assert.equal(sameTarget(conn(), conn({ port: 39041 })), false);
  assert.equal(nameHint(conn()), 'SALES');
  assert.equal(nameHint(conn({ schema: '', database: 'HXE' })), 'HXE');
  assert.equal(nameHint(conn({ schema: '' })), 'abc123.hana.prod-eu10.hanacloud.ondemand.com');
  assert.match(agentHint(), /SAP HANA/);
  assert.match(agentHint(), /double quotes/);
  assert.match(agentHint(), /DUMMY/);
  assert.equal(descriptor.sql.rules.folding, 'upper');
});

test("notebooks: Studio's row cap goes on the query itself, so ORDER BY holds", () => {
  const wrap = (q) => `SELECT * FROM (\n${q}\n) AS rs_result LIMIT 5`;
  assert.equal(studioPaging(wrap('SELECT A FROM T ORDER BY A DESC')), 'SELECT A FROM T ORDER BY A DESC\nLIMIT 5');
  assert.equal(studioPaging(wrap('SELECT A FROM T;  ')), 'SELECT A FROM T\nLIMIT 5');
  assert.equal(studioPaging(wrap('WITH X AS (SELECT 1 A FROM DUMMY) SELECT A FROM X -- note')), 'WITH X AS (SELECT 1 A FROM DUMMY) SELECT A FROM X -- note\nLIMIT 5');
  // A query that limits itself keeps the wrapper.
  assert.equal(studioPaging(wrap('SELECT A FROM T LIMIT 2')), wrap('SELECT A FROM T LIMIT 2'));
  assert.equal(studioPaging(wrap('SELECT TOP 2 A FROM T')), wrap('SELECT TOP 2 A FROM T'));
  // So does anything that is not a query.
  assert.equal(studioPaging(wrap('CALL P()')), wrap('CALL P()'));
  // LIMIT inside a subquery, a string, a quoted name or a comment is not the query's own.
  assert.equal(
    studioPaging(wrap(`SELECT "LIMIT", 'it''s LIMIT' AS S FROM (SELECT A FROM T LIMIT 3) Q /* LIMIT */`)),
    `SELECT "LIMIT", 'it''s LIMIT' AS S FROM (SELECT A FROM T LIMIT 3) Q /* LIMIT */\nLIMIT 5`,
  );
  assert.equal(studioPaging('SELECT A FROM T'), 'SELECT A FROM T');
  assert.equal(studioPaging(undefined), undefined);
});

test('a run is split into statements at semicolons outside strings, comments and SQLScript blocks', () => {
  assert.deepEqual(splitStatements('SELECT 1 FROM DUMMY; SELECT 2 FROM DUMMY;'), ['SELECT 1 FROM DUMMY', 'SELECT 2 FROM DUMMY']);
  assert.deepEqual(splitStatements("SELECT ';' AS \"a;b\" FROM DUMMY -- ;\n; /* ; */"), ["SELECT ';' AS \"a;b\" FROM DUMMY -- ;"]);
  const block =
    'DO BEGIN DECLARE N INT; IF 1 = 1 THEN N := 1; END IF; FOR I IN 1..2 DO N := N + 1; END FOR; ' +
    "SELECT CASE WHEN N > 1 THEN 'x;' END AS C FROM DUMMY; CASE WHEN N > 1 THEN N := 0; END CASE; END";
  assert.deepEqual(splitStatements(`${block};\nSELECT 3 FROM DUMMY`), [block, 'SELECT 3 FROM DUMMY']);
  assert.deepEqual(
    splitStatements('CREATE PROCEDURE P AS BEGIN SELECT 1 FROM DUMMY; END; CALL P()'),
    ['CREATE PROCEDURE P AS BEGIN SELECT 1 FROM DUMMY; END', 'CALL P()'],
  );
  assert.deepEqual(splitStatements('SELECT 1 FROM DUMMY'), ['SELECT 1 FROM DUMMY']);
});
