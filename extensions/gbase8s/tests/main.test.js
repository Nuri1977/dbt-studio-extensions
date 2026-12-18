// The main half: what Studio is given, the driver jar setting, finding
// Java, the helper protocol (with a stand-in "java" that is a Node script),
// statements and the row cap, results, Stop, errors and the Data tree. The
// last tests run the real helper jar when a Java 11+ is on this computer,
// and are skipped otherwise.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const extension = require('../main.js');
const {
  descriptor,
  toHelperConn,
  propertiesOf,
  sqlModeOf,
  SQL_MODES,
  javaVersionOf,
  javaCandidates,
  resolveJava,
  javaCache,
  checkDriverJar,
  classPathOf,
  runHelper,
  splitStatements,
  topLevelWords,
  studioPaging,
  typeLabel,
  toTables,
  validate,
  codeOf,
  messageOf,
  makeConnector,
  uniqueNames,
  sameTarget,
  nameHint,
  agentHint,
  HELPER_JAR,
  HELPER_CLASS,
  JAVA_OPTIONS,
  NO_JAVA,
  NO_DRIVER,
  MAX_ROWS,
} = extension.internals;

const conn = (extra) => ({
  type: 'gbase8s',
  name: 'demo',
  host: 'gbase.example.com',
  port: 9088,
  database: 'demo',
  username: 'gbasedbt',
  password: 'secret',
  driverJar: '/drivers/jdbc-3.6.5.218_nobson.jar',
  ...extra,
});

// Temporary folders made by the tests, removed when they end.
const madeDirs = [];
const tempDir = (prefix) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  madeDirs.push(dir);
  return dir;
};
test.after(() => madeDirs.forEach((dir) => fs.rmSync(dir, { recursive: true, force: true })));

// A stand-in "java": a shell script that runs a Node program, which reads
// the request line and acts as `behaviour` says.
const fakeJava = (behaviour) => {
  const dir = tempDir('gbase8s-fake-java-');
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

test('describes GBase 8s to Studio, without dbt, with LIMIT and lower-case folding', () => {
  assert.equal(descriptor.type, 'gbase8s');
  assert.equal(descriptor.displayName, 'GBase 8s');
  assert.deepEqual(descriptor.sql.rules, { quote: 'double', folding: 'lower', limit: 'limit' });
  assert.equal(descriptor.capabilities.dbt, false);
  assert.deepEqual(descriptor.aliases, ['gbase8s', 'gbase-8s', 'gbase', 'gbasedbt']);
});

test('activate registers the connection without integrations, and the database picker', async () => {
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
  ['validate', 'test', 'query', 'extractSchema', 'sameTarget', 'nameHint', 'agentHint'].forEach((key) =>
    assert.equal(typeof item[key], 'function', key),
  );
  assert.deepEqual(item.integrations, {});
  assert.deepEqual(Object.keys(handlers), ['gbase8s:list-databases']);
  assert.deepEqual(await handlers['gbase8s:list-databases']({}, {}), { ok: false, error: 'Host is required' });
  assert.deepEqual(logged, ['GBase 8s connections are available']);
  extension.deactivate();
});

test('the helper jar and its source are in the extension; the driver is not', () => {
  assert.equal(HELPER_CLASS, 'studio.gbase8s.GBase8sHelper');
  assert.ok(fs.existsSync(HELPER_JAR), HELPER_JAR);
  assert.ok(fs.existsSync(path.join(__dirname, '..', 'helper', 'src', 'studio', 'gbase8s', 'GBase8sHelper.java')));
  const vendor = path.join(__dirname, '..', 'vendor');
  assert.ok(fs.existsSync(path.join(vendor, 'LICENSES.md')));
  assert.deepEqual(fs.readdirSync(vendor).filter((file) => /\.jar$/i.test(file)), [], 'no driver jar is bundled');
  assert.equal(classPathOf('/d/jdbc.jar'), [HELPER_JAR, '/d/jdbc.jar'].join(path.delimiter));
});

// --------------------------------------------------------- settings

test('what the helper is told: trimmed settings, the SQL mode, DELIMIDENT on unless switched off, properties, a timeout', () => {
  assert.deepEqual(toHelperConn(conn({ host: ' h ', port: '', server: ' gbase01 ', queryTimeout: '30', properties: 'DB_LOCALE=zh_CN.utf8; CLIENT_LOCALE=zh_CN.utf8;' })), {
    host: 'h',
    port: 9088,
    database: 'demo',
    server: 'gbase01',
    user: 'gbasedbt',
    password: 'secret',
    properties: 'SQLMODE=gbase;DELIMIDENT=y;DB_LOCALE=zh_CN.utf8;CLIENT_LOCALE=zh_CN.utf8',
    queryTimeout: 30,
  });
  assert.equal(toHelperConn(conn({ delimident: false, properties: 'DELIMIDENT=y;X=1' })).properties, 'SQLMODE=gbase;X=1');
  // The form's SQL mode wins over SQLMODE in the properties.
  assert.equal(toHelperConn(conn({ sqlMode: 'Oracle', properties: 'SQLMODE=mysql;X=1' })).properties, 'SQLMODE=oracle;DELIMIDENT=y;X=1');
  assert.equal(sqlModeOf({ sqlMode: 'mysql' }), 'mysql');
  assert.equal(sqlModeOf({ sqlMode: 'db2' }), 'gbase');
  assert.equal(sqlModeOf({}), 'gbase');
  assert.deepEqual(SQL_MODES, ['gbase', 'oracle', 'mysql']);
  assert.equal(toHelperConn(conn({ queryTimeout: -3 })).queryTimeout, 0);
  assert.deepEqual(propertiesOf({ properties: 'A=1\nB=2;;' }), ['A=1', 'B=2']);
});

test('validate: host, port, database name, server name, properties and the timeout', async () => {
  await validate(conn());
  await assert.rejects(validate(conn({ host: '' })), /Host is required/);
  await assert.rejects(validate(conn({ port: '70000' })), /Port must be/);
  await assert.rejects(validate(conn({ database: ' ' })), /Database is required/);
  await assert.rejects(validate(conn({ database: 'demo@gbase01' })), /name only/);
  await assert.rejects(validate(conn({ database: 'jdbc:gbasedbt-sqli://h:9088/demo' })), /no JDBC URL/);
  await assert.rejects(validate(conn({ server: 'gbase 01' })), /GBASEDBTSERVER name/);
  await assert.rejects(validate(conn({ sqlMode: 'db2' })), /SQL mode is one of gbase, oracle, mysql/);
  await assert.rejects(validate(conn({ properties: 'DB_LOCALE' })), /KEY=VALUE pairs .*"DB_LOCALE"/);
  await assert.rejects(validate(conn({ queryTimeout: '1.5' })), /whole number of seconds/);
  await validate(conn({ queryTimeout: '', server: 'gbase01', sqlMode: 'mysql', properties: 'IFX_LOCK_MODE_WAIT=10' }));
});

test('the driver jar: required, a .jar, and there; the message says where to get it', () => {
  const exists = (file) => file === '/drivers/jdbc-3.6.5.218_nobson.jar';
  assert.equal(checkDriverJar(conn(), { exists }), path.resolve('/drivers/jdbc-3.6.5.218_nobson.jar'));
  assert.throws(() => checkDriverJar(conn({ driverJar: ' ' }), { exists }), (error) => error.message === NO_DRIVER);
  assert.match(NO_DRIVER, /repo1\.maven\.org\/maven2\/com\/gbasedbt\/jdbc\//);
  assert.throws(() => checkDriverJar(conn({ driverJar: '/drivers/jdbc.zip' }), { exists }), /must be a \.jar file/);
  assert.throws(() => checkDriverJar(conn({ driverJar: '/elsewhere/jdbc.jar' }), { exists }), /JDBC driver jar was not found: \/elsewhere\/jdbc\.jar/);
});

// ------------------------------------------------------------- Java

test('Java versions from `java -version` output', () => {
  assert.equal(javaVersionOf('openjdk version "21.0.13.1" 2026-11-17'), 21);
  assert.equal(javaVersionOf('Picked up JAVA_TOOL_OPTIONS: -Dx=1\nopenjdk version "11.0.22" 2024-01-16'), 11);
  assert.equal(javaVersionOf('java version "1.8.0_402"'), 8);
  assert.equal(javaVersionOf('No Java runtime present, requesting install.'), null);
});

test('where Java is looked for: the setting, JAVA_HOME, java_home on macOS, PATH', async () => {
  const home = tempDir('gbase8s-jdk-');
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
  assert.deepEqual(await resolveJava({}, { JAVA_HOME: '/old' }, { capture, platform: 'linux' }), { java: 'java', version: 17 });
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

test('runHelper: one request line in, one answer line out, with the class path', posixOnly, async () => {
  const fake = fakeJava(`process.stdout.write(JSON.stringify({ ok: true, echo: first.action }) + '\\n');`);
  const answer = await runHelper(fake.java, 'helper.jar:driver.jar', { action: 'test', conn: { host: 'h' } });
  assert.deepEqual(answer, { ok: true, echo: 'test' });
  assert.deepEqual(JSON.parse(fake.read('request.json')), { action: 'test', conn: { host: 'h' } });
  const args = JSON.parse(fake.read('args.json'));
  assert.deepEqual(args.slice(0, JAVA_OPTIONS.length), JAVA_OPTIONS);
  assert.deepEqual(args.slice(JAVA_OPTIONS.length), ['-cp', 'helper.jar:driver.jar', HELPER_CLASS]);
});

test('runHelper: Stop sends a cancel line and takes the helper\'s answer', posixOnly, async () => {
  const fake = fakeJava(`/* answers the cancel */
lines.on('line', (line) => { if (/cancel/.test(line)) { process.stdout.write('{"ok":false,"error":"Query cancelled"}\\n'); process.exit(0); } });`);
  let cancel = null;
  const running = runHelper(fake.java, 'cp', { action: 'query', statements: ['SELECT 1'] }, { onCancelable: (fn) => (cancel = fn) });
  while (!fake.read('request.json')) await wait(20);
  const started = Date.now();
  cancel();
  assert.deepEqual(await running, { ok: false, error: 'Query cancelled' });
  assert.ok(Date.now() - started < 2000);
  assert.equal(fake.read('later.txt'), '{"action":"cancel"}\n');
});

test('runHelper: a helper that ignores Stop is killed and the run answers "Query cancelled"', posixOnly, async () => {
  const fake = fakeJava('/* never answers */');
  let cancel = null;
  const running = runHelper(fake.java, 'cp', { action: 'query', statements: ['SELECT 1'] }, { onCancelable: (fn) => (cancel = fn), killAfterMs: 200 });
  while (!fake.read('request.json')) await wait(20);
  cancel();
  assert.deepEqual(await running, { ok: false, error: 'Query cancelled' });
});

test('runHelper: an exit without an answer shows stderr without Java\'s notices; a timeout', posixOnly, async () => {
  const crash = fakeJava(`process.stderr.write('Picked up JAVA_TOOL_OPTIONS: -Dx\\nError: Could not find or load main class\\n'); process.exit(1);`);
  await assert.rejects(runHelper(crash.java, 'cp', { action: 'test' }), /ended without an answer \(exit code 1\):\nError: Could not find or load main class$/);
  const garbage = fakeJava(`process.stdout.write('hello\\n');`);
  await assert.rejects(runHelper(garbage.java, 'cp', { action: 'test' }), /not JSON: hello/);
  const slow = fakeJava('/* never answers */');
  await assert.rejects(runHelper(slow.java, 'cp', { action: 'test' }, { timeoutMs: 300 }), /did not answer within 0 seconds/);
  await assert.rejects(runHelper('/nowhere/java', 'cp', { action: 'test' }), /Could not start Java \(\/nowhere\/java\)/);
});

// ------------------------------------------------ statements and row cap

test('statements split at semicolons outside strings, names and the three kinds of comments', () => {
  assert.deepEqual(splitStatements("INSERT INTO t VALUES ('a;b'); SELECT \"x;y\" FROM t -- c;d\n;"), [
    "INSERT INTO t VALUES ('a;b')",
    'SELECT "x;y" FROM t -- c;d',
  ]);
  assert.deepEqual(splitStatements('{ a; brace comment } SELECT 1 FROM t; /* b; */ ;'), ['{ a; brace comment } SELECT 1 FROM t']);
  assert.deepEqual(splitStatements("SELECT 'it''s; fine' FROM t"), ["SELECT 'it''s; fine' FROM t"]);
  assert.deepEqual(splitStatements(''), []);
  assert.deepEqual(topLevelWords("SELECT FIRST 2 x FROM (SELECT y FROM z) { LIMIT } WHERE a = 'TOP'"), ['SELECT', 'FIRST', 'X', 'FROM', 'WHERE', 'A']);
});

test('notebook cells: the query runs as typed and the cap becomes the driver row limit', () => {
  assert.deepEqual(studioPaging('SELECT * FROM (\nSELECT * FROM flights ORDER BY departs -- latest\n) AS rs_result LIMIT 500'), {
    sql: 'SELECT * FROM flights ORDER BY departs -- latest',
    maxRows: 500,
  });
  assert.deepEqual(studioPaging('SELECT * FROM (\nWITH x AS (SELECT 1 AS a FROM sysmaster:sysdual) SELECT * FROM x;\n) AS rs_result LIMIT 50000'), {
    sql: 'WITH x AS (SELECT 1 AS a FROM sysmaster:sysdual) SELECT * FROM x',
    maxRows: MAX_ROWS,
  });
  assert.deepEqual(studioPaging('SELECT FIRST 3 * FROM t'), { sql: 'SELECT FIRST 3 * FROM t', maxRows: MAX_ROWS });
  assert.deepEqual(studioPaging(undefined), { sql: undefined, maxRows: MAX_ROWS });
});

// ------------------------------------------------------- the connector

const connector = (answers, seen = []) =>
  makeConnector({
    checkDriverJar: (c) => c.driverJar,
    resolveJava: async () => ({ java: '/jdk/bin/java', version: 21 }),
    runHelper: async (java, classPath, request, options) => {
      seen.push({ java, classPath, request, options });
      return typeof answers === 'function' ? answers(request, options) : answers;
    },
  });

test('a query: statements, the row cap, rows as objects with their JDBC types', async () => {
  const seen = [];
  const c = connector(
    {
      ok: true,
      fields: [{ name: 'flight_no', type: 4 }, { name: 'fare', type: 3 }, { name: 'fare', type: 3 }],
      rows: [[100, '329.00', '1.00'], [220, '289.50', null]],
      rowCount: 2,
    },
    seen,
  );
  const ctx = { onCancelable: () => {} };
  const result = await c.query(conn(), 'SELECT * FROM (\nSELECT flight_no, fare, fare FROM flights\n) AS rs_result LIMIT 2', ctx);
  assert.deepEqual(result, {
    success: true,
    data: [{ flight_no: 100, fare: '329.00', fare_2: '1.00' }, { flight_no: 220, fare: '289.50', fare_2: null }],
    fields: [{ name: 'flight_no', type: 4 }, { name: 'fare', type: 3 }, { name: 'fare_2', type: 3 }],
    rowCount: 2,
  });
  assert.equal(seen[0].java, '/jdk/bin/java');
  assert.equal(seen[0].classPath, classPathOf('/drivers/jdbc-3.6.5.218_nobson.jar'));
  assert.deepEqual(seen[0].request.statements, ['SELECT flight_no, fare, fare FROM flights']);
  assert.equal(seen[0].request.maxRows, 2);
  assert.equal(seen[0].request.conn.properties, 'SQLMODE=gbase;DELIMIDENT=y');
  assert.equal(seen[0].options.onCancelable, ctx.onCancelable);
});

test('a statement without rows gives its update count; an empty run asks nothing', async () => {
  const seen = [];
  const c = connector({ ok: true, fields: [], rows: [], rowCount: 3 }, seen);
  assert.deepEqual(await c.query(conn(), 'DELETE FROM t; ', {}), { success: true, data: [], fields: [], rowCount: 3 });
  assert.deepEqual(seen[0].request.statements, ['DELETE FROM t']);
  assert.equal(seen[0].request.maxRows, MAX_ROWS);
  assert.deepEqual(await c.query(conn(), ' -- nothing\n{ nor this }', {}), { success: true, data: [], fields: [], rowCount: 0 });
  assert.equal(seen.length, 1);
});

test('errors: the GBase code with hints for the SQL mode, quotes and the query timeout; Stop as is', async () => {
  const c = connector((request) => ({
    ok: false,
    error: /WAIT/.test(request.statements[0])
      ? 'Query cancelled'
      : /SLOW/.test(request.statements[0])
        ? 'Query timeout: the statement ran longer than 5 s, so the connection was closed and the server ended it'
        : /"/.test(request.statements[0])
          ? 'Column (carrier) not found in any table in the query (or SLV is undefined). [GBase error -217] (SQLState IX000)'
          : 'A syntax error has occurred. [GBase error -201] (SQLState 42000)',
  }));
  assert.match(
    (await c.query(conn({ sqlMode: 'mysql' }), 'CREATE TABLE t (d DATETIME YEAR TO SECOND)', {})).error,
    /-201\] \(SQLState 42000\)\nThis connection runs in the mysql SQL mode[\s\S]*set "SQL mode" to GBase/,
  );
  assert.doesNotMatch((await c.query(conn(), 'SELECT TOP 2 * FROM flights', {})).error, /SQL mode/);
  assert.match((await c.query(conn({ delimident: false }), 'SELECT "carrier" FROM flights', {})).error, /DELIMIDENT is off/);
  assert.doesNotMatch((await c.query(conn(), 'SELECT "carrier" FROM flights', {})).error, /DELIMIDENT is off/);
  assert.match((await c.query(conn({ queryTimeout: 5 }), 'SELECT SLOW', {})).error, /query timeout \(5 s\) ended it/);
  assert.deepEqual(await c.query(conn(), 'WAIT', {}), { success: false, error: 'Query cancelled' });
  assert.equal(codeOf('x [GBase error -329] y'), -329);
  assert.equal(codeOf('no code'), null);
});

test('Test Connection: validates, signs in through the helper, explains failures', async () => {
  const seen = [];
  assert.equal(await connector({ ok: true, version: 'GBase Server Version 12.10.FC4G1' }, seen).test(conn()), true);
  assert.equal(seen[0].request.action, 'test');
  assert.equal(seen[0].options.timeoutMs, 60000);
  await assert.rejects(connector({ ok: true }).test(conn({ host: '' })), /Host is required/);
  const fails = (error) => connector({ ok: false, error }).test(conn());
  await assert.rejects(fails('java.net.ConnectException: Connection refused'), /Connection refused\nIs the GBase 8s server running.*SQLI listener/s);
  await assert.rejects(fails('Database not found or no system permission. [GBase error -329] (SQLState 42000)'), /List databases/);
  await assert.rejects(fails('Incorrect password or user com.gbasedbt.asf.IfxASFRemoteException: gbasedbt@host is not known on the database server. [GBase error -951]'), /operating system users/);
  await assert.rejects(fails('GBASEDBTSERVER does not match either DBSERVERNAME or DBSERVERALIASES. [GBase error -761]'), /Leave "Server name" empty/);
  await assert.rejects(fails('Database locale information mismatch. [GBase error -23197]'), /DB_LOCALE=zh_CN\.utf8/);
  await assert.rejects(fails('The GBase 8s JDBC driver (com.gbasedbt.jdbc.Driver) is not in the jar set as "JDBC driver jar"'), /Maven Central/);
  const noJava = makeConnector({ checkDriverJar: () => '/d.jar', resolveJava: async () => { throw new Error(NO_JAVA); }, runHelper: async () => ({ ok: true }) });
  await assert.rejects(noJava.test(conn()), /No Java 11 or later was found/);
  assert.match((await noJava.query(conn(), 'SELECT 1 FROM t', {})).error, /No Java 11 or later was found/);
  const noDriver = makeConnector({ resolveJava: async () => ({ java: 'java' }), runHelper: async () => ({ ok: true }) });
  await assert.rejects(noDriver.test(conn({ driverJar: '' })), /Set "JDBC driver jar"/);
});

test('the Data tree: owners, tables, views and synonyms, labels, keys and foreign keys', async () => {
  const c = connector({
    ok: true,
    tables: [
      {
        schema: 'gbasedbt',
        name: 'legs',
        type: 'TABLE',
        columns: [
          { name: 'flight_id', typeName: 'integer', size: 10, digits: 0, position: 2, nullable: true, autoincrement: false },
          { name: 'leg_id', typeName: 'serial', size: 10, digits: 0, position: 1, nullable: false, autoincrement: true },
        ],
      },
      {
        schema: 'gbasedbt',
        name: 'flights',
        type: 'TABLE',
        columns: [
          { name: 'flight_id', typeName: 'integer', size: 10, digits: 0, position: 1, nullable: false },
          { name: 'fare', typeName: 'money', size: 8, digits: 2, position: 2, nullable: true },
        ],
      },
      { schema: 'sales', name: 'delayed', type: 'VIEW', columns: [{ name: 'carrier', typeName: 'char', size: 2, position: 1, nullable: true }] },
      { schema: 'sales', name: 'flights_syn', type: 'SYNONYM', columns: [] },
    ],
    primaryKeys: [
      { schema: 'gbasedbt', table: 'legs', column: 'leg_id', seq: 1 },
      { schema: 'gbasedbt', table: 'flights', column: 'flight_id', seq: 1 },
    ],
    foreignKeys: [{ schema: 'gbasedbt', table: 'legs', column: 'flight_id', seq: 1, name: 'r101_5', refSchema: 'gbasedbt', refTable: 'flights', refColumn: 'flight_id' }],
  });
  const { tables } = await c.extractSchema(conn());
  assert.deepEqual(tables.map((t) => `${t.schema}.${t.name}:${t.type}`), [
    'gbasedbt.legs:TABLE',
    'gbasedbt.flights:TABLE',
    'sales.delayed:VIEW',
    'sales.flights_syn:TABLE',
  ]);
  const legs = tables[0];
  assert.deepEqual(legs.columns.map((col) => col.name), ['leg_id', 'flight_id']);
  assert.equal(legs.columns[0].primaryKey, true);
  assert.equal(legs.columns[0].autoincrement, true);
  assert.equal(legs.columns[0].nullable, false);
  assert.deepEqual(legs.columns[1].foreignKeys, [{ name: 'r101_5', schema: 'gbasedbt', tableName: 'flights', columnName: 'flight_id', keySeq: 1 }]);
  assert.deepEqual(tables[1].columns.map((col) => [col.typeName, col.precision, col.scale]), [['integer', 0, 0], ['money(8,2)', 8, 2]]);
  assert.equal(tables[2].columns[0].typeName, 'char(2)');
  await assert.rejects(connector({ ok: false, error: 'No such database [GBase error -329]' }).extractSchema(conn()), /List databases/);
});

test('type labels', () => {
  assert.equal(typeLabel({ typeName: 'char', size: 3 }), 'char(3)');
  assert.equal(typeLabel({ typeName: 'lvarchar', size: 200 }), 'lvarchar(200)');
  assert.equal(typeLabel({ typeName: 'decimal', size: 10, digits: null }), 'decimal(10,0)');
  assert.equal(typeLabel({ typeName: 'datetime year to second', size: 19 }), 'datetime year to second');
  assert.equal(typeLabel({ typeName: 'clob', size: 2147483647 }), 'clob');
});

test('the database picker asks the helper (which reads sysmaster), with or without a database', async () => {
  const seen = [];
  const c = connector({ ok: true, databases: ['demo', 'stores_demo'] }, seen);
  assert.deepEqual(await c.listDatabases(conn({ database: '' })), ['demo', 'stores_demo']);
  assert.equal(seen[0].request.action, 'databases');
  assert.deepEqual(toTables({}), []);
});

// ------------------------------------------------------------ others

test('sameTarget, nameHint, the agent hint and repeated names', () => {
  assert.equal(sameTarget(conn(), conn({ host: 'GBASE.example.com', username: 'other' })), true);
  assert.equal(sameTarget(conn(), conn({ database: 'other' })), false);
  assert.equal(nameHint(conn()), 'demo');
  assert.match(agentHint(), /GBase 8s, a database that grew out of IBM Informix/);
  assert.match(agentHint(), /SELECT FIRST n/);
  assert.match(agentHint(), /SELECT TOP n/);
  assert.match(agentHint(), /oracle or mysql mode/);
  assert.deepEqual(uniqueNames([{ name: '1' }, { name: '1' }, {}]), ['1', '1_2', 'column3']);
  assert.equal(messageOf(''), 'Unknown error');
});

// ------------------------------------- the real helper, when Java is here

const java = (() => {
  const answer = spawnSync(process.env.JAVA_HOME ? path.join(process.env.JAVA_HOME, 'bin', 'java') : 'java', ['-version'], { encoding: 'utf8' });
  const version = javaVersionOf(`${answer.stdout || ''}${answer.stderr || ''}`);
  return version && version >= 11 ? (process.env.JAVA_HOME ? path.join(process.env.JAVA_HOME, 'bin', 'java') : 'java') : null;
})();
const withJava = { skip: java ? false : 'no Java 11+ on this computer' };

test('the real helper says so when the driver is not on its class path, and reads bad JSON', withJava, async () => {
  const missing = await runHelper(java, HELPER_JAR, { action: 'test', conn: { host: '127.0.0.1', port: 1, database: 'x' } }, { timeoutMs: 30000 });
  assert.deepEqual(missing, { ok: false, error: 'The GBase 8s JDBC driver (com.gbasedbt.jdbc.Driver) is not in the jar set as "JDBC driver jar"' });
  const unknown = await runHelper(java, HELPER_JAR, { action: 'nothing', conn: {} }, { timeoutMs: 30000 });
  assert.equal(unknown.ok, false);
});

const driverJar = process.env.GBASE8S_DRIVER_JAR;
test('the real helper with the real driver answers a refused port', { skip: java && driverJar ? false : 'set GBASE8S_DRIVER_JAR (and have Java 11+) to run it' }, async () => {
  const refused = await runHelper(java, classPathOf(driverJar), { action: 'test', conn: { host: '127.0.0.1', port: 1, database: 'x' } }, { timeoutMs: 30000 });
  assert.equal(refused.ok, false);
  assert.match(refused.error, /Connection refused|connect/i);
});
