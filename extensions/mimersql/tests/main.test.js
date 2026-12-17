// The main half: what Studio is given, finding Java and the JDBC driver jar,
// the helper protocol (with a stand-in "java" that is a Node script),
// statements and the row cap, results, Stop, errors and the Data tree. The
// last test runs the real helper jar when a Java 11+ is on this computer,
// and is skipped otherwise.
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
  javaVersionOf,
  javaCandidates,
  resolveJava,
  javaCache,
  resolveDriverJar,
  classPathOf,
  runHelper,
  splitStatements,
  topLevelWords,
  studioPaging,
  typeLabel,
  toTables,
  validate,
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
  INSTALLED_DRIVER_JARS,
  DRIVER_DOWNLOAD,
} = extension.internals;

const conn = (extra) => ({
  type: 'mimersql',
  name: 'demo',
  host: 'mimer.example.com',
  port: 1360,
  database: 'mimerdb',
  username: 'SYSADM',
  password: 'secret',
  ...extra,
});

// A stand-in "java": a shell script that runs a Node program, which reads
// the request line and acts as `behaviour` says.
const fakeJava = (behaviour) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mimer-fake-java-'));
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

test('describes Mimer SQL to Studio, without dbt, with FETCH FIRST and no case folding', () => {
  assert.equal(descriptor.type, 'mimersql');
  assert.equal(descriptor.displayName, 'Mimer SQL');
  assert.deepEqual(descriptor.sql.rules, { quote: 'double', folding: 'none', limit: 'fetch' });
  assert.equal(descriptor.capabilities.dbt, false);
  assert.deepEqual(descriptor.aliases, ['mimersql', 'mimer', 'mimer-sql']);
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
  assert.deepEqual(Object.keys(handlers), ['mimersql:list-schemas']);
  assert.deepEqual(await handlers['mimersql:list-schemas']({}, {}), { ok: false, error: 'Host is required' });
  assert.deepEqual(logged, ['Mimer SQL connections are available']);
  extension.deactivate();
});

test('the helper jar is in the extension, and no Mimer driver is', () => {
  assert.equal(HELPER_CLASS, 'studio.mimersql.MimerHelper');
  assert.ok(fs.existsSync(HELPER_JAR), HELPER_JAR);
  assert.ok(fs.existsSync(path.join(__dirname, '..', 'helper', 'src', 'studio', 'mimersql', 'MimerHelper.java')));
  const all = [];
  const walk = (dir) =>
    fs.readdirSync(dir, { withFileTypes: true }).forEach((entry) => {
      if (entry.name === 'node_modules') return;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else all.push(entry.name);
    });
  walk(path.join(__dirname, '..'));
  assert.deepEqual(all.filter((name) => name.endsWith('.jar')), ['mimersql-helper.jar']);
  assert.equal(classPathOf('/drivers/mimjdbc.jar'), [HELPER_JAR, '/drivers/mimjdbc.jar'].join(path.delimiter));
});

// --------------------------------------------------------- settings

test('what the helper is told: trimmed settings and a timeout', () => {
  assert.deepEqual(toHelperConn(conn({ host: ' h ', port: '', schema: ' demo ', queryTimeout: '30', driverJar: '/x.jar' })), {
    host: 'h',
    port: 1360,
    database: 'mimerdb',
    user: 'SYSADM',
    password: 'secret',
    schema: 'demo',
    queryTimeout: 30,
  });
  assert.equal(toHelperConn(conn({ queryTimeout: -3 })).queryTimeout, 0);
});

test('validate: host, port, database name, user and the timeout', async () => {
  await validate(conn());
  await assert.rejects(validate(conn({ host: '' })), /Host is required/);
  await assert.rejects(validate(conn({ port: 'x' })), /Port must be/);
  await assert.rejects(validate(conn({ port: 70000 })), /Port must be/);
  await assert.rejects(validate(conn({ database: ' ' })), /Database is required/);
  await assert.rejects(validate(conn({ database: 'jdbc:mimer://h/db' })), /no JDBC URL/);
  await assert.rejects(validate(conn({ username: '' })), /User is required/);
  await assert.rejects(validate(conn({ queryTimeout: '1.5' })), /whole number of seconds/);
  await validate(conn({ queryTimeout: '' }));
});

// ------------------------------------------------------ the driver jar

test('the driver jar: the setting, a folder with mimjdbc*.jar, an installed one, or how to get it', () => {
  const files = new Set(['/dl/mimjdbc-11.0.4.jar', '/dl', '/usr/lib64/mimjdbc3.jar', '/dl/readme.txt', '/empty']);
  const deps = (installed) => ({
    exists: (file) => files.has(file),
    isFolder: (file) => file === '/dl' || file === '/empty',
    list: (folder) => (folder === '/dl' ? ['readme.txt', 'mimjdbc-11.0.4.jar'] : []),
    installed,
  });
  assert.equal(resolveDriverJar(conn({ driverJar: ' /dl/mimjdbc-11.0.4.jar ' }), deps()), '/dl/mimjdbc-11.0.4.jar');
  assert.equal(resolveDriverJar(conn({ driverJar: '/dl' }), deps()), path.join('/dl', 'mimjdbc-11.0.4.jar'));
  assert.throws(() => resolveDriverJar(conn({ driverJar: '/empty' }), deps()), /No mimjdbc\*\.jar is in the folder \/empty/);
  assert.throws(() => resolveDriverJar(conn({ driverJar: '/dl/readme.txt' }), deps()), /must be a \.jar file/);
  assert.throws(() => resolveDriverJar(conn({ driverJar: '/nowhere.jar' }), deps()), (error) => {
    assert.match(error.message, /\/nowhere\.jar does not exist/);
    assert.ok(error.message.includes(NO_DRIVER));
    return true;
  });
  assert.equal(resolveDriverJar(conn(), deps(['/usr/lib64/mimjdbc3.jar'])), '/usr/lib64/mimjdbc3.jar');
  assert.throws(() => resolveDriverJar(conn(), deps(['/opt/none.jar'])), (error) => error.message === NO_DRIVER);
  assert.match(NO_DRIVER, /Maven Central \(com\.mimer\.jdbc:mimjdbc/);
  assert.ok(NO_DRIVER.includes(DRIVER_DOWNLOAD));
  assert.match(NO_DRIVER, /JDBC driver jar/);
  assert.deepEqual(INSTALLED_DRIVER_JARS, ['/usr/lib64/mimjdbc3.jar', '/usr/lib/mimjdbc3.jar']);
});

// ------------------------------------------------------------- Java

test('Java versions from `java -version` output', () => {
  assert.equal(javaVersionOf('openjdk version "21.0.13.1" 2026-11-17'), 21);
  assert.equal(javaVersionOf('Picked up JAVA_TOOL_OPTIONS: -Dx=1\nopenjdk version "11.0.22" 2024-01-16'), 11);
  assert.equal(javaVersionOf('java version "1.8.0_402"'), 8);
  assert.equal(javaVersionOf('No Java runtime present, requesting install.'), null);
});

test('where Java is looked for: the setting, JAVA_HOME, java_home on macOS, PATH', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'mimer-jdk-'));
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

test('runHelper: one request line in, one answer line out, with the helper and the driver on the class path', posixOnly, async () => {
  const fake = fakeJava(`process.stdout.write(JSON.stringify({ ok: true, echo: first.action }) + '\\n');`);
  const answer = await runHelper(fake.java, '/dl/mimjdbc-11.0.4.jar', { action: 'test', conn: { host: 'h' } });
  assert.deepEqual(answer, { ok: true, echo: 'test' });
  assert.deepEqual(JSON.parse(fake.read('request.json')), { action: 'test', conn: { host: 'h' } });
  const args = JSON.parse(fake.read('args.json'));
  assert.deepEqual(args.slice(0, JAVA_OPTIONS.length), JAVA_OPTIONS);
  assert.equal(args[JAVA_OPTIONS.length], '-cp');
  assert.equal(args[JAVA_OPTIONS.length + 1], [HELPER_JAR, '/dl/mimjdbc-11.0.4.jar'].join(path.delimiter));
  assert.equal(args[JAVA_OPTIONS.length + 2], HELPER_CLASS);
});

test('runHelper: Stop sends a cancel line, answers at once, and the helper is ended', posixOnly, async () => {
  const fake = fakeJava('/* never answers */');
  let cancel = null;
  const started = Date.now();
  const running = runHelper(fake.java, '/x.jar', { action: 'query', statements: ['SELECT 1'] }, { onCancelable: (fn) => (cancel = fn), killAfterMs: 200 });
  while (!fake.read('request.json')) await wait(20);
  cancel();
  assert.deepEqual(await running, { ok: false, error: 'Query cancelled' });
  assert.ok(Date.now() - started < 5000);
  for (let i = 0; i < 50 && !fake.read('later.txt'); i += 1) await wait(20);
  assert.equal(fake.read('later.txt'), '{"action":"cancel"}\n');
});

test("runHelper: an exit without an answer shows stderr without Java's notices; non-JSON; a timeout", posixOnly, async () => {
  const crash = fakeJava(`process.stderr.write('Picked up JAVA_TOOL_OPTIONS: -Dx\\nError: Could not find or load main class\\n'); process.exit(1);`);
  await assert.rejects(runHelper(crash.java, '/x.jar', { action: 'test' }), /ended without an answer \(exit code 1\):\nError: Could not find or load main class$/);
  const garbage = fakeJava(`process.stdout.write('hello\\n');`);
  await assert.rejects(runHelper(garbage.java, '/x.jar', { action: 'test' }), /not JSON: hello/);
  const slow = fakeJava('/* never answers */');
  await assert.rejects(runHelper(slow.java, '/x.jar', { action: 'test' }, { timeoutMs: 300 }), /did not answer within 0 seconds/);
  await assert.rejects(runHelper('/nowhere/java', '/x.jar', { action: 'test' }), /Could not start Java \(\/nowhere\/java\)/);
});

// ------------------------------------------------ statements and row cap

test('statements split at semicolons outside strings, names and comments', () => {
  assert.deepEqual(splitStatements("INSERT INTO t VALUES ('a;b'); SELECT \"x;y\" FROM t -- c;d\n;"), [
    "INSERT INTO t VALUES ('a;b')",
    'SELECT "x;y" FROM t -- c;d',
  ]);
  assert.deepEqual(splitStatements('/* a; */ SELECT 1 FROM SYSTEM.ONEROW;; -- only a comment;\n'), ['/* a; */ SELECT 1 FROM SYSTEM.ONEROW']);
  assert.deepEqual(splitStatements("VALUES 'it''s; fine'"), ["VALUES 'it''s; fine'"]);
  assert.deepEqual(splitStatements("SELECT CASE WHEN a = 1 THEN 'x' END FROM t; SELECT 2 FROM t"), [
    "SELECT CASE WHEN a = 1 THEN 'x' END FROM t",
    'SELECT 2 FROM t',
  ]);
  assert.deepEqual(splitStatements(''), []);
});

test('a CREATE PROCEDURE with BEGIN ... END keeps its inner semicolons', () => {
  const procedure =
    'CREATE PROCEDURE demo.bump(IN x INTEGER) MODIFIES SQL DATA BEGIN DECLARE y INTEGER; ' +
    'IF x > 1 THEN SET y = 1; ELSE SET y = CASE WHEN x = 0 THEN 2 ELSE 3 END; END IF; ' +
    'L1: LOOP LEAVE L1; END LOOP; CASE x WHEN 1 THEN SET y = 4; ELSE SET y = 5; END CASE; ' +
    'BEGIN SET y = 6; END; END';
  assert.deepEqual(splitStatements(`${procedure};\nCALL demo.bump(1);`), [procedure, 'CALL demo.bump(1)']);
  assert.deepEqual(topLevelWords("SELECT a FROM (SELECT b FROM t FETCH FIRST 1 ROWS ONLY) s WHERE c = 'limit'"), ['SELECT', 'A', 'FROM', 'S', 'WHERE', 'C']);
});

test('notebook cells: the row cap becomes FETCH FIRST n ROWS ONLY', () => {
  assert.equal(
    studioPaging('SELECT * FROM (\nSELECT * FROM flights ORDER BY departs -- latest\n) AS rs_result LIMIT 500'),
    'SELECT * FROM flights ORDER BY departs -- latest\nFETCH FIRST 500 ROWS ONLY',
  );
  assert.equal(
    studioPaging('SELECT * FROM (\nSELECT * FROM flights OFFSET 2 ROWS FETCH NEXT 3 ROWS ONLY;\n) AS rs_result LIMIT 10'),
    'SELECT * FROM (\nSELECT * FROM flights OFFSET 2 ROWS FETCH NEXT 3 ROWS ONLY\n) AS rs_result FETCH FIRST 10 ROWS ONLY',
  );
  assert.equal(studioPaging('SELECT 1 FROM t'), 'SELECT 1 FROM t');
  assert.equal(studioPaging(undefined), undefined);
});

// ------------------------------------------------------- the connector

const connector = (answers, seen = [], driver = '/dl/mimjdbc-11.0.4.jar') =>
  makeConnector({
    resolveJava: async () => ({ java: '/jdk/bin/java', version: 21 }),
    resolveDriverJar: (c) => {
      if (driver instanceof Error) throw driver;
      return c.driverJar || driver;
    },
    runHelper: async (java, driverJar, request, options) => {
      seen.push({ java, driverJar, request, options });
      return typeof answers === 'function' ? answers(request, options) : answers;
    },
  });

test('a query: statements, the row cap, rows as objects with their JDBC types', async () => {
  const seen = [];
  const c = connector(
    {
      ok: true,
      fields: [{ name: 'flight_id', type: 4 }, { name: 'carrier', type: 1 }, { name: 'carrier', type: 1 }, { name: '', type: 4 }],
      rows: [[1, 'AA', 'AA', 7], [2, 'UA', null, 8]],
      rowCount: 2,
    },
    seen,
  );
  const ctx = { onCancelable: () => {} };
  const result = await c.query(conn({ schema: 'demo', driverJar: '/mine.jar' }), 'SELECT * FROM (\nSELECT flight_id, carrier, carrier, 1 FROM flights\n) AS rs_result LIMIT 2', ctx);
  assert.deepEqual(result, {
    success: true,
    data: [
      { flight_id: 1, carrier: 'AA', carrier_2: 'AA', column4: 7 },
      { flight_id: 2, carrier: 'UA', carrier_2: null, column4: 8 },
    ],
    fields: [{ name: 'flight_id', type: 4 }, { name: 'carrier', type: 1 }, { name: 'carrier_2', type: 1 }, { name: 'column4', type: 4 }],
    rowCount: 2,
  });
  assert.equal(seen[0].java, '/jdk/bin/java');
  assert.equal(seen[0].driverJar, '/mine.jar');
  assert.deepEqual(seen[0].request.statements, ['SELECT flight_id, carrier, carrier, 1 FROM flights\nFETCH FIRST 2 ROWS ONLY']);
  assert.equal(seen[0].request.maxRows, MAX_ROWS);
  assert.equal(seen[0].request.conn.schema, 'demo');
  assert.equal(seen[0].request.conn.driverJar, undefined);
  assert.equal(seen[0].options.onCancelable, ctx.onCancelable);
});

test('a statement without rows gives its update count; an empty run asks nothing', async () => {
  const seen = [];
  const c = connector({ ok: true, fields: [], rows: [], rowCount: 3 }, seen);
  assert.deepEqual(await c.query(conn(), 'DELETE FROM t; ', {}), { success: true, data: [], fields: [], rowCount: 3 });
  assert.deepEqual(seen[0].request.statements, ['DELETE FROM t']);
  assert.deepEqual(await c.query(conn(), ' -- nothing\n', {}), { success: true, data: [], fields: [], rowCount: 0 });
  assert.equal(seen.length, 1);
});

test('errors: hints for LIMIT, TOP and the query timeout; Stop as is', async () => {
  const c = connector((request) => ({
    ok: false,
    error: /WAIT/.test(request.statements[0])
      ? 'Query cancelled'
      : /SLOW/.test(request.statements[0])
        ? 'Timeout occurred while waiting for server response (SQLState HYT00)'
        : 'Syntax error, 2 <end> assumed to mean <end> (SQLState 42000)',
  }));
  const limit = await c.query(conn(), 'SELECT * FROM flights LIMIT 2', {});
  assert.equal(limit.success, false);
  assert.match(limit.error, /42000\)\nMimer SQL has no LIMIT: use FETCH FIRST n ROWS ONLY/);
  assert.match((await c.query(conn(), 'SELECT TOP 2 * FROM flights', {})).error, /Mimer SQL has no TOP/);
  assert.match((await c.query(conn({ queryTimeout: 5 }), 'SELECT SLOW', {})).error, /query timeout \(5 s\) ended it/);
  assert.deepEqual(await c.query(conn(), 'WAIT', {}), { success: false, error: 'Query cancelled' });
  assert.doesNotMatch((await c.query(conn(), "SELECT 'limit' FROM t", {})).error, /no LIMIT/);
});

test('Test Connection: validates, signs in through the helper, explains failures', async () => {
  const seen = [];
  assert.equal(await connector({ ok: true, server: 'Mimer SQL Experience 11.00.0009' }, seen).test(conn()), true);
  assert.equal(seen[0].request.action, 'test');
  assert.equal(seen[0].options.timeoutMs, 60000);
  await assert.rejects(connector({ ok: true }).test(conn({ host: '' })), /Host is required/);
  const failing = (error) => connector({ ok: false, error }).test(conn());
  await assert.rejects(failing('Could not establish connection to server mimerdb on host h using port 1 (SQLState 08001)'), /08001\)\nIs the Mimer SQL server running/);
  await assert.rejects(failing('Error when doing handshake with database mimerdb on host h using port 1 (SQLState 08001)'), /did not finish a Mimer SQL handshake/);
  await assert.rejects(failing('Database nodb is unknown on remote node (SQLState 08004)'), /Check the database name/);
  await assert.rejects(failing('Login failure (SQLState 08004)'), /Check the user \(an ident such as SYSADM\) and the password/);
  await assert.rejects(failing('Operation not allowed. Configured number of users exceeded. (SQLState S1000)'), /allows no more signed-in users/);
  await assert.rejects(failing('Could not set the schema demo: Statement type not recognized, STY 130 (SQLState HY000)'), /SET SCHEMA \(the form's Schema\) needs driver 11\.0\.4 or later/);
  const noJava = makeConnector({
    resolveJava: async () => {
      throw new Error(NO_JAVA);
    },
    resolveDriverJar: () => '/x.jar',
    runHelper: async () => ({ ok: true }),
  });
  await assert.rejects(noJava.test(conn()), /No Java 11 or later was found/);
  assert.match((await noJava.query(conn(), 'SELECT 1 FROM t', {})).error, /No Java 11 or later was found/);
  const noDriver = connector({ ok: true }, [], new Error(NO_DRIVER));
  await assert.rejects(noDriver.test(conn()), /not part of this extension/);
  assert.match((await noDriver.query(conn(), 'SELECT 1 FROM t', {})).error, /JDBC driver jar/);
});

test('the Data tree: schemas, tables and views, Mimer type labels, keys and foreign keys', async () => {
  const c = connector({
    ok: true,
    tables: [
      {
        schema: 'demo',
        name: 'legs',
        type: 'TABLE',
        columns: [
          { name: 'flight_id', typeName: 'INTEGER', size: 10, digits: 0, position: 2, nullable: true },
          { name: 'leg_id', typeName: 'BIGINT', size: 19, digits: 0, position: 1, nullable: false },
        ],
      },
      {
        schema: 'demo',
        name: 'flights',
        type: 'TABLE',
        columns: [
          { name: 'flight_id', typeName: 'INTEGER', size: 10, digits: 0, position: 1, nullable: false },
          { name: 'fare', typeName: 'DECIMAL', size: 8, digits: 2, position: 2, nullable: true },
          { name: 'departs', typeName: 'TIMESTAMP', size: 19, digits: 0, position: 3, nullable: false },
        ],
      },
      { schema: 'demo', name: 'delayed_flights', type: 'VIEW', columns: [{ name: 'carrier', typeName: 'CHARACTER', size: 2, position: 1 }] },
    ],
    primaryKeys: [
      { schema: 'demo', table: 'legs', column: 'leg_id', seq: 1 },
      { schema: 'demo', table: 'flights', column: 'flight_id', seq: 1 },
    ],
    foreignKeys: [{ schema: 'demo', table: 'legs', column: 'flight_id', seq: 1, name: 'legs_fk', refSchema: 'demo', refTable: 'flights', refColumn: 'flight_id' }],
  });
  const { tables } = await c.extractSchema(conn());
  assert.deepEqual(tables.map((t) => `${t.schema}.${t.name}:${t.type}`), ['demo.legs:TABLE', 'demo.flights:TABLE', 'demo.delayed_flights:VIEW']);
  const legs = tables[0];
  assert.deepEqual(legs.columns.map((col) => col.name), ['leg_id', 'flight_id']);
  assert.equal(legs.columns[0].primaryKey, true);
  assert.equal(legs.columns[0].nullable, false);
  assert.deepEqual(legs.columns[1].foreignKeys, [{ name: 'legs_fk', schema: 'demo', tableName: 'flights', columnName: 'flight_id', keySeq: 1 }]);
  assert.deepEqual(tables[1].columns.map((col) => [col.typeName, col.precision, col.scale]), [
    ['INTEGER', 0, 0],
    ['DECIMAL(8,2)', 8, 2],
    ['TIMESTAMP(0)', 0, 0],
  ]);
  assert.equal(tables[2].columns[0].typeName, 'CHARACTER(2)');
  assert.equal(tables[2].columns[0].nullable, true);
  await assert.rejects(connector({ ok: false, error: 'Table nosuch not found (SQLState 42000)' }).extractSchema(conn()), /nosuch/);
});

test("type labels for Mimer's type names", () => {
  assert.equal(typeLabel({ typeName: 'CHARACTER VARYING', size: 8 }), 'CHARACTER VARYING(8)');
  assert.equal(typeLabel({ typeName: 'NATIONAL CHARACTER VARYING', size: 20 }), 'NATIONAL CHARACTER VARYING(20)');
  assert.equal(typeLabel({ typeName: 'BINARY VARYING', size: 8 }), 'BINARY VARYING(8)');
  assert.equal(typeLabel({ typeName: 'CHARACTER LARGE OBJECT', size: 1000 }), 'CLOB(1000)');
  assert.equal(typeLabel({ typeName: 'NATIONAL CHAR LARGE OBJECT', size: 100 }), 'NCLOB(100)');
  assert.equal(typeLabel({ typeName: 'BINARY LARGE OBJECT', size: 100 }), 'BLOB(100)');
  assert.equal(typeLabel({ typeName: 'TIMESTAMP', size: 26, digits: 6 }), 'TIMESTAMP(6)');
  assert.equal(typeLabel({ typeName: 'TIME', size: 8, digits: 0 }), 'TIME(0)');
  assert.equal(typeLabel({ typeName: 'Float', size: 5 }), 'FLOAT(5)');
  assert.equal(typeLabel({ typeName: 'INTERVAL DAY() TO SECOND', size: 18, digits: 6 }), 'INTERVAL DAY TO SECOND');
  assert.equal(typeLabel({ typeName: 'BUILTIN.UUID', size: 0 }), 'BUILTIN.UUID');
  assert.equal(typeLabel({ typeName: 'NUMERIC', size: 10, digits: null }), 'NUMERIC(10,0)');
  assert.equal(typeLabel({ typeName: 'DOUBLE PRECISION', size: 16 }), 'DOUBLE PRECISION');
});

test('the schema picker reads the schemas without the saved schema', async () => {
  const seen = [];
  const c = connector({ ok: true, schemas: ['demo', 'SYSADM'] }, seen);
  assert.deepEqual(await c.listSchemas(conn({ schema: 'missing' })), ['demo', 'SYSADM']);
  assert.equal(seen[0].request.action, 'schemas');
  assert.equal(seen[0].request.conn.schema, '');
  assert.deepEqual(toTables({}), []);
});

// ------------------------------------------------------------ others

test('sameTarget, nameHint, the agent hint and repeated names', () => {
  assert.equal(sameTarget(conn(), conn({ host: 'MIMER.example.com', username: 'other', database: 'MIMERDB' })), true);
  assert.equal(sameTarget(conn(), conn({ database: 'other' })), false);
  assert.equal(sameTarget(conn(), conn({ port: 1361 })), false);
  assert.equal(nameHint(conn()), 'mimerdb');
  assert.match(agentHint(), /Mimer SQL/);
  assert.match(agentHint(), /FETCH FIRST n ROWS ONLY/);
  assert.match(agentHint(), /SYSTEM\.ONEROW/);
  assert.deepEqual(uniqueNames([{ name: '1' }, { name: '1' }, {}]), ['1', '1_2', 'column3']);
  assert.equal(messageOf(''), 'Unknown error');
});

// ------------------------------------- the real helper, when Java is here

const java = (() => {
  const command = process.env.JAVA_HOME ? path.join(process.env.JAVA_HOME, 'bin', 'java') : 'java';
  const answer = spawnSync(command, ['-version'], { encoding: 'utf8' });
  const version = javaVersionOf(`${answer.stdout || ''}${answer.stderr || ''}`);
  return version && version >= 11 ? command : null;
})();
const withJava = { skip: java ? false : 'no Java 11+ on this computer' };

test('the real helper says when the driver jar does not hold the Mimer driver', withJava, async () => {
  // The helper jar itself stands in for a wrong jar.
  const answer = await runHelper(java, HELPER_JAR, { action: 'test', conn: { host: '127.0.0.1', port: 1, database: 'x' } }, { timeoutMs: 30000 });
  assert.deepEqual(answer, { ok: false, error: 'The Mimer JDBC driver (com.mimer.jdbc.Driver) is not in the JDBC driver jar given' });
});
