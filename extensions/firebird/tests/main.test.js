// The main half against a stand-in for node-firebird: what Studio is given,
// the dbt profile, the JDBC URL, results, Stop and errors.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const extension = require('../main.js');
const {
  descriptor,
  dbtSupport,
  rosettaSupport,
  CHARSETS,
  toConfig,
  validate,
  query,
  extractSchema,
  sameTarget,
  nameHint,
  databaseLabel,
  agentHint,
  uniqueNames,
  typeLabel,
  toCell,
  withEmptyDefault,
  javaCharset,
  studioPaging,
  splitStatements,
  topLevelWords,
  closeAllClients,
  pools,
  messageOf,
  setDriver,
} = extension.internals;

// ------------------------------------------------- a stand-in driver

const field = (alias, typeName = 'VARYING', extra = {}) => ({ alias, field: alias, typeName, type: 448, ...extra });

// `answer(sql, db)` gives { rows, fields, isSelect, affectedRows } or throws.
// A statement 'WAIT' runs until db.cancel(); with `refuseCancel` the cancel
// fails, and only closing the socket ends it.
const makeDriver = (answer, { refuseCancel = false, failAttach = null } = {}) => {
  const attached = [];
  const driver = {
    ISOLATION_READ_COMMITTED: [1, 2, 3],
    attach(config, callback) {
      setImmediate(() => {
        if (failAttach) return callback(failAttach(config));
        const listeners = {};
        let running = null;
        const db = {
          config,
          statements: [],
          transactions: [],
          detached: false,
          connection: {
            _isClosed: false,
            disconnect() {
              db.connection._isClosed = true;
              if (running) {
                const stop = running;
                running = null;
                stop(Object.assign(new Error('Connection is closed.'), { code: 'ECONNRESET' }));
              }
            },
          },
          on(event, fn) {
            (listeners[event] = listeners[event] || []).push(fn);
            return db;
          },
          once(event, fn) {
            return db.on(event, fn);
          },
          removeListener(event, fn) {
            listeners[event] = (listeners[event] || []).filter((item) => item !== fn);
            return db;
          },
          emit(event, ...args) {
            (listeners[event] || []).slice().forEach((fn) => fn(...args));
          },
          transaction(isolation, cb) {
            const tx = {
              isolation,
              state: 'open',
              execute(sql, params, done, options) {
                db.statements.push({ sql, options });
                if (sql === 'WAIT') {
                  running = (error) => done(error);
                  return;
                }
                setImmediate(() => {
                  let result;
                  try {
                    result = answer(sql, db, tx);
                  } catch (error) {
                    return done(error);
                  }
                  const fields = result.fields || [];
                  return done(
                    null,
                    { rows: result.rows, fields, affectedRows: result.affectedRows || 0, warnings: [] },
                    fields,
                    result.isSelect !== undefined ? result.isSelect : Boolean(result.rows),
                  );
                });
              },
              commit(done) {
                tx.state = 'committed';
                setImmediate(() => done());
              },
              rollback(done) {
                tx.state = 'rolled back';
                setImmediate(() => done());
              },
            };
            db.transactions.push(tx);
            setImmediate(() => cb(null, tx));
            return db;
          },
          cancel(done) {
            setImmediate(() => {
              if (refuseCancel) return done(new Error('Feature is not supported'));
              if (running) {
                const stop = running;
                running = null;
                stop(Object.assign(new Error('Operation was cancelled'), { gdscode: 335544794 }));
              }
              return done();
            });
            return db;
          },
          detach(done) {
            db.detached = true;
            db.connection._isClosed = true;
            db.emit('detach', false);
            if (done) setImmediate(done);
            return db;
          },
        };
        attached.push(db);
        return callback(null, db);
      });
    },
  };
  return { driver, attached };
};

const conn = (extra) => ({
  type: 'firebird',
  name: 'warehouse',
  host: 'db.example.com',
  port: 3050,
  database: '/var/lib/firebird/data/sales.fdb',
  username: 'SYSDBA',
  password: 'secret',
  role: '',
  charset: 'UTF8',
  ...extra,
});

const refs = {
  env: (name) => `{{ env_var("db-${name}-warehouse") }}`,
  envInt: (name) => `{{ env_var("db-${name}-warehouse") | int }}`,
};

const one = { rows: [[1]], fields: [field('OK', 'LONG', { type: 496 })] };

test.afterEach(async () => {
  await closeAllClients();
});

test('registers one connection with dbt and Rosetta support', () => {
  const registered = [];
  const logged = [];
  extension.activate({
    connections: { register: (definition) => registered.push(definition) },
    ipc: { handle: () => assert.fail('no pickers') },
    log: { info: (text) => logged.push(text) },
  });
  assert.equal(registered.length, 1);
  const [definition] = registered;
  assert.equal(definition.descriptor, descriptor);
  assert.deepEqual(descriptor.sql.rules, { quote: 'double', folding: 'upper', limit: 'fetch' });
  assert.equal(descriptor.capabilities.dbt, true);
  ['validate', 'test', 'query', 'extractSchema', 'sameTarget', 'nameHint', 'agentHint', 'dispose'].forEach((name) =>
    assert.equal(typeof definition[name], 'function', name),
  );
  assert.equal(definition.integrations['rosetta.dbt'], dbtSupport);
  assert.equal(definition.integrations['rosetta.rosetta-cli'], rosettaSupport);
  assert.equal(logged.length, 1);
});

test('the bundled driver loads and has what the extension uses', () => {
  const real = require('../vendor/node-firebird.js');
  assert.equal(typeof real.attach, 'function');
  assert.ok(Array.isArray(real.ISOLATION_READ_COMMITTED));
  const banner = fs.readFileSync(path.join(__dirname, '..', 'vendor', 'node-firebird.js'), 'utf8').split('\n')[0];
  assert.match(banner, /node-firebird 2\.28\.0 .*Mozilla Public License 2\.0/);
});

test('validate asks for the host, a port in range, the database, the user and a known character set', async () => {
  await validate(conn());
  await assert.rejects(validate(conn({ host: ' ' })), /Host is required/);
  await assert.rejects(validate(conn({ port: 70000 })), /Port must be/);
  await assert.rejects(validate(conn({ port: 'abc' })), /Port must be/);
  await validate(conn({ port: '' }));
  await assert.rejects(validate(conn({ database: '' })), /Database is required/);
  await assert.rejects(validate(conn({ username: '' })), /User is required/);
  await assert.rejects(validate(conn({ charset: 'EBCDIC' })), /Character set EBCDIC/);
  await validate(conn({ charset: 'win1252' }));
});

test('driver settings: exact numbers, dates as text, text BLOBs, role and character set', () => {
  assert.deepEqual(toConfig(conn()), {
    host: 'db.example.com',
    port: 3050,
    database: '/var/lib/firebird/data/sales.fdb',
    user: 'SYSDBA',
    password: 'secret',
    encoding: 'UTF8',
    numericMode: 'string',
    dateStrings: true,
    blobAsText: true,
    lowercase_keys: false,
    authPlugins: ['Srp512', 'Srp384', 'Srp256', 'Srp', 'Legacy_Auth'],
  });
  const other = toConfig(conn({ port: '', role: ' ANALYST ', charset: 'win1252', host: ' h ', database: ' sales ' }));
  assert.equal(other.port, 3050);
  assert.equal(other.role, 'ANALYST');
  assert.equal(other.encoding, 'WIN1252');
  assert.equal(other.host, 'h');
  assert.equal(other.database, 'sales');
  assert.equal(toConfig(conn({ charset: '' })).encoding, 'UTF8');
});

test('dbt profile keeps secrets out of the file', () => {
  assert.deepEqual(dbtSupport.toProfileOutput(conn(), refs), {
    type: 'firebird',
    host: 'db.example.com',
    port: 3050,
    path: '/var/lib/firebird/data/sales.fdb',
    user: '{{ env_var("db-user-warehouse") }}',
    password: '{{ env_var("db-password-warehouse", "") }}',
    charset: 'UTF8',
    threads: 1,
  });
  const withRole = dbtSupport.toProfileOutput(conn({ role: 'REPORTING', charset: 'win1252' }), refs);
  assert.equal(withRole.role, 'REPORTING');
  assert.equal(withRole.charset, 'WIN1252');
  assert.equal(dbtSupport.adapterType, 'firebird');
  assert.equal(dbtSupport.adapterPackage, 'dbt-firebird');
  const text = JSON.stringify(dbtSupport.toProfileOutput(conn(), refs));
  assert.ok(!text.includes('secret'));
});

test('a dbt profile reads back into a connection', () => {
  assert.deepEqual(
    dbtSupport.fromProfileOutput({
      type: 'firebird',
      host: 'fb.local',
      port: 3051,
      path: 'C:/data/erp.fdb',
      user: 'REPORTS',
      password: '{{ env_var("FB_PASSWORD") }}',
      charset: 'win1252',
      role: 'READER',
    }),
    { host: 'fb.local', port: 3051, database: 'C:/data/erp.fdb', charset: 'WIN1252', role: 'READER', username: 'REPORTS' },
  );
  // db_file is the adapter's other name for path; templated values are asked for.
  assert.deepEqual(dbtSupport.fromProfileOutput({ host: '{{ env_var("H") }}', db_file: 'employee', user: '{{ env_var("U") }}' }), {
    host: '',
    port: 3050,
    database: 'employee',
    charset: 'UTF8',
    role: '',
  });
});

test('the password reference gets an empty default, other text is left alone', () => {
  assert.equal(withEmptyDefault('{{ env_var("db-password-x") }}'), '{{ env_var("db-password-x", "") }}');
  assert.equal(withEmptyDefault("{{ env_var('db-password-x') }}"), '{{ env_var("db-password-x", "") }}');
  assert.equal(withEmptyDefault('plain'), 'plain');
  assert.equal(withEmptyDefault(undefined), undefined);
});

test("JDBC URLs for Jaybird, with the character set and the role", () => {
  assert.equal(rosettaSupport.toJdbcUrl(conn()), 'jdbc:firebird://db.example.com:3050//var/lib/firebird/data/sales.fdb?charSet=UTF-8');
  assert.equal(
    rosettaSupport.toJdbcUrl(conn({ database: 'C:/data/erp.fdb', charset: 'WIN1252', role: 'READER', port: 3051 })),
    'jdbc:firebird://db.example.com:3051/C:/data/erp.fdb?charSet=windows-1252&roleName=READER',
  );
  assert.equal(rosettaSupport.toJdbcUrl(conn({ database: 'employee', charset: 'NONE' })), 'jdbc:firebird://db.example.com:3050/employee');
  assert.equal(rosettaSupport.toJdbcUrl(conn({ database: 'employee', charset: 'DOS866' })), 'jdbc:firebird://db.example.com:3050/employee?encoding=DOS866');
  assert.equal(javaCharset('ISO8859_1'), 'ISO-8859-1');
  assert.equal(javaCharset('KOI8R'), 'KOI8-R');
  assert.equal(javaCharset('NONE'), null);
  assert.equal(javaCharset('GBK'), undefined);
});

test('a result set comes back as rows, with exact numbers, text, hex and repeated columns kept', async () => {
  const { driver } = makeDriver(() => ({
    rows: [['9007199254740993', '12.50', '2026-01-02', 'ab  ', Buffer.from([0xca, 0xfe]), null, 1, 2, true]],
    fields: [
      field('ID', 'INT64', { type: 580 }),
      field('AMOUNT', 'INT64', { type: 580, scale: -2 }),
      field('ORDERED', 'DATE', { type: 570 }),
      field('CODE', 'TEXT', { type: 452 }),
      field('RAW', 'TEXT', { type: 452, subType: 1 }),
      field('NOTE', 'BLOB', { type: 520 }),
      field('A', 'LONG', { type: 496 }),
      field('A', 'LONG', { type: 496 }),
      field('', 'BOOLEAN', { type: 32764, field: '' }),
    ],
  }));
  setDriver(driver);
  const result = await query(conn(), 'SELECT ...', {});
  assert.equal(result.success, true, result.error);
  assert.deepEqual(result.data, [
    { ID: '9007199254740993', AMOUNT: '12.50', ORDERED: '2026-01-02', CODE: 'ab  ', RAW: '0xCAFE', NOTE: null, A: 1, A_2: 2, column9: true },
  ]);
  assert.deepEqual(result.fields.map((f) => f.name), ['ID', 'AMOUNT', 'ORDERED', 'CODE', 'RAW', 'NOTE', 'A', 'A_2', 'column9']);
  assert.equal(result.fields[0].type, 'INT64');
  assert.equal(result.rowCount, 1);
});

test('binary BLOBs are read inside the statement transaction, then it commits', async () => {
  const reads = [];
  const blob = (bytes) => (transaction, callback) => {
    reads.push(transaction.state);
    const { EventEmitter } = require('node:events');
    const emitter = new EventEmitter();
    callback(null, 'BB', emitter);
    setImmediate(() => {
      emitter.emit('data', Buffer.from(bytes.slice(0, 1)));
      emitter.emit('data', Buffer.from(bytes.slice(1)));
      emitter.emit('end');
    });
  };
  const { driver, attached } = makeDriver(() => ({
    rows: [[blob([0x00, 0xff])], [null]],
    fields: [field('BB', 'BLOB', { type: 520, subType: 0 })],
  }));
  setDriver(driver);
  const result = await query(conn(), 'SELECT BB FROM T', {});
  assert.deepEqual(result.data, [{ BB: '0x00FF' }, { BB: null }]);
  assert.deepEqual(reads, ['open']);
  assert.equal(attached[0].transactions[0].state, 'committed');
  assert.deepEqual(attached[0].transactions[0].isolation, [1, 2, 3]);
});

test('DML answers the rows it changed; a failed statement rolls back', async () => {
  const { driver, attached } = makeDriver((sql) => {
    if (sql.startsWith('UPDATE')) return { rows: undefined, fields: [], isSelect: false, affectedRows: 3 };
    throw Object.assign(new Error('Dynamic SQL Error, SQL error code = -204, Table unknown, NOPE'), { gdscode: 335544569 });
  });
  setDriver(driver);
  const update = await query(conn(), 'UPDATE T SET A = 1', {});
  assert.deepEqual(update, { success: true, data: [], fields: [], rowCount: 3 });
  const bad = await query(conn(), 'SELECT * FROM NOPE', {});
  assert.equal(bad.success, false);
  assert.match(bad.error, /Table unknown, NOPE/);
  assert.equal(attached[0].transactions[1].state, 'rolled back');
});

test('several statements run one after the other and show the last result', async () => {
  const { driver, attached } = makeDriver((sql) =>
    sql.startsWith('INSERT') ? { fields: [], isSelect: false, affectedRows: 1 } : { rows: [[2]], fields: [field('B', 'LONG')] },
  );
  setDriver(driver);
  const result = await query(conn(), "INSERT INTO T VALUES ('a;b'); -- note;\nSELECT 2 AS B FROM RDB$DATABASE;", {});
  assert.deepEqual(result.data, [{ B: 2 }]);
  assert.deepEqual(
    attached[0].statements.map((s) => s.sql),
    ["INSERT INTO T VALUES ('a;b')", '-- note;\nSELECT 2 AS B FROM RDB$DATABASE'],
  );
  assert.equal(attached[0].transactions.length, 2);
  assert.ok(attached[0].transactions.every((tx) => tx.state === 'committed'));
});

test('a statement takes an attachment for itself; idle ones are reused; the test opens its own', async () => {
  const { driver, attached } = makeDriver((sql) => (sql === 'SLOW' ? { rows: [[1]], fields: [field('X')] } : one));
  setDriver(driver);
  await query(conn(), 'SELECT 1', {});
  await query(conn(), 'SELECT 1', {});
  assert.equal(attached.length, 1);
  // Two at once: the second gets its own attachment.
  await Promise.all([query(conn(), 'SELECT 1', {}), query(conn(), 'SELECT 1', {})]);
  assert.equal(attached.length, 2);
  const key = JSON.stringify(toConfig(conn()));
  assert.equal(pools.get(key).idle.length, 2);
  assert.equal(pools.get(key).busy, 0);
  // Other settings, other attachments.
  await query(conn({ role: 'R' }), 'SELECT 1', {});
  assert.equal(attached.length, 3);
  assert.equal(attached[2].config.role, 'R');
  // The test attaches anew and detaches.
  const definition = [];
  extension.activate({ connections: { register: (d) => definition.push(d) }, log: { info() {} } });
  assert.equal(await definition[0].test(conn()), true);
  assert.equal(attached.length, 4);
  assert.equal(attached[3].detached, true);
  assert.deepEqual(attached[3].statements.map((s) => s.sql), ['SELECT 1 AS OK FROM RDB$DATABASE']);
  await closeAllClients();
  assert.ok(attached.slice(0, 3).every((db) => db.detached));
  assert.equal(pools.size, 0);
});

test('an attachment the server closed is not reused', async () => {
  const { driver, attached } = makeDriver(() => one);
  setDriver(driver);
  await query(conn(), 'SELECT 1', {});
  attached[0].connection._isClosed = true;
  await query(conn(), 'SELECT 1', {});
  assert.equal(attached.length, 2);
});

test('Stop sends op_cancel on the statement own attachment, which stays open', async () => {
  const { driver, attached } = makeDriver(() => one);
  setDriver(driver);
  let cancel = null;
  const running = query(conn(), 'WAIT', { onCancelable: (fn) => (cancel = fn) });
  while (!attached.length || !attached[0].statements.length) await new Promise((resolve) => setImmediate(resolve));
  await cancel();
  assert.deepEqual(await running, { success: false, error: 'Query cancelled' });
  assert.equal(attached[0].transactions[0].state, 'rolled back');
  // The same attachment answers the next statement.
  const next = await query(conn(), 'SELECT 1', {});
  assert.deepEqual(next.data, [{ OK: 1 }]);
  assert.equal(attached.length, 1);
});

test('when the cancel cannot be sent, Stop closes the attachment', async () => {
  const { driver, attached } = makeDriver(() => one, { refuseCancel: true });
  setDriver(driver);
  let cancel = null;
  const running = query(conn(), 'SELECT 1; WAIT; SELECT 2', { onCancelable: (fn) => (cancel = fn) });
  while (!attached.length || attached[0].statements.length < 2) await new Promise((resolve) => setImmediate(resolve));
  await cancel();
  assert.deepEqual(await running, { success: false, error: 'Query cancelled' });
  assert.equal(attached[0].connection._isClosed, true);
  // The third statement never ran; the next query attaches anew.
  assert.deepEqual(attached[0].statements.map((s) => s.sql), ['SELECT 1', 'WAIT']);
  await query(conn(), 'SELECT 1', {});
  assert.equal(attached.length, 2);
});

test("errors come back with Firebird's message, network errors in plain words", async () => {
  const refused = Object.assign(new Error('connect ECONNREFUSED 10.0.0.9:3050'), { code: 'ECONNREFUSED', address: '10.0.0.9', port: 3050 });
  const { driver } = makeDriver(() => one, { failAttach: () => refused });
  setDriver(driver);
  const result = await query(conn(), 'SELECT 1', {});
  assert.equal(result.success, false);
  assert.match(result.error, /^Nothing answers at 10\.0\.0\.9:3050\. Is the Firebird server running/);
  const definition = [];
  extension.activate({ connections: { register: (d) => definition.push(d) }, log: { info() {} } });
  await assert.rejects(definition[0].test(conn()), /Nothing answers at 10\.0\.0\.9:3050/);
  await assert.rejects(definition[0].extractSchema(conn()), /Nothing answers/);
  assert.equal(pools.get(JSON.stringify(toConfig(conn())))?.busy || 0, 0);
});

test('messages for sign-in, the database path, wire encryption, authentication and hosts', () => {
  assert.match(
    messageOf(Object.assign(new Error('Your user name and password are not defined. Ask your database administrator to set up a Firebird login.'), { gdscode: 335544472 })),
    /Check the user name and password/,
  );
  assert.match(
    messageOf(Object.assign(new Error('I/O error during "open" operation for file "studio.fdb", Error while trying to open file'), { gdscode: 335544344 })),
    /file path as the server sees it .* databases\.conf/,
  );
  assert.match(messageOf(Object.assign(new Error('Incompatible wire encryption levels requested on client and server'), { gdscode: 335545064 })), /WireCrypt/);
  assert.match(messageOf(Object.assign(new Error('Error occurred during login, please check server firebird.log for details'), { gdscode: 335545106 })), /AuthServer/);
  assert.equal(messageOf(Object.assign(new Error('getaddrinfo ENOTFOUND nowhere.invalid'), { code: 'ENOTFOUND', hostname: 'nowhere.invalid' })), 'The host nowhere.invalid was not found');
  assert.match(messageOf(Object.assign(new Error('No answer from h:3050 within 30 seconds'), { code: 'ETIMEDOUT' })), /firewall/);
  assert.equal(messageOf(new Error('plain')), 'plain');
  assert.equal(messageOf(null), 'Unknown error');
});

// Catalog rows as the stand-in driver returns them for the Data tree.
const catalogDriver = () => {
  const columnFields = ['TABLE_NAME', 'OBJECT_TYPE', 'COLUMN_NAME', 'FIELD_POS', 'COL_TYPE', 'COL_SUB_TYPE', 'COL_LENGTH', 'COL_PRECISION', 'COL_SCALE', 'COL_CHAR_LENGTH', 'COL_CHARSET_ID', 'NOT_NULL', 'IDENTITY_TYPE'].map((name) => field(name));
  const keyFields = ['TABLE_NAME', 'COLUMN_NAME', 'FIELD_POS', 'CONSTRAINT_NAME', 'CONSTRAINT_TYPE', 'REFERENCED_TABLE_NAME', 'REFERENCED_COLUMN_NAME'].map((name) => field(name));
  return makeDriver((sql) => {
    if (/FROM RDB\$RELATIONS R/.test(sql)) {
      assert.match(sql, /COALESCE\(R\.RDB\$SYSTEM_FLAG, 0\) = 0/);
      return {
        fields: columnFields,
        rows: [
          ['CUSTOMERS', 'TABLE', 'ID', 0, 8, 0, 4, 0, 0, null, null, 1, 1],
          ['CUSTOMERS', 'TABLE', 'NAME', 1, 37, 0, 160, null, 0, 40, 4, 0, null],
          ['ORDERS', 'TABLE', 'ID', 0, 16, 0, 8, 0, 0, null, null, 1, null],
          ['ORDERS', 'TABLE', 'CUSTOMER_ID', 1, 8, 0, 4, 0, 0, null, null, 0, null],
          ['ORDERS', 'TABLE', 'AMOUNT', 2, 16, 1, 8, 18, -2, null, null, 0, null],
          ['TOTALS', 'VIEW ', 'TOTAL', 0, 16, 1, 8, 18, -2, null, null, 0, null],
        ],
      };
    }
    assert.match(sql, /RDB\$RELATION_CONSTRAINTS RC/);
    return {
      fields: keyFields,
      rows: [
        ['CUSTOMERS', 'ID', 0, 'PK_CUSTOMERS', 'PRIMARY KEY', null, null],
        ['ORDERS', 'ID', 0, 'PK_ORDERS', 'PRIMARY KEY', null, null],
        ['ORDERS', 'CUSTOMER_ID', 0, 'FK_ORDERS_CUSTOMER', 'FOREIGN KEY', 'CUSTOMERS', 'ID'],
      ],
    };
  });
};

test('the Data tree gets tables and views without a schema, with types, keys and identity columns', async () => {
  const { driver } = catalogDriver();
  setDriver(driver);
  const { tables } = await extractSchema(conn());
  assert.deepEqual(
    tables.map((t) => `${t.type} ${t.name} [${t.schema}]`),
    ['TABLE CUSTOMERS []', 'TABLE ORDERS []', 'VIEW TOTALS []'],
  );
  const [customers, orders, totals] = tables;
  assert.deepEqual(customers.columns[0], {
    name: 'ID',
    typeName: 'INTEGER',
    ordinalPosition: 1,
    primaryKeySequenceId: 1,
    columnDisplaySize: 4,
    scale: -0,
    precision: 0,
    columnProperties: [],
    autoincrement: true,
    primaryKey: true,
    nullable: false,
    foreignKeys: [],
  });
  assert.equal(customers.columns[1].typeName, 'VARCHAR(40)');
  assert.equal(customers.columns[1].columnDisplaySize, 40);
  assert.equal(customers.columns[1].nullable, true);
  assert.equal(customers.columns[1].autoincrement, false);
  assert.deepEqual(orders.columns[1].foreignKeys, [
    { name: 'FK_ORDERS_CUSTOMER', schema: '', tableName: 'CUSTOMERS', columnName: 'ID', keySeq: 1 },
  ]);
  assert.equal(orders.columns[2].typeName, 'NUMERIC(18,2)');
  assert.equal(orders.columns[2].scale, 2);
  assert.equal(orders.columns[2].precision, 18);
  assert.equal(totals.columns[0].ordinalPosition, 1);
});

test('readable type names from RDB$FIELDS', () => {
  const t = (COL_TYPE, extra = {}) => typeLabel({ COL_TYPE, ...extra });
  assert.equal(t(7), 'SMALLINT');
  assert.equal(t(8), 'INTEGER');
  assert.equal(t(16), 'BIGINT');
  assert.equal(t(26), 'INT128');
  assert.equal(t(16, { COL_SUB_TYPE: 1, COL_PRECISION: 18, COL_SCALE: -2 }), 'NUMERIC(18,2)');
  assert.equal(t(8, { COL_SUB_TYPE: 2, COL_PRECISION: 9, COL_SCALE: -3 }), 'DECIMAL(9,3)');
  assert.equal(t(26, { COL_SUB_TYPE: 1, COL_PRECISION: 30, COL_SCALE: -4 }), 'NUMERIC(30,4)');
  // A dialect 1 style NUMERIC with no precision recorded.
  assert.equal(t(7, { COL_SCALE: -1 }), 'NUMERIC(4,1)');
  assert.equal(t(27, { COL_SCALE: -2 }), 'NUMERIC(15,2)');
  assert.equal(t(10), 'FLOAT');
  assert.equal(t(27), 'DOUBLE PRECISION');
  assert.equal(t(12), 'DATE');
  assert.equal(t(13), 'TIME');
  assert.equal(t(35), 'TIMESTAMP');
  assert.equal(t(28), 'TIME WITH TIME ZONE');
  assert.equal(t(29), 'TIMESTAMP WITH TIME ZONE');
  assert.equal(t(23), 'BOOLEAN');
  assert.equal(t(24), 'DECFLOAT(16)');
  assert.equal(t(25), 'DECFLOAT(34)');
  assert.equal(t(14, { COL_CHAR_LENGTH: 10, COL_LENGTH: 40, COL_CHARSET_ID: 4 }), 'CHAR(10)');
  assert.equal(t(14, { COL_LENGTH: 16, COL_CHARSET_ID: 1 }), 'BINARY(16)');
  assert.equal(t(37, { COL_CHAR_LENGTH: 40, COL_CHARSET_ID: 4 }), 'VARCHAR(40)');
  assert.equal(t(37, { COL_CHAR_LENGTH: 4, COL_CHARSET_ID: 1 }), 'VARBINARY(4)');
  assert.equal(t(40, { COL_LENGTH: 8 }), 'CSTRING(8)');
  assert.equal(t(261, { COL_SUB_TYPE: 1 }), 'BLOB SUB_TYPE TEXT');
  assert.equal(t(261, { COL_SUB_TYPE: 0 }), 'BLOB SUB_TYPE BINARY');
  assert.equal(t(261, { COL_SUB_TYPE: 6 }), 'BLOB SUB_TYPE 6');
  assert.equal(t(99), 'TYPE 99');
});

test('helpers', () => {
  assert.deepEqual(uniqueNames([{ alias: 'A' }, { alias: 'A' }, {}, { field: 'F' }]), ['A', 'A_2', 'column3', 'F']);
  assert.equal(toCell(Buffer.from([1, 171])), '0x01AB');
  assert.equal(toCell(new Date('2026-01-02T03:04:05Z')), '2026-01-02T03:04:05.000Z');
  assert.equal(toCell(12n), '12');
  assert.equal(toCell(undefined), null);
  assert.equal(toCell(() => {}), '(BLOB)');
  assert.equal(toCell({ a: 1 }), '{"a":1}');
  assert.equal(toCell('x'), 'x');
  assert.equal(sameTarget(conn(), conn({ host: 'DB.example.com', name: 'other' })), true);
  assert.equal(sameTarget(conn(), conn({ database: 'sales' })), false);
  assert.equal(sameTarget(conn(), conn({ port: 3051 })), false);
  assert.equal(databaseLabel(conn()), 'sales');
  assert.equal(databaseLabel(conn({ database: 'C:\\data\\ERP.FDB' })), 'ERP');
  assert.equal(databaseLabel(conn({ database: 'employee' })), 'employee');
  assert.equal(nameHint(conn()), 'sales');
  assert.equal(nameHint(conn({ database: '' })), 'db.example.com');
  assert.match(agentHint(), /Firebird/);
  assert.match(agentHint(), /FETCH FIRST n ROWS ONLY/);
  assert.match(agentHint(), /RDB\$DATABASE/);
  assert.ok(CHARSETS.includes('UTF8') && CHARSETS.includes('WIN1252'));
  assert.deepEqual(topLevelWords("SELECT a, (SELECT b FROM c) FROM d WHERE e = 'FETCH' -- ROWS"), ['SELECT', 'A', 'FROM', 'D', 'WHERE', 'E']);
});

test("notebooks: Studio's row cap becomes FETCH FIRST on the query itself, so ORDER BY holds", () => {
  const wrap = (sql, n = 500) => `SELECT * FROM (\n${sql}\n) AS rs_result LIMIT ${n}`;
  assert.equal(studioPaging(wrap('SELECT * FROM T ORDER BY A')), 'SELECT * FROM T ORDER BY A\nFETCH FIRST 500 ROWS ONLY');
  assert.equal(studioPaging(wrap('select a from t -- last\n;')), 'select a from t -- last\nFETCH FIRST 500 ROWS ONLY');
  assert.equal(studioPaging(wrap('WITH X AS (SELECT 1 A FROM RDB$DATABASE) SELECT A FROM X')), 'WITH X AS (SELECT 1 A FROM RDB$DATABASE) SELECT A FROM X\nFETCH FIRST 500 ROWS ONLY');
  // NULLS FIRST and window frames are not caps.
  assert.equal(studioPaging(wrap('SELECT A FROM T ORDER BY A NULLS FIRST')), 'SELECT A FROM T ORDER BY A NULLS FIRST\nFETCH FIRST 500 ROWS ONLY');
  assert.equal(
    studioPaging(wrap('SELECT SUM(A) OVER (ORDER BY B ROWS BETWEEN 1 PRECEDING AND CURRENT ROW) FROM T')),
    'SELECT SUM(A) OVER (ORDER BY B ROWS BETWEEN 1 PRECEDING AND CURRENT ROW) FROM T\nFETCH FIRST 500 ROWS ONLY',
  );
  // A query with its own cap keeps it, inside a derived table that is capped.
  for (const own of [
    'SELECT FIRST 10 * FROM T',
    'SELECT SKIP 5 * FROM T',
    'SELECT * FROM T ROWS 10',
    'SELECT * FROM T ORDER BY A OFFSET 5 ROWS',
    'SELECT * FROM T FETCH FIRST 3 ROWS ONLY',
  ]) {
    assert.equal(studioPaging(wrap(own, 50)), `SELECT * FROM (\n${own}\n) AS rs_result\nFETCH FIRST 50 ROWS ONLY`, own);
  }
  // Not a SELECT: runs as written, without the wrapper (LIMIT is not Firebird SQL).
  assert.equal(studioPaging(wrap('EXECUTE PROCEDURE P(1)')), 'EXECUTE PROCEDURE P(1)');
  assert.equal(studioPaging(wrap('EXECUTE BLOCK RETURNS (N INT) AS BEGIN N = 1; SUSPEND; END')), 'EXECUTE BLOCK RETURNS (N INT) AS BEGIN N = 1; SUSPEND; END');
  // Anything else is left alone.
  assert.equal(studioPaging('SELECT * FROM T'), 'SELECT * FROM T');
  assert.equal(studioPaging(null), null);
});

test('a run is split into statements at semicolons outside strings, comments and PSQL bodies', () => {
  assert.deepEqual(splitStatements('SELECT 1 FROM RDB$DATABASE; SELECT 2 FROM RDB$DATABASE;'), ['SELECT 1 FROM RDB$DATABASE', 'SELECT 2 FROM RDB$DATABASE']);
  assert.deepEqual(splitStatements(`SELECT 'a;b', "x;y", q'{c;d}' FROM T /* ; */ -- ;\n; SELECT 2 FROM T`), [
    `SELECT 'a;b', "x;y", q'{c;d}' FROM T /* ; */ -- ;`,
    'SELECT 2 FROM T',
  ]);
  const procedure =
    'CREATE OR ALTER PROCEDURE P (A INT) RETURNS (B INT) AS DECLARE VARIABLE X INT; BEGIN X = A; B = CASE WHEN X > 0 THEN 1 ELSE 0 END; IF (B = 1) THEN BEGIN B = 2; END SUSPEND; END';
  assert.deepEqual(splitStatements(`${procedure};\nSELECT B FROM P(1);`), [procedure, 'SELECT B FROM P(1)']);
  assert.deepEqual(splitStatements('EXECUTE BLOCK RETURNS (N INT) AS BEGIN N = 1; SUSPEND; END'), ['EXECUTE BLOCK RETURNS (N INT) AS BEGIN N = 1; SUSPEND; END']);
  // No PSQL body: ALTER TRIGGER ... INACTIVE, external functions.
  assert.deepEqual(splitStatements("ALTER TRIGGER T INACTIVE; CREATE FUNCTION F RETURNS INT EXTERNAL NAME 'm!f' ENGINE UDR; SELECT 1 FROM RDB$DATABASE"), [
    'ALTER TRIGGER T INACTIVE',
    "CREATE FUNCTION F RETURNS INT EXTERNAL NAME 'm!f' ENGINE UDR",
    'SELECT 1 FROM RDB$DATABASE',
  ]);
  // A view's AS is not a PSQL body.
  assert.deepEqual(splitStatements('CREATE VIEW V AS SELECT 1 A FROM RDB$DATABASE; SELECT * FROM V'), ['CREATE VIEW V AS SELECT 1 A FROM RDB$DATABASE', 'SELECT * FROM V']);
  // isql's SET TERM.
  assert.deepEqual(
    splitStatements('SET TERM ^ ;\nCREATE TRIGGER T FOR X BEFORE INSERT AS BEGIN NEW.ID = 1; END^\nCREATE PROCEDURE Q AS BEGIN EXIT; END^\nSET TERM ; ^\nSELECT 1 FROM RDB$DATABASE;'),
    ['CREATE TRIGGER T FOR X BEFORE INSERT AS BEGIN NEW.ID = 1; END', 'CREATE PROCEDURE Q AS BEGIN EXIT; END', 'SELECT 1 FROM RDB$DATABASE'],
  );
  assert.deepEqual(splitStatements('SET TERM !! ;\nEXECUTE BLOCK AS BEGIN EXIT; END!!\nSET TERM ; !!'), ['EXECUTE BLOCK AS BEGIN EXIT; END']);
  assert.deepEqual(splitStatements('-- only a comment'), ['-- only a comment']);
  assert.deepEqual(splitStatements('SELECT 1 FROM RDB$DATABASE; -- done'), ['SELECT 1 FROM RDB$DATABASE']);
  assert.equal(splitStatements(undefined)[0], undefined);
});
