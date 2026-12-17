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
  MAX_ROWS,
} = extension.internals;

const conn = (extra) => ({
  type: 'dameng',
  name: 'demo',
  host: 'dm8.example.com',
  port: 5236,
  username: 'SYSDBA',
  password: 'secret',
  schema: 'DEMO',
  driverJar: '/drivers/DmJdbcDriver18.jar',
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
  const dir = tempDir('dameng-fake-java-');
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

test('describes DM8 to Studio, without dbt, with LIMIT and upper-case folding', () => {
  assert.equal(descriptor.type, 'dameng');
  assert.equal(descriptor.displayName, 'Dameng DM8');
  assert.deepEqual(descriptor.sql.rules, { quote: 'double', folding: 'upper', limit: 'limit' });
  assert.equal(descriptor.capabilities.dbt, false);
  assert.deepEqual(descriptor.aliases, ['dameng', 'dm8', 'dm', 'dmdb', 'dameng-dm8']);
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
  assert.deepEqual(Object.keys(handlers), ['dameng:list-schemas']);
  assert.deepEqual(await handlers['dameng:list-schemas']({}, {}), { ok: false, error: 'Host is required' });
  assert.deepEqual(logged, ['Dameng DM8 connections are available']);
  extension.deactivate();
});

test('the helper jar and its source are in the extension; the driver is not', () => {
  assert.equal(HELPER_CLASS, 'studio.dameng.DamengHelper');
  assert.ok(fs.existsSync(HELPER_JAR), HELPER_JAR);
  assert.ok(fs.existsSync(path.join(__dirname, '..', 'helper', 'src', 'studio', 'dameng', 'DamengHelper.java')));
  const vendor = path.join(__dirname, '..', 'vendor');
  assert.ok(fs.existsSync(path.join(vendor, 'LICENSES.md')));
  assert.deepEqual(fs.readdirSync(vendor).filter((file) => /\.jar$/i.test(file)), [], 'no driver jar is bundled');
  assert.equal(classPathOf('/d/DmJdbcDriver18.jar'), [HELPER_JAR, '/d/DmJdbcDriver18.jar'].join(path.delimiter));
});

// --------------------------------------------------------- settings

test('what the helper is told: trimmed settings, the schema, "only this schema", properties, a timeout', () => {
  assert.deepEqual(toHelperConn(conn({ host: ' h ', port: '', schema: ' DEMO ', onlySchema: true, queryTimeout: '30', properties: 'compatibleMode=oracle; socketTimeout=0;' })), {
    host: 'h',
    port: 5236,
    user: 'SYSDBA',
    password: 'secret',
    schema: 'DEMO',
    onlySchema: true,
    properties: 'compatibleMode=oracle;socketTimeout=0',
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
  await assert.rejects(validate(conn({ host: 'jdbc:dm://h:5236' })), /no JDBC URL/);
  await assert.rejects(validate(conn({ host: 'h:5236/x' })), /name or address only/);
  await assert.rejects(validate(conn({ port: '70000' })), /Port must be/);
  await assert.rejects(validate(conn({ schema: '"demo"' })), /name only, as DM8 stores it/);
  await assert.rejects(validate(conn({ properties: 'compatibleMode' })), /KEY=VALUE pairs .*"compatibleMode"/);
  await assert.rejects(validate(conn({ queryTimeout: '1.5' })), /whole number of seconds/);
  await validate(conn({ queryTimeout: '', properties: 'socketTimeout=0' }));
});

test('the driver jar: required, a .jar, and there; the message says where to get it', () => {
  const exists = (file) => file === '/drivers/DmJdbcDriver18.jar';
  assert.equal(checkDriverJar(conn(), { exists }), path.resolve('/drivers/DmJdbcDriver18.jar'));
  assert.throws(() => checkDriverJar(conn({ driverJar: ' ' }), { exists }), (error) => error.message === NO_DRIVER);
  assert.match(NO_DRIVER, /repo1\.maven\.org\/maven2\/com\/dameng\/DmJdbcDriver18\//);
  assert.match(NO_DRIVER, /drivers\/jdbc/);
  assert.throws(() => checkDriverJar(conn({ driverJar: '/drivers/dm.zip' }), { exists }), /must be a \.jar file/);
  assert.throws(() => checkDriverJar(conn({ driverJar: '/elsewhere/dm.jar' }), { exists }), /JDBC driver jar was not found: \/elsewhere\/dm\.jar/);
});

// ------------------------------------------------------------- Java

test('Java versions from `java -version` output', () => {
  assert.equal(javaVersionOf('openjdk version "21.0.13.1" 2026-11-17'), 21);
  assert.equal(javaVersionOf('Picked up JAVA_TOOL_OPTIONS: -Dx=1\nopenjdk version "11.0.22" 2024-01-16'), 11);
  assert.equal(javaVersionOf('java version "1.8.0_402"'), 8);
  assert.equal(javaVersionOf('No Java runtime present, requesting install.'), null);
});

test('where Java is looked for: the setting, JAVA_HOME, java_home on macOS, PATH', async () => {
  const home = tempDir('dameng-jdk-');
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
  assert.equal(seen[0].classPath, classPathOf('/drivers/DmJdbcDriver18.jar'));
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

test('errors: the DM code with hints for names, schemas and the query timeout; Stop as is', async () => {
  const c = connector((request) => ({
    ok: false,
    error: /WAIT/.test(request.statements[0])
      ? 'Query cancelled'
      : /SLOW/.test(request.statements[0])
        ? 'Query timeout: the statement ran longer than 5 s, so it was cancelled on the server and the connection was closed'
        : 'Error in line: 1\nInvalid table or view name [flights] [DM error -2106]',
  }));
  assert.match((await c.query(conn(), 'SELECT * FROM "flights"', {})).error, /-2106\]\nA "quoted" name keeps its case exactly/);
  assert.match((await c.query(conn(), 'SELECT * FROM flights_x', {})).error, /SCHEMA\.TABLE \(this connection's schema is DEMO\)/);
  assert.match((await c.query(conn({ schema: '' }), 'SELECT * FROM flights_x', {})).error, /the user's own schema/);
  assert.doesNotMatch((await c.query(conn(), "SELECT 'a\"b\"' FROM flights_x", {})).error, /keeps its case/);
  assert.match((await c.query(conn({ queryTimeout: 5 }), 'SELECT SLOW', {})).error, /query timeout \(5 s\) ended it/);
  assert.deepEqual(await c.query(conn(), 'WAIT', {}), { success: false, error: 'Query cancelled' });
  assert.equal(codeOf('x [DM error -2106] y'), -2106);
  assert.equal(codeOf('Communication  error [DM error 6001]'), 6001);
  assert.equal(codeOf('no code'), null);
});

test('Test Connection: validates, signs in through the helper, explains failures', async () => {
  const seen = [];
  assert.equal(await connector({ ok: true, version: 'DM Database Server 64 V8' }, seen).test(conn()), true);
  assert.equal(seen[0].request.action, 'test');
  assert.equal(seen[0].options.timeoutMs, 60000);
  await assert.rejects(connector({ ok: true }).test(conn({ host: '' })), /Host is required/);
  const fails = (error) => connector({ ok: false, error }).test(conn());
  await assert.rejects(fails('Communication  error [DM error 6001]\nConnection refused (connect failed)'), /Connection refused[\s\S]*Is the DM8 server running.*PORT_NUM/);
  await assert.rejects(fails('Invalid username or password [DM error -2501]'), /SYSDBA; user names are upper case/);
  await assert.rejects(fails('Error in line: 1\nInvalid schema name [demo] [DM error -2103]'), /List schemas[\s\S]*DEMO, not demo/);
  await assert.rejects(fails('User locked [DM error -2504]'), /ACCOUNT UNLOCK/);
  await assert.rejects(fails('The Dameng JDBC driver (dm.jdbc.driver.DmDriver) is not in the jar set as "JDBC driver jar"'), /Maven Central/);
  const noJava = makeConnector({ checkDriverJar: () => '/d.jar', resolveJava: async () => { throw new Error(NO_JAVA); }, runHelper: async () => ({ ok: true }) });
  await assert.rejects(noJava.test(conn()), /No Java 11 or later was found/);
  assert.match((await noJava.query(conn(), 'SELECT 1 FROM DUAL', {})).error, /No Java 11 or later was found/);
  const noDriver = makeConnector({ resolveJava: async () => ({ java: 'java' }), runHelper: async () => ({ ok: true }) });
  await assert.rejects(noDriver.test(conn({ driverJar: '' })), /Set "JDBC driver jar"/);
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
            { name: 'FARE', typeName: 'DECIMAL', length: 5, precision: 8, scale: 2, position: 2, nullable: true },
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
  assert.deepEqual(tables[1].columns.map((col) => [col.typeName, col.precision, col.scale]), [['INT', 0, 0], ['DECIMAL(8,2)', 8, 2]]);
  assert.equal(tables[2].columns[0].typeName, 'VARCHAR(8)');
  await assert.rejects(connector({ ok: false, error: 'Invalid schema name [X] [DM error -2103]' }).extractSchema(conn()), /List schemas/);
});

test('type labels', () => {
  assert.equal(typeLabel({ typeName: 'CHAR', length: 3 }), 'CHAR(3)');
  assert.equal(typeLabel({ typeName: 'VARCHAR2', length: 200 }), 'VARCHAR2(200)');
  assert.equal(typeLabel({ typeName: 'NUMBER', precision: 10, scale: null }), 'NUMBER(10,0)');
  assert.equal(typeLabel({ typeName: 'NUMBER', precision: null, length: 22 }), 'NUMBER');
  assert.equal(typeLabel({ typeName: 'TIMESTAMP', length: 8, scale: 6 }), 'TIMESTAMP');
  assert.equal(typeLabel({ typeName: 'CLOB', length: 2147483647 }), 'CLOB');
});

test('the schema picker signs in without a schema and asks the helper', async () => {
  const seen = [];
  const c = connector({ ok: true, schemas: ['DEMO', 'SYSDBA'] }, seen);
  assert.deepEqual(await c.listSchemas(conn({ schema: 'NOT_YET', onlySchema: true })), ['DEMO', 'SYSDBA']);
  assert.equal(seen[0].request.action, 'schemas');
  assert.equal(seen[0].request.conn.schema, '');
  assert.equal(seen[0].request.conn.onlySchema, false);
  assert.deepEqual(toTables({}), []);
});

// ------------------------------------------------------------ others

test('sameTarget, nameHint, the agent hint and repeated names', () => {
  assert.equal(sameTarget(conn(), conn({ host: 'DM8.example.com', username: 'OTHER' })), true);
  assert.equal(sameTarget(conn(), conn({ schema: 'OTHER' })), false);
  assert.equal(sameTarget(conn(), conn({ port: 5237 })), false);
  assert.equal(nameHint(conn()), 'DEMO');
  assert.equal(nameHint(conn({ schema: '' })), 'dm8.example.com');
  assert.match(agentHint(), /Dameng DM8/);
  assert.match(agentHint(), /UPPER case/);
  assert.match(agentHint(), /LIMIT n/);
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
  assert.deepEqual(missing, { ok: false, error: 'The Dameng JDBC driver (dm.jdbc.driver.DmDriver) is not in the jar set as "JDBC driver jar"' });
  const unknown = await runHelper(java, HELPER_JAR, { action: 'nothing', conn: {} }, { timeoutMs: 30000 });
  assert.equal(unknown.ok, false);
});

const driverJar = process.env.DAMENG_DRIVER_JAR;
test('the real helper with the real driver answers a refused port', { skip: java && driverJar ? false : 'set DAMENG_DRIVER_JAR (and have Java 11+) to run it' }, async () => {
  const refused = await runHelper(java, classPathOf(driverJar), { action: 'test', conn: { host: '127.0.0.1', port: 1, user: 'SYSDBA', password: 'x' } }, { timeoutMs: 30000 });
  assert.equal(refused.ok, false);
  assert.match(refused.error, /Connection refused|connect|Communication/i);
});
