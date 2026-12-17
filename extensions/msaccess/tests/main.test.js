// The main half: what Studio is given, finding Java, the helper protocol
// (with a stand-in "java" that is a Node script), statements and the row
// cap, results, Stop, errors, the Data tree and the file picker. The last
// tests run the real helper jar on a new Access file in a temporary folder
// when a Java 11+ is on this computer, and are skipped otherwise.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const extension = require('../main.js');
const {
  descriptor,
  fileOf,
  toHelperConn,
  javaVersionOf,
  javaCandidates,
  resolveJava,
  javaCache,
  runHelper,
  splitStatements,
  studioPaging,
  typeLabel,
  toTables,
  validate,
  cleanMessage,
  messageOf,
  makeConnector,
  uniqueNames,
  sameTarget,
  nameHint,
  agentHint,
  heapOf,
  HELPER_JARS,
  HELPER_CLASS,
  JAVA_OPTIONS,
  NO_JAVA,
  MAX_ROWS,
  DEFAULT_HEAP_MB,
  PICK_CHANNEL,
} = extension.internals;

const FILE = path.join(path.sep, 'data', 'sales.accdb');
const conn = (extra) => ({
  type: 'msaccess',
  name: 'sales',
  file: FILE,
  password: '',
  ...extra,
});

// A stand-in "java": a shell script that runs a Node program, which reads
// the request line and acts as `behaviour` says.
const fakeJava = (behaviour) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'msaccess-fake-java-'));
  const program = path.join(dir, 'helper.js');
  fs.writeFileSync(
    program,
    `const readline = require('readline');
const fs = require('fs');
const lines = readline.createInterface({ input: process.stdin });
let first = null;
fs.writeFileSync(${JSON.stringify(path.join(dir, 'args.json'))}, JSON.stringify(process.argv.slice(2)));
lines.on('line', (line) => {
  if (first === null) {
    first = JSON.parse(line);
    fs.writeFileSync(${JSON.stringify(path.join(dir, 'request.json'))}, line);
    ${behaviour}
  } else {
    fs.appendFileSync(${JSON.stringify(path.join(dir, 'later.txt'))}, line + '\\n');
  }
});
`,
  );
  const java = path.join(dir, 'java');
  fs.writeFileSync(java, `#!/bin/sh\nexec "${process.execPath}" "${program}" "$@"\n`);
  fs.chmodSync(java, 0o755);
  const read = (name) => {
    try {
      return fs.readFileSync(path.join(dir, name), 'utf8');
    } catch {
      return null;
    }
  };
  return { java, dir, read };
};
const posixOnly = { skip: process.platform === 'win32' ? 'the stand-in java is a shell script' : false };
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// ------------------------------------------------------- descriptor

test('describes Access to Studio, without dbt, with [brackets], TOP and no case folding', () => {
  assert.equal(descriptor.type, 'msaccess');
  assert.equal(descriptor.displayName, 'Microsoft Access');
  assert.deepEqual(descriptor.sql.rules, { quote: 'bracket', folding: 'none', limit: 'top' });
  assert.equal(descriptor.capabilities.dbt, false);
  assert.deepEqual(descriptor.aliases, ['msaccess', 'access', 'ms-access', 'accdb', 'mdb', 'ucanaccess']);
});

test('activate registers the connection without integrations, and the file picker', async () => {
  const registered = [];
  const handlers = {};
  const logged = [];
  const asked = [];
  extension.activate(
    {
      connections: { register: (item) => registered.push(item) },
      ipc: { handle: (name, fn) => (handlers[name] = fn) },
      log: { info: (text) => logged.push(text) },
    },
    {
      pickFile: async (current) => {
        asked.push(current);
        if (current === 'cancel') return null;
        if (current === 'fail') throw new Error('no window');
        return '/picked/shop.accdb';
      },
    },
  );
  assert.equal(registered.length, 1);
  const item = registered[0];
  ['validate', 'test', 'query', 'extractSchema', 'sameTarget', 'nameHint', 'agentHint'].forEach((key) =>
    assert.equal(typeof item[key], 'function', key),
  );
  assert.deepEqual(item.integrations, {});
  assert.deepEqual(Object.keys(handlers), [PICK_CHANNEL]);
  assert.equal(PICK_CHANNEL, 'msaccess:pick-file');
  assert.deepEqual(await handlers[PICK_CHANNEL]({}, '/data/old.accdb'), { ok: true, path: '/picked/shop.accdb' });
  assert.deepEqual(await handlers[PICK_CHANNEL]({}, 'cancel'), { ok: false, cancelled: true });
  assert.deepEqual(await handlers[PICK_CHANNEL]({}, 'fail'), { ok: false, error: 'no window' });
  assert.deepEqual(asked, ['/data/old.accdb', 'cancel', 'fail']);
  assert.deepEqual(logged, ['Microsoft Access connections are available']);
  extension.deactivate();

  // Without ipc (an older Studio) only the connection is registered.
  const plain = [];
  extension.activate({ connections: { register: (definition) => plain.push(definition) }, log: { info() {} } });
  assert.equal(plain.length, 1);
  extension.deactivate();
});

test('the helper jar, UCanAccess and its libraries are in the extension', () => {
  assert.equal(HELPER_CLASS, 'studio.msaccess.AccessHelper');
  HELPER_JARS.forEach((jar) => assert.ok(fs.existsSync(jar), jar));
  assert.deepEqual(HELPER_JARS.map((jar) => path.basename(jar)), [
    'msaccess-helper.jar',
    'ucanaccess-5.4.0.jar',
    'jackcess-5.2.0.jar',
    'jackcess-encrypt-5.2.0.jar',
    'hsqldb-2.7.4.jar',
    'bcprov-jdk18on-1.86.jar',
  ]);
  ['AccessHelper.java', 'ReadOnlyOpener.java'].forEach((name) =>
    assert.ok(fs.existsSync(path.join(__dirname, '..', 'helper', 'src', 'studio', 'msaccess', name)), name),
  );
  const licenses = fs.readFileSync(path.join(__dirname, '..', 'vendor', 'LICENSES.md'), 'utf8');
  HELPER_JARS.slice(1).forEach((jar) => assert.ok(licenses.includes(path.basename(jar)), path.basename(jar)));
  // Every jar in vendor/ is on the class path.
  const vendored = fs.readdirSync(path.join(__dirname, '..', 'vendor')).filter((name) => name.endsWith('.jar'));
  assert.deepEqual(vendored.sort(), HELPER_JARS.slice(1).map((jar) => path.basename(jar)).sort());
});

// --------------------------------------------------------- settings

test('what the helper is told: the file (with ~), the password, the ticks and a timeout', () => {
  assert.deepEqual(toHelperConn(conn({ file: ` ${FILE} `, password: ' pw ', readOnly: true, queryTimeout: '30' })), {
    file: FILE,
    password: ' pw ',
    readOnly: true,
    create: false,
    diskMirror: false,
    queryTimeout: 30,
  });
  assert.equal(toHelperConn(conn({ create: true, diskMirror: true })).create, true);
  assert.equal(toHelperConn(conn({ create: true, diskMirror: true })).diskMirror, true);
  assert.equal(toHelperConn(conn({ readOnly: 'true' })).readOnly, false);
  assert.equal(toHelperConn(conn({ queryTimeout: -3 })).queryTimeout, 0);
  assert.equal(toHelperConn(conn({ password: undefined })).password, '');
  assert.equal(fileOf({ file: '~/db/shop.accdb' }, '/home/me'), path.join('/home/me', 'db/shop.accdb'));
  assert.equal(fileOf({ file: '~' }, '/home/me'), '/home/me');
  assert.equal(fileOf({}), '');
  assert.equal(heapOf({}), DEFAULT_HEAP_MB);
  assert.equal(heapOf({ heapMb: '2048' }), 2048);
  assert.equal(heapOf({ heapMb: 'lots' }), DEFAULT_HEAP_MB);
});

test('validate: a full path to an Access file, the ticks, the timeout and the memory', async () => {
  await validate(conn());
  await validate(conn({ file: path.join(path.sep, 'data', 'OLD.MDB') }));
  await validate(conn({ file: path.join(path.sep, 'data', 'app.accde') }));
  await assert.rejects(validate(conn({ file: ' ' })), /File is required/);
  await assert.rejects(validate(conn({ file: 'sales.accdb' })), /File must be a full path/);
  await assert.rejects(validate(conn({ file: 'jdbc:ucanaccess:///data/sales.accdb' })), /no JDBC URL/);
  await assert.rejects(validate(conn({ file: `${FILE};memory=false` })), /no ;properties/);
  await assert.rejects(validate(conn({ file: path.join(path.sep, 'data', 'sales.xlsx') })), /must be an Access database: a name ending in \.accdb, \.mdb/);
  await assert.rejects(validate(conn({ create: true, readOnly: true })), /cannot both be ticked/);
  await assert.rejects(validate(conn({ queryTimeout: '1.5' })), /whole number of seconds/);
  await assert.rejects(validate(conn({ heapMb: '64' })), /between 128 and 65536/);
  await validate(conn({ queryTimeout: '', heapMb: '' }));
});

// ------------------------------------------------------------- Java

test('Java versions from `java -version` output', () => {
  assert.equal(javaVersionOf('openjdk version "21.0.13.1" 2026-11-17'), 21);
  assert.equal(javaVersionOf('Picked up JAVA_TOOL_OPTIONS: -Dx=1\nopenjdk version "11.0.22" 2024-01-16'), 11);
  assert.equal(javaVersionOf('java version "1.8.0_402"'), 8);
  assert.equal(javaVersionOf('openjdk version "17" 2021-09-14'), 17);
  assert.equal(javaVersionOf('No Java runtime present, requesting install.'), null);
});

test('where Java is looked for: the setting, JAVA_HOME, java_home on macOS, PATH', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'msaccess-jdk-'));
  const asked = [];
  const capture = async (command, args) => {
    asked.push([command, ...args]);
    return { code: 0, output: '/Library/Java/JavaVirtualMachines/temurin-21.jdk/Contents/Home\n' };
  };
  assert.deepEqual(await javaCandidates({ javaPath: home }, {}, { capture }), [path.join(home, 'bin', 'java')]);
  assert.deepEqual(await javaCandidates({ javaPath: '/opt/java/bin/java' }, { JAVA_HOME: '/x' }, { capture }), ['/opt/java/bin/java']);
  assert.deepEqual(await javaCandidates({}, { JAVA_HOME: '/jdk' }, { capture, platform: 'linux' }), [path.join('/jdk', 'bin', 'java'), 'java']);
  assert.deepEqual(asked, []);
  assert.deepEqual(await javaCandidates({}, {}, { capture, platform: 'darwin' }), [
    path.join('/Library/Java/JavaVirtualMachines/temurin-21.jdk/Contents/Home', 'bin', 'java'),
    'java',
  ]);
  assert.deepEqual(asked, [['/usr/libexec/java_home', '-v', '11+']]);
});

test('the first Java 11+ is used and remembered; an old or missing one is explained', async () => {
  javaCache.clear();
  const versions = { '/old/bin/java': 'java version "1.8.0_402"', java: 'openjdk version "17.0.9"' };
  let runs = 0;
  const capture = async (command) => {
    runs += 1;
    return versions[command] ? { code: 0, output: versions[command] } : { code: -1, output: '', error: new Error('ENOENT') };
  };
  const found = await resolveJava({}, { JAVA_HOME: '/old' }, { capture, platform: 'linux' });
  assert.deepEqual(found, { java: 'java', version: 17 });
  await resolveJava({}, { JAVA_HOME: '/old' }, { capture, platform: 'linux' });
  assert.equal(runs, 2);
  javaCache.clear();
  delete versions.java;
  await assert.rejects(resolveJava({}, { JAVA_HOME: '/old' }, { capture, platform: 'linux' }), (error) => {
    assert.ok(error.message.startsWith(NO_JAVA));
    assert.match(error.message, /Found: \/old\/bin\/java is Java 8\./);
    return true;
  });
  javaCache.clear();
  await assert.rejects(resolveJava({ javaPath: '/nowhere/java' }, {}, { capture }), /\/nowhere\/java could not be run \(ENOENT\)/);
  javaCache.clear();
});

// ------------------------------------------------------ the helper protocol

test('runHelper: one request line in, one answer line out, with the heap and the class path', posixOnly, async () => {
  const fake = fakeJava(`process.stdout.write(JSON.stringify({ ok: true, echo: first.action }) + '\\n');`);
  const answer = await runHelper(fake.java, { action: 'test', conn: { file: FILE } }, { heapMb: 2048 });
  assert.deepEqual(answer, { ok: true, echo: 'test' });
  assert.deepEqual(JSON.parse(fake.read('request.json')), { action: 'test', conn: { file: FILE } });
  const args = JSON.parse(fake.read('args.json'));
  assert.equal(args[0], '-Xmx2048m');
  assert.deepEqual(args.slice(1, 1 + JAVA_OPTIONS.length), JAVA_OPTIONS);
  assert.equal(args[1 + JAVA_OPTIONS.length], '-cp');
  assert.equal(args[2 + JAVA_OPTIONS.length], HELPER_JARS.join(path.delimiter));
  assert.equal(args[3 + JAVA_OPTIONS.length], HELPER_CLASS);
  await runHelper(fake.java, { action: 'test' });
  assert.equal(JSON.parse(fake.read('args.json'))[0], `-Xmx${DEFAULT_HEAP_MB}m`);
});

test('runHelper: Stop sends a cancel line, answers at once, and the helper is ended', posixOnly, async () => {
  const fake = fakeJava('/* never answers */');
  let cancel = null;
  const started = Date.now();
  const running = runHelper(fake.java, { action: 'query', statements: ['SELECT 1'] }, { onCancelable: (fn) => (cancel = fn), killAfterMs: 200 });
  while (!fake.read('request.json')) await wait(20);
  cancel();
  assert.deepEqual(await running, { ok: false, error: 'Query cancelled' });
  assert.ok(Date.now() - started < 5000);
  for (let i = 0; i < 50 && !fake.read('later.txt'); i += 1) await wait(20);
  assert.equal(fake.read('later.txt'), '{"action":"cancel"}\n');
});

test("runHelper: an exit without an answer shows stderr without Java's notices; memory; a timeout", posixOnly, async () => {
  const crash = fakeJava(`process.stderr.write('Picked up JAVA_TOOL_OPTIONS: -Dx\\nError: Could not find or load main class\\n'); process.exit(1);`);
  await assert.rejects(runHelper(crash.java, { action: 'test' }), (error) => {
    assert.match(error.message, /ended without an answer \(exit code 1\):\nError: Could not find or load main class$/);
    return true;
  });
  const full = fakeJava(`process.stderr.write('Exception in thread "main" java.lang.OutOfMemoryError: Java heap space\\n'); process.exit(1);`);
  await assert.rejects(runHelper(full.java, { action: 'schema' }), /OutOfMemoryError[\s\S]*raise "Java memory \(MB\)" or tick "Keep the working copy on disk"/);
  const garbage = fakeJava(`process.stdout.write('hello\\n');`);
  await assert.rejects(runHelper(garbage.java, { action: 'test' }), /not JSON: hello/);
  const slow = fakeJava('/* never answers */');
  await assert.rejects(runHelper(slow.java, { action: 'test' }, { timeoutMs: 300 }), /The Access file was not read within 0 seconds/);
  await assert.rejects(runHelper('/nowhere/java', { action: 'test' }), /Could not start Java \(\/nowhere\/java\)/);
});

// ------------------------------------------------ statements and row cap

test('statements split at semicolons outside strings, [names], `names` and comments', () => {
  assert.deepEqual(splitStatements("INSERT INTO t VALUES ('a;b', \"c;d\"); SELECT [x;y], `p;q` FROM t -- c;d\n;"), [
    "INSERT INTO t VALUES ('a;b', \"c;d\")",
    'SELECT [x;y], `p;q` FROM t -- c;d',
  ]);
  assert.deepEqual(splitStatements('/* a; */ SELECT 1;; -- only a comment;\n'), ['/* a; */ SELECT 1']);
  assert.deepEqual(splitStatements("SELECT 'it''s; fine'"), ["SELECT 'it''s; fine'"]);
  assert.deepEqual(splitStatements(''), []);
  assert.deepEqual(splitStatements(undefined), []);
});

test("notebook cells: Studio's row-cap wrapper is taken off and becomes the row limit", () => {
  assert.deepEqual(studioPaging('SELECT * FROM (\nSELECT TOP 5 * FROM [Order Details] ORDER BY [Unit Price] DESC;\n) AS rs_result LIMIT 500'), {
    sql: 'SELECT TOP 5 * FROM [Order Details] ORDER BY [Unit Price] DESC',
    maxRows: 500,
  });
  assert.deepEqual(studioPaging('SELECT * FROM (\nSELECT * FROM t\n) AS rs_result LIMIT 999999'), { sql: 'SELECT * FROM t', maxRows: MAX_ROWS });
  assert.deepEqual(studioPaging('SELECT * FROM t'), { sql: 'SELECT * FROM t', maxRows: MAX_ROWS });
  assert.deepEqual(studioPaging(undefined), { sql: undefined, maxRows: MAX_ROWS });
});

// ------------------------------------------------------- the connector

const connector = (answers, seen = []) =>
  makeConnector({
    resolveJava: async () => ({ java: '/jdk/bin/java', version: 21 }),
    runHelper: async (java, request, options) => {
      seen.push({ java, request, options });
      return typeof answers === 'function' ? answers(request, options) : answers;
    },
  });

test('a query: statements, the row cap, rows as objects with their JDBC types', async () => {
  const seen = [];
  const c = connector(
    {
      ok: true,
      fields: [
        { name: 'id', type: 4 },
        { name: 'balance', type: 3 },
        { name: 'balance', type: 3 },
      ],
      rows: [[1, '1250.5000', '1.0000'], [2, '980.0000', null]],
      rowCount: 2,
    },
    seen,
  );
  const ctx = { onCancelable: () => {} };
  const result = await c.query(
    conn({ heapMb: 2048, readOnly: true }),
    'SELECT * FROM (\nSELECT id, balance, balance FROM customers\n) AS rs_result LIMIT 2',
    ctx,
  );
  assert.deepEqual(result, {
    success: true,
    data: [{ id: 1, balance: '1250.5000', balance_2: '1.0000' }, { id: 2, balance: '980.0000', balance_2: null }],
    fields: [{ name: 'id', type: 4 }, { name: 'balance', type: 3 }, { name: 'balance_2', type: 3 }],
    rowCount: 2,
  });
  assert.equal(seen[0].java, '/jdk/bin/java');
  assert.equal(seen[0].request.action, 'query');
  assert.deepEqual(seen[0].request.statements, ['SELECT id, balance, balance FROM customers']);
  assert.equal(seen[0].request.maxRows, 2);
  assert.equal(seen[0].request.conn.file, FILE);
  assert.equal(seen[0].request.conn.readOnly, true);
  assert.equal(seen[0].options.heapMb, 2048);
  assert.equal(seen[0].options.onCancelable, ctx.onCancelable);
});

test('a statement without rows gives its update count; an empty run asks nothing', async () => {
  const seen = [];
  const c = connector({ ok: true, fields: [], rows: [], rowCount: 3 }, seen);
  assert.deepEqual(await c.query(conn(), 'DELETE FROM t; ', {}), { success: true, data: [], fields: [], rowCount: 3 });
  assert.deepEqual(seen[0].request.statements, ['DELETE FROM t']);
  assert.deepEqual(await c.query(conn(), ' -- nothing\n', {}), { success: true, data: [], fields: [], rowCount: 0 });
  assert.equal(seen.length, 1);
  assert.match((await c.query(conn({ file: '' }), 'SELECT 1', {})).error, /File is required/);
});

test('errors: the message without the statement, with hints; Stop as is', async () => {
  const c = connector((request) => ({
    ok: false,
    error: /WAIT/.test(request.statements[0])
      ? 'Query cancelled'
      : /SLOW/.test(request.statements[0])
        ? 'UCAExc:::5.4.0 statement execution aborted: timeout reached'
        : /INSERT/.test(request.statements[0])
          ? 'UCAExc:::5.4.0 invalid transaction state: read-only SQL-transaction'
          : `UCAExc:::5.4.0 Failed to execute [${request.statements[0]}]: user lacks privilege or object not found: ORDER`,
  }));
  const missing = await c.query(conn(), 'SELECT * FROM Order Details', {});
  assert.equal(missing.success, false);
  assert.equal(missing.error, 'user lacks privilege or object not found: ORDER\nNames with spaces or other signs go in brackets, such as [Order Details]. Every table and saved select query is in the schema PUBLIC.');
  assert.match((await c.query(conn({ readOnly: true }), "INSERT INTO t VALUES ('x')", {})).error, /read-only SQL-transaction\nThis connection opens the file read-only: untick "Open read-only"/);
  assert.match((await c.query(conn({ queryTimeout: 5 }), 'SELECT SLOW', {})).error, /timeout reached\nThis connection's query timeout \(5 s\) ended it\./);
  assert.deepEqual(await c.query(conn(), 'WAIT', {}), { success: false, error: 'Query cancelled' });
  assert.equal(cleanMessage('java.sql.SQLException: boom'), 'boom');
  assert.equal(cleanMessage(''), 'Unknown error');
  assert.match(messageOf('Unsupported older version: -22'), /may not be an Access database, or it is damaged/);
  assert.match(messageOf('Empty database file'), /may not be an Access database/);
  assert.match(messageOf('Incorrect password provided'), /database password: enter it in the form/);
});

test('Test Connection: validates, opens the file through the helper, explains failures', async () => {
  const seen = [];
  assert.equal(await connector({ ok: true, tables: 2, views: 1 }, seen).test(conn()), true);
  assert.equal(seen[0].request.action, 'test');
  assert.equal(seen[0].options.timeoutMs, 120000);
  await assert.rejects(connector({ ok: true }).test(conn({ file: '' })), /File is required/);
  await assert.rejects(
    connector({ ok: false, error: `No Access file at ${FILE}` }).test(conn()),
    /No Access file at .*\nCheck the path, or tick "Create the file if it does not exist"/s,
  );
  const noJava = makeConnector({ resolveJava: async () => { throw new Error(NO_JAVA); }, runHelper: async () => ({ ok: true }) });
  await assert.rejects(noJava.test(conn()), /No Java 11 or later was found/);
  assert.match((await noJava.query(conn(), 'SELECT 1', {})).error, /No Java 11 or later was found/);
});

test('the Data tree: tables and queries in PUBLIC, Access types, keys and relationships', async () => {
  const seen = [];
  const c = connector(
    {
      ok: true,
      tables: [
        {
          schema: 'PUBLIC',
          name: 'orders',
          type: 'TABLE',
          columns: [
            { name: 'customer_id', typeName: 'INTEGER', accessType: 'LONG', size: 32, digits: 0, position: 2, nullable: false },
            { name: 'order_id', typeName: 'INTEGER', accessType: 'COUNTER', size: 32, digits: 0, position: 1, nullable: true, autoincrement: true },
            { name: 'amount', typeName: 'DECIMAL', accessType: 'MONEY', size: 100, digits: 4, position: 3, nullable: true },
          ],
        },
        {
          schema: 'PUBLIC',
          name: 'customers',
          type: 'TABLE',
          columns: [
            { name: 'id', typeName: 'INTEGER', accessType: 'COUNTER', size: 32, digits: 0, position: 1, nullable: true, autoincrement: true },
            { name: 'name', typeName: 'VARCHAR', accessType: 'TEXT', size: 60, position: 2, nullable: false },
            { name: 'rate', typeName: 'DECIMAL', accessType: 'NUMERIC', size: 18, digits: 2, position: 3, nullable: true },
          ],
        },
        {
          schema: 'PUBLIC',
          name: 'city_totals',
          type: 'VIEW',
          columns: [
            { name: 'city', typeName: 'VARCHAR', accessType: null, size: 40, position: 1, nullable: true },
            { name: 'total', typeName: 'DECIMAL', accessType: null, size: 100, digits: 4, position: 2, nullable: true },
          ],
        },
      ],
      primaryKeys: [
        { schema: 'PUBLIC', table: 'orders', column: 'order_id', seq: 1 },
        { schema: 'PUBLIC', table: 'customers', column: 'id', seq: 1 },
      ],
      foreignKeys: [
        { schema: 'PUBLIC', table: 'orders', column: 'customer_id', seq: 1, name: 'fk_orders_customers', refSchema: 'PUBLIC', refTable: 'customers', refColumn: 'id' },
      ],
    },
    seen,
  );
  const { tables } = await c.extractSchema(conn());
  assert.equal(seen[0].request.action, 'schema');
  assert.equal(seen[0].options.timeoutMs, 300000);
  assert.deepEqual(tables.map((t) => `${t.schema}.${t.name}:${t.type}`), ['PUBLIC.orders:TABLE', 'PUBLIC.customers:TABLE', 'PUBLIC.city_totals:VIEW']);
  const orders = tables[0];
  assert.deepEqual(orders.columns.map((col) => [col.name, col.typeName]), [['order_id', 'AUTONUMBER'], ['customer_id', 'LONG'], ['amount', 'CURRENCY']]);
  assert.equal(orders.columns[0].primaryKey, true);
  assert.equal(orders.columns[0].autoincrement, true);
  assert.equal(orders.columns[0].nullable, false);
  assert.equal(orders.columns[1].nullable, false);
  assert.deepEqual(orders.columns[1].foreignKeys, [{ name: 'fk_orders_customers', schema: 'PUBLIC', tableName: 'customers', columnName: 'id', keySeq: 1 }]);
  assert.deepEqual(tables[1].columns.map((col) => [col.typeName, col.precision, col.scale]), [['AUTONUMBER', 0, 0], ['TEXT(60)', 0, 0], ['DECIMAL(18,2)', 18, 2]]);
  assert.deepEqual(tables[2].columns.map((col) => col.typeName), ['VARCHAR(40)', 'DECIMAL']);
  assert.deepEqual(toTables({}), []);
  await assert.rejects(connector({ ok: false, error: 'Unsupported older version: -22' }).extractSchema(conn()), /may not be an Access database/);
});

test('type labels in the words of Access', () => {
  assert.equal(typeLabel({ accessType: 'TEXT', size: 255 }), 'TEXT(255)');
  assert.equal(typeLabel({ accessType: 'MEMO', typeName: 'LONGVARCHAR' }), 'MEMO');
  assert.equal(typeLabel({ accessType: 'BOOLEAN', typeName: 'BOOLEAN' }), 'YES/NO');
  assert.equal(typeLabel({ accessType: 'SHORT_DATE_TIME', typeName: 'TIMESTAMP' }), 'DATE/TIME');
  assert.equal(typeLabel({ accessType: 'GUID', typeName: 'CHAR' }), 'REPLICATION ID');
  assert.equal(typeLabel({ accessType: 'COMPLEX_TYPE', typeName: 'OTHER' }), 'ATTACHMENT / MULTIVALUE');
  assert.equal(typeLabel({ accessType: 'SOMETHING_NEW' }), 'SOMETHING_NEW');
  assert.equal(typeLabel({ typeName: 'CHAR', size: 3 }), 'CHAR(3)');
  assert.equal(typeLabel({ typeName: 'NUMERIC', size: 10, digits: null }), 'NUMERIC(10,0)');
  assert.equal(typeLabel({ typeName: 'TIMESTAMP', size: 26 }), 'TIMESTAMP');
});

// ------------------------------------------------------------ others

test('sameTarget, nameHint, the agent hint and repeated names', () => {
  assert.equal(sameTarget(conn(), conn({ password: 'other', readOnly: true })), true);
  assert.equal(sameTarget(conn(), conn({ file: FILE.toUpperCase() }), 'linux'), false);
  assert.equal(sameTarget(conn(), conn({ file: FILE.toUpperCase() }), 'win32'), true);
  assert.equal(sameTarget(conn(), conn({ file: path.join(path.sep, 'data', 'other.accdb') })), false);
  assert.equal(sameTarget(conn({ file: '' }), conn({ file: '' })), false);
  assert.equal(nameHint(conn()), 'sales');
  assert.equal(nameHint({ name: 'x', file: 'C:\\Data\\Northwind.MDB' }), 'Northwind');
  assert.equal(nameHint({ name: 'x', file: '' }), 'x');
  assert.match(agentHint(), /Microsoft Access/);
  assert.match(agentHint(), /\[square brackets\]/);
  assert.match(agentHint(), /TOP n/);
  assert.match(agentHint(), /schema PUBLIC/);
  assert.deepEqual(uniqueNames([{ name: '1' }, { name: '1' }, {}]), ['1', '1_2', 'column3']);
  assert.equal(messageOf(''), 'Unknown error');
});

// ------------------------------------- the real helper, when Java is here

const java = (() => {
  const candidate = process.env.JAVA_HOME ? path.join(process.env.JAVA_HOME, 'bin', 'java') : 'java';
  const answer = spawnSync(candidate, ['-version'], { encoding: 'utf8' });
  const version = javaVersionOf(`${answer.stdout || ''}${answer.stderr || ''}`);
  return version && version >= 11 ? candidate : null;
})();
const withJava = { skip: java ? false : 'no Java 11+ on this computer' };

test('the real helper makes a new file, writes and reads it, and keeps a read-only file unchanged', withJava, async () => {
  javaCache.clear();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'msaccess-unit-'));
  try {
    const c = makeConnector();
    const file = path.join(dir, 'new.accdb');
    const fresh = { type: 'msaccess', name: 'new', file, javaPath: java === 'java' ? '' : java };
    await assert.rejects(c.test(fresh), /No Access file at/);
    assert.equal(await c.test({ ...fresh, create: true }), true);
    const made = await c.query(
      fresh,
      "CREATE TABLE t (id COUNTER PRIMARY KEY, name TEXT(20)); INSERT INTO t (name) VALUES ('a;b'); SELECT id, name FROM t",
      {},
    );
    assert.deepEqual(made, { success: true, data: [{ id: 1, name: 'a;b' }], fields: [{ name: 'id', type: 4 }, { name: 'name', type: 12 }], rowCount: 1 });
    const before = fs.readFileSync(file);
    const refused = await c.query({ ...fresh, readOnly: true }, "INSERT INTO t (name) VALUES ('x')", {});
    assert.equal(refused.success, false);
    assert.match(refused.error, /read-only/);
    assert.ok(fs.readFileSync(file).equals(before), 'the read-only connection changed the file');
    const { tables } = await c.extractSchema({ ...fresh, readOnly: true });
    assert.deepEqual(tables.map((t) => `${t.schema}.${t.name}`), ['PUBLIC.t']);
    assert.deepEqual(tables[0].columns.map((col) => [col.name, col.typeName, col.primaryKey]), [['id', 'AUTONUMBER', true], ['name', 'TEXT(20)', false]]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
    javaCache.clear();
  }
});
