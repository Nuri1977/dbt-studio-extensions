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
  javaVersionOf,
  javaCandidates,
  resolveJava,
  javaCache,
  checkDriverJar,
  classPathOf,
  runHelper,
  splitStatements,
  isBlock,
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
  BUNDLED_DRIVER,
  MAX_ROWS,
} = extension.internals;

const conn = (extra) => ({
  type: 'yashandb',
  name: 'demo',
  host: 'yas.example.com',
  port: 1688,
  username: 'SALES',
  password: 'secret',
  schema: 'DEMO',
  driverJar: '',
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
  const dir = tempDir('yashandb-fake-java-');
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

test('describes YashanDB to Studio, without dbt, with LIMIT and upper-case folding', () => {
  assert.equal(descriptor.type, 'yashandb');
  assert.equal(descriptor.displayName, 'YashanDB');
  assert.deepEqual(descriptor.sql.rules, { quote: 'double', folding: 'upper', limit: 'limit' });
  assert.equal(descriptor.capabilities.dbt, false);
  assert.deepEqual(descriptor.aliases, ['yashandb', 'yasdb', 'yashan']);
});

test('activate registers the connection without integrations, and the schema picker', async () => {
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
  assert.deepEqual(Object.keys(handlers), ['yashandb:list-schemas']);
  assert.deepEqual(await handlers['yashandb:list-schemas']({}, {}), { ok: false, error: 'Host is required' });
  assert.deepEqual(logged, ['YashanDB connections are available']);
  extension.deactivate();
});

test('the helper jar, its source and the bundled driver (with its licence) are in the extension', () => {
  assert.equal(HELPER_CLASS, 'studio.yashandb.YashanHelper');
  assert.ok(fs.existsSync(HELPER_JAR), HELPER_JAR);
  assert.ok(fs.existsSync(path.join(__dirname, '..', 'helper', 'src', 'studio', 'yashandb', 'YashanHelper.java')));
  const vendor = path.join(__dirname, '..', 'vendor');
  assert.deepEqual(fs.readdirSync(vendor).filter((file) => /\.jar$/i.test(file)), ['yashandb-jdbc-1.10.19.jar']);
  assert.equal(BUNDLED_DRIVER, path.join(vendor, 'yashandb-jdbc-1.10.19.jar'));
  const licences = fs.readFileSync(path.join(vendor, 'LICENSES.md'), 'utf8');
  assert.match(licences, /yashandb-jdbc-1\.10\.19\.jar.*Apache License 2\.0/);
  assert.match(licences, /d1ab9f9a0bbf8c6832ff5931ddeeb5c83d404037/);
  assert.equal(classPathOf('/d/yashandb-jdbc.jar'), [HELPER_JAR, '/d/yashandb-jdbc.jar'].join(path.delimiter));
});

// --------------------------------------------------------- settings

test('what the helper is told: trimmed settings, the schema, "only this schema", properties, a timeout', () => {
  assert.deepEqual(toHelperConn(conn({ host: ' h ', port: '', username: ' SALES ', schema: ' DEMO ', onlySchema: true, queryTimeout: '30', properties: 'socketTimeout=0; loginTimeout=30;' })), {
    host: 'h',
    port: 1688,
    user: 'SALES',
    password: 'secret',
    schema: 'DEMO',
    onlySchema: true,
    properties: 'socketTimeout=0;loginTimeout=30',
    queryTimeout: 30,
  });
  assert.equal(toHelperConn(conn({ schema: '', onlySchema: true })).onlySchema, false, 'no schema, no filter');
  assert.equal(toHelperConn(conn({ onlySchema: 'yes' })).onlySchema, false);
  assert.equal(toHelperConn(conn({ queryTimeout: -3 })).queryTimeout, 0);
  assert.deepEqual(propertiesOf({ properties: 'A=1\nB=2;;' }), ['A=1', 'B=2']);
});

test('validate: host, port, schema name, properties and the timeout', async () => {
  await validate(conn());
  await validate(conn({ schema: '' }));
  await assert.rejects(validate(conn({ host: '' })), /Host is required/);
  await assert.rejects(validate(conn({ host: 'jdbc:yasdb://h:1688/yashandb' })), /no JDBC URL/);
  await assert.rejects(validate(conn({ host: 'h:1688/x' })), /name or address only/);
  await assert.rejects(validate(conn({ port: '70000' })), /Port must be/);
  await assert.rejects(validate(conn({ schema: '"demo"' })), /name only, as YashanDB stores it/);
  await assert.rejects(validate(conn({ schema: 'A;B' })), /no quotes, no ;/);
  await assert.rejects(validate(conn({ properties: 'socketTimeout' })), /KEY=VALUE pairs .*"socketTimeout"/);
  await assert.rejects(validate(conn({ queryTimeout: '1.5' })), /whole number of seconds/);
  await validate(conn({ queryTimeout: '', properties: 'socketTimeout=0' }));
});

test('the driver jar: the bundled one by default, or a .jar that is there', () => {
  const exists = (file) => file === '/drivers/yashandb-jdbc-1.11.0.jar';
  assert.equal(checkDriverJar(conn(), { exists }), BUNDLED_DRIVER);
  assert.equal(checkDriverJar(conn({ driverJar: ' ' }), { exists }), BUNDLED_DRIVER);
  assert.equal(checkDriverJar(conn({ driverJar: '/drivers/yashandb-jdbc-1.11.0.jar' }), { exists }), path.resolve('/drivers/yashandb-jdbc-1.11.0.jar'));
  assert.match(NO_DRIVER, /repo1\.maven\.org\/maven2\/com\/yashandb\/yashandb-jdbc\//);
  assert.match(NO_DRIVER, /empty for the bundled YashanDB JDBC driver 1\.10\.19/);
  assert.throws(() => checkDriverJar(conn({ driverJar: '/drivers/yas.zip' }), { exists }), /must be a \.jar file/);
  assert.throws(() => checkDriverJar(conn({ driverJar: '/elsewhere/yas.jar' }), { exists }), /JDBC driver jar was not found: \/elsewhere\/yas\.jar/);
});

// ------------------------------------------------------------- Java

test('Java versions from `java -version` output', () => {
  assert.equal(javaVersionOf('openjdk version "21.0.13.1" 2026-11-17'), 21);
  assert.equal(javaVersionOf('Picked up JAVA_TOOL_OPTIONS: -Dx=1\nopenjdk version "11.0.22" 2024-01-16'), 11);
  assert.equal(javaVersionOf('java version "1.8.0_402"'), 8);
  assert.equal(javaVersionOf('No Java runtime present, requesting install.'), null);
});

test('where Java is looked for: the setting, JAVA_HOME, java_home on macOS, PATH', async () => {
  const home = tempDir('yashandb-jdk-');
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

test('statements split at semicolons outside strings, quoted names and comments; a lone / ends one too', () => {
  assert.deepEqual(splitStatements("INSERT INTO t VALUES ('a;b'); SELECT \"x;y\" FROM t -- c;d\n;"), [
    "INSERT INTO t VALUES ('a;b')",
    'SELECT "x;y" FROM t -- c;d',
  ]);
  assert.deepEqual(splitStatements('SELECT 1 FROM DUAL; /* b; */ ;'), ['SELECT 1 FROM DUAL']);
  assert.deepEqual(splitStatements("SELECT 'it''s; fine' FROM DUAL"), ["SELECT 'it''s; fine' FROM DUAL"]);
  assert.deepEqual(splitStatements('SELECT 1 FROM DUAL\n/\nSELECT 10 / 2 FROM DUAL\n  /  \n'), ['SELECT 1 FROM DUAL', 'SELECT 10 / 2 FROM DUAL']);
  assert.deepEqual(splitStatements(''), []);
  assert.deepEqual(topLevelWords("SELECT TOP 2 x FROM (SELECT y FROM z) /* LIMIT */ WHERE a = 'ROWNUM'"), ['SELECT', 'TOP', 'X', 'FROM', 'WHERE', 'A']);
});

test('PL/SQL blocks, procedures and triggers are sent whole, up to a lone / or the end', () => {
  const run = [
    "UPDATE t SET a = 1; BEGIN",
    "  INSERT INTO t VALUES (1);",
    "  COMMIT;",
    "END;",
    "/",
    "CREATE OR REPLACE PROCEDURE DEMO.P(x INT) AS",
    "BEGIN",
    "  NULL;",
    "END;",
    "/",
    "SELECT 2 FROM DUAL;",
  ].join('\n');
  assert.deepEqual(splitStatements(run), [
    'UPDATE t SET a = 1',
    'BEGIN\n  INSERT INTO t VALUES (1);\n  COMMIT;\nEND;',
    'CREATE OR REPLACE PROCEDURE DEMO.P(x INT) AS\nBEGIN\n  NULL;\nEND;',
    'SELECT 2 FROM DUAL',
  ]);
  assert.equal(isBlock('-- note\nDECLARE n INT; BEGIN n := 1; END;'), true);
  assert.equal(isBlock('create trigger tr after insert on t for each row begin null; end;'), true);
  assert.equal(isBlock('CREATE OR REPLACE PACKAGE pk AS PROCEDURE p; END;'), true);
  assert.equal(isBlock('CREATE TABLE t (a INT)'), false);
  assert.equal(isBlock('SELECT begin_at FROM t'), false);
});

test('notebook cells: the query runs as typed and the cap becomes the driver row limit', () => {
  assert.deepEqual(studioPaging('SELECT * FROM (\nSELECT * FROM FLIGHTS ORDER BY DEPARTS -- latest\n) AS rs_result LIMIT 500'), {
    sql: 'SELECT * FROM FLIGHTS ORDER BY DEPARTS -- latest',
    maxRows: 500,
  });
  assert.deepEqual(studioPaging('SELECT * FROM (\nWITH x AS (SELECT 1 AS a FROM DUAL) SELECT * FROM x;\n) AS rs_result LIMIT 50000'), {
    sql: 'WITH x AS (SELECT 1 AS a FROM DUAL) SELECT * FROM x',
    maxRows: MAX_ROWS,
  });
  assert.deepEqual(studioPaging('SELECT TOP 3 * FROM t'), { sql: 'SELECT TOP 3 * FROM t', maxRows: MAX_ROWS });
  assert.deepEqual(studioPaging(undefined), { sql: undefined, maxRows: MAX_ROWS });
});

// ------------------------------------------------------- the connector

const connector = (answers, seen = []) =>
  makeConnector({
    checkDriverJar: (c) => checkDriverJar(c, { exists: () => true }),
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
      fields: [{ name: 'FLIGHT_NO', type: 12 }, { name: 'FARE', type: 3 }, { name: 'FARE', type: 3 }],
      rows: [['CA1501', '329.00', '1.00'], ['MU5101', '289.50', null]],
      rowCount: 2,
    },
    seen,
  );
  const ctx = { onCancelable: () => {} };
  const result = await c.query(conn(), 'SELECT * FROM (\nSELECT FLIGHT_NO, FARE, FARE FROM FLIGHTS\n) AS rs_result LIMIT 2', ctx);
  assert.deepEqual(result, {
    success: true,
    data: [{ FLIGHT_NO: 'CA1501', FARE: '329.00', FARE_2: '1.00' }, { FLIGHT_NO: 'MU5101', FARE: '289.50', FARE_2: null }],
    fields: [{ name: 'FLIGHT_NO', type: 12 }, { name: 'FARE', type: 3 }, { name: 'FARE_2', type: 3 }],
    rowCount: 2,
  });
  assert.equal(seen[0].java, '/jdk/bin/java');
  assert.equal(seen[0].classPath, classPathOf(BUNDLED_DRIVER));
  assert.deepEqual(seen[0].request.statements, ['SELECT FLIGHT_NO, FARE, FARE FROM FLIGHTS']);
  assert.equal(seen[0].request.maxRows, 2);
  assert.equal(seen[0].request.conn.schema, 'DEMO');
  assert.equal(seen[0].options.onCancelable, ctx.onCancelable);
});

test('a statement without rows gives its update count; an empty run asks nothing', async () => {
  const seen = [];
  const c = connector({ ok: true, fields: [], rows: [], rowCount: 3 }, seen);
  assert.deepEqual(await c.query(conn(), 'DELETE FROM t; ', {}), { success: true, data: [], fields: [], rowCount: 3 });
  assert.deepEqual(seen[0].request.statements, ['DELETE FROM t']);
  assert.equal(seen[0].request.maxRows, MAX_ROWS);
  assert.deepEqual(await c.query(conn(), ' -- nothing\n/* nor this */\n/\n', {}), { success: true, data: [], fields: [], rowCount: 0 });
  assert.equal(seen.length, 1);
});

test('errors: the YAS code with hints for names, schemas and the query timeout; Stop as is', async () => {
  const c = connector((request) => ({
    ok: false,
    error: /WAIT/.test(request.statements[0])
      ? 'Query cancelled'
      : /SLOW/.test(request.statements[0])
        ? 'Query timeout: the statement ran longer than 5 s, so it was cancelled on the server and the connection was closed'
        : /ident/.test(request.statements[0])
          ? '[line: 1 column: 8] YAS-04243 invalid identifier "name"'
          : /"demo"\./.test(request.statements[0])
            ? "[line: 1 column: 15] YAS-02010 user 'demo' does not exist"
            : '[line: 1 column: 15] YAS-02012 table or view does not exist',
  }));
  assert.match((await c.query(conn(), 'SELECT * FROM "flights"', {})).error, /YAS-02012 table or view does not exist\nA "quoted" name keeps its case exactly/);
  assert.match((await c.query(conn(), 'SELECT "name" FROM ident', {})).error, /YAS-04243[\s\S]*A "quoted" name keeps its case exactly/);
  assert.doesNotMatch((await c.query(conn(), 'SELECT NAME FROM ident', {})).error, /keeps its case/);
  assert.match((await c.query(conn(), 'SELECT * FROM "demo".flights', {})).error, /YAS-02010 user 'demo' does not exist\nA "quoted" name keeps its case exactly/);
  assert.match((await c.query(conn(), 'SELECT * FROM flights_x', {})).error, /SCHEMA\.TABLE \(this connection's schema is DEMO\)/);
  assert.match((await c.query(conn({ schema: '' }), 'SELECT * FROM flights_x', {})).error, /the user's own schema/);
  assert.doesNotMatch((await c.query(conn(), "SELECT 'a\"b\"' FROM flights_x", {})).error, /keeps its case/);
  assert.match((await c.query(conn({ queryTimeout: 5 }), 'SELECT SLOW', {})).error, /query timeout \(5 s\) ended it/);
  assert.deepEqual(await c.query(conn(), 'WAIT', {}), { success: false, error: 'Query cancelled' });
  assert.equal(codeOf('[line: 1 column: 15] YAS-02012 table or view does not exist'), 2012);
  assert.equal(codeOf('YAS-00103 no free block'), 103);
  assert.equal(codeOf('no code'), null);
});

test('Test Connection: validates, signs in through the helper, explains failures', async () => {
  const seen = [];
  assert.equal(await connector({ ok: true, version: 'Enterprise Edition Release 23.4.7.100 x86_64' }, seen).test(conn()), true);
  assert.equal(seen[0].request.action, 'test');
  assert.equal(seen[0].options.timeoutMs, 60000);
  await assert.rejects(connector({ ok: true }).test(conn({ host: '' })), /Host is required/);
  const fails = (error) => connector({ ok: false, error }).test(conn());
  await assert.rejects(
    fails('Connection to 127.0.0.1:1 refused. Check that the hostname and port are correct\nConnection refused (connect failed)'),
    /refused[\s\S]*Is the YashanDB server running.*1688 by default/,
  );
  await assert.rejects(fails('YAS-02143 invalid username/password, login denied'), /login denied\nCheck the user and password/);
  await assert.rejects(fails('Could not use schema DEMO: YAS-02012 schema does not exist'), /schema does not exist\nCheck the schema: "List schemas"[\s\S]*SALES, not sales/);
  await assert.rejects(fails('Could not use schema DEMO: YAS-02213 insufficient privileges'), /insufficient privileges\n.*GRANT ALTER SESSION TO <user>/);
  await assert.rejects(fails('YAS-02021 the account is locked'), /ACCOUNT UNLOCK/);
  await assert.rejects(fails('The YashanDB JDBC driver (com.yashandb.jdbc.Driver) is not in the jar set as "JDBC driver jar"'), /Maven Central/);
  const noJava = makeConnector({ checkDriverJar: () => '/d.jar', resolveJava: async () => { throw new Error(NO_JAVA); }, runHelper: async () => ({ ok: true }) });
  await assert.rejects(noJava.test(conn()), /No Java 11 or later was found/);
  assert.match((await noJava.query(conn(), 'SELECT 1 FROM DUAL', {})).error, /No Java 11 or later was found/);
  const missingJar = makeConnector({ resolveJava: async () => ({ java: 'java' }), runHelper: async () => ({ ok: true }) });
  await assert.rejects(missingJar.test(conn({ driverJar: '/no/such/yashandb-jdbc.jar' })), /JDBC driver jar was not found/);
});

test('the Data tree: schemas, tables, views and synonyms, labels, keys, identity and foreign keys', async () => {
  const seen = [];
  const c = connector(
    {
      ok: true,
      tables: [
        {
          schema: 'DEMO',
          name: 'LEGS',
          type: 'TABLE',
          columns: [
            { name: 'FLIGHT_ID', typeName: 'INT', length: 4, precision: null, scale: 0, position: 2, nullable: true, autoincrement: false },
            { name: 'LEG_ID', typeName: 'INT', length: 4, precision: null, scale: 0, position: 1, nullable: false, autoincrement: true },
          ],
        },
        {
          schema: 'DEMO',
          name: 'FLIGHTS',
          type: 'TABLE',
          columns: [
            { name: 'FLIGHT_ID', typeName: 'INT', length: 4, position: 1, nullable: false },
            { name: 'FARE', typeName: 'NUMBER', length: 7, precision: 8, scale: 2, position: 2, nullable: true },
          ],
        },
        { schema: 'SALES', name: 'DELAYED', type: 'VIEW', columns: [{ name: 'CARRIER', typeName: 'VARCHAR', length: 8, position: 1, nullable: true }] },
        { schema: 'SALES', name: 'FLIGHTS_SYN', type: 'SYNONYM', columns: [] },
      ],
      primaryKeys: [
        { schema: 'DEMO', table: 'LEGS', column: 'LEG_ID', seq: 1 },
        { schema: 'DEMO', table: 'FLIGHTS', column: 'FLIGHT_ID', seq: 1 },
      ],
      foreignKeys: [{ schema: 'DEMO', table: 'LEGS', column: 'FLIGHT_ID', seq: 1, name: 'FK_LEGS', refSchema: 'DEMO', refTable: 'FLIGHTS', refColumn: 'FLIGHT_ID' }],
    },
    seen,
  );
  const { tables } = await c.extractSchema(conn({ onlySchema: true }));
  assert.equal(seen[0].request.action, 'schema');
  assert.equal(seen[0].request.conn.onlySchema, true);
  assert.deepEqual(tables.map((t) => `${t.schema}.${t.name}:${t.type}`), [
    'DEMO.LEGS:TABLE',
    'DEMO.FLIGHTS:TABLE',
    'SALES.DELAYED:VIEW',
    'SALES.FLIGHTS_SYN:TABLE',
  ]);
  const legs = tables[0];
  assert.deepEqual(legs.columns.map((col) => col.name), ['LEG_ID', 'FLIGHT_ID']);
  assert.equal(legs.columns[0].primaryKey, true);
  assert.equal(legs.columns[0].autoincrement, true);
  assert.equal(legs.columns[0].nullable, false);
  assert.deepEqual(legs.columns[1].foreignKeys, [{ name: 'FK_LEGS', schema: 'DEMO', tableName: 'FLIGHTS', columnName: 'FLIGHT_ID', keySeq: 1 }]);
  assert.deepEqual(tables[1].columns.map((col) => [col.typeName, col.precision, col.scale]), [['INT', 0, 0], ['NUMBER(8,2)', 8, 2]]);
  assert.equal(tables[2].columns[0].typeName, 'VARCHAR(8)');
  await assert.rejects(connector({ ok: false, error: 'Could not use schema X: YAS-02012 schema does not exist' }).extractSchema(conn()), /List schemas/);
});

test('type labels', () => {
  assert.equal(typeLabel({ typeName: 'CHAR', length: 3 }), 'CHAR(3)');
  assert.equal(typeLabel({ typeName: 'VARCHAR2', length: 200 }), 'VARCHAR2(200)');
  assert.equal(typeLabel({ typeName: 'NUMBER', precision: 10, scale: 0 }), 'NUMBER(10,0)');
  assert.equal(typeLabel({ typeName: 'NUMBER', precision: 10, scale: 2 }), 'NUMBER(10,2)');
  assert.equal(typeLabel({ typeName: 'NUMBER', precision: 38, scale: null }), 'NUMBER(38)');
  assert.equal(typeLabel({ typeName: 'NUMBER', precision: null, length: 7 }), 'NUMBER');
  assert.equal(typeLabel({ typeName: 'RAW', length: 16 }), 'RAW(16)');
  assert.equal(typeLabel({ typeName: 'BIT', length: 8 }), 'BIT(8)');
  assert.equal(typeLabel({ typeName: 'TIMESTAMP(6)', length: 8, precision: 6 }), 'TIMESTAMP(6)');
  assert.equal(typeLabel({ typeName: 'TIMESTAMP(6) WITH TIME ZONE', length: 12, precision: 6 }), 'TIMESTAMP(6) WITH TIME ZONE');
  assert.equal(typeLabel({ typeName: 'CLOB', length: 32000 }), 'CLOB');
});

test('the schema picker signs in without a schema and asks the helper', async () => {
  const seen = [];
  const c = connector({ ok: true, schemas: ['DEMO', 'SALES'] }, seen);
  assert.deepEqual(await c.listSchemas(conn({ schema: 'NOT_YET', onlySchema: true })), ['DEMO', 'SALES']);
  assert.equal(seen[0].request.action, 'schemas');
  assert.equal(seen[0].request.conn.schema, '');
  assert.equal(seen[0].request.conn.onlySchema, false);
  assert.deepEqual(toTables({}), []);
});

// ------------------------------------------------------------ others

test('sameTarget, nameHint, the agent hint and repeated names', () => {
  assert.equal(sameTarget(conn(), conn({ host: 'YAS.example.com', username: 'OTHER' })), true);
  assert.equal(sameTarget(conn(), conn({ schema: 'OTHER' })), false);
  assert.equal(sameTarget(conn(), conn({ port: 1689 })), false);
  assert.equal(nameHint(conn()), 'DEMO');
  assert.equal(nameHint(conn({ schema: '' })), 'yas.example.com');
  assert.match(agentHint(), /YashanDB, an Oracle-compatible database/);
  assert.match(agentHint(), /UPPER case/);
  assert.match(agentHint(), /LIMIT n/);
  assert.match(agentHint(), /no TOP/);
  assert.match(agentHint(), /FROM DUAL/);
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
  const missing = await runHelper(java, HELPER_JAR, { action: 'test', conn: { host: '127.0.0.1', port: 1 } }, { timeoutMs: 30000 });
  assert.deepEqual(missing, { ok: false, error: 'The YashanDB JDBC driver (com.yashandb.jdbc.Driver) is not in the jar set as "JDBC driver jar"' });
  const unknown = await runHelper(java, HELPER_JAR, { action: 'nothing', conn: {} }, { timeoutMs: 30000 });
  assert.equal(unknown.ok, false);
});

test('the real helper with the bundled driver answers a refused port', withJava, async () => {
  const refused = await runHelper(java, classPathOf(BUNDLED_DRIVER), { action: 'test', conn: { host: '127.0.0.1', port: 1, user: 'SYS', password: 'x' } }, { timeoutMs: 30000 });
  assert.equal(refused.ok, false);
  assert.match(refused.error, /refused/i);
  assert.match(messageOf(refused.error), /Is the YashanDB server running/);
});
