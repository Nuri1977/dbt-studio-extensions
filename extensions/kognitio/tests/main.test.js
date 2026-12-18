// The main half: what Studio is given, finding Java and the JDBC driver jar,
// the helper protocol (with a stand-in "java" that is a Node script),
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
} = extension.internals;

const conn = (extra) => ({
  type: 'kognitio',
  name: 'demo',
  host: 'kognitio.example.com',
  port: 6550,
  username: 'SYS',
  password: 'secret',
  ...extra,
});

// A stand-in "java": a shell script that runs a Node program, which reads
// the request line and acts as `behaviour` says.
const fakeJava = (behaviour) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kognitio-fake-java-'));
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

test('describes Kognitio to Studio, without dbt, with LIMIT and upper-case folding', () => {
  assert.equal(descriptor.type, 'kognitio');
  assert.equal(descriptor.displayName, 'Kognitio');
  assert.deepEqual(descriptor.sql.rules, { quote: 'double', folding: 'upper', limit: 'limit' });
  assert.equal(descriptor.capabilities.dbt, false);
  assert.deepEqual(descriptor.aliases, ['kognitio', 'kognitio-wx2', 'wx2']);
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
  assert.deepEqual(Object.keys(handlers), ['kognitio:list-schemas']);
  assert.deepEqual(await handlers['kognitio:list-schemas']({}, {}), { ok: false, error: 'Host is required' });
  assert.deepEqual(logged, ['Kognitio connections are available']);
  extension.deactivate();
});

test('the helper jar is in the extension, and no Kognitio driver is', () => {
  assert.equal(HELPER_CLASS, 'studio.kognitio.KognitioHelper');
  assert.ok(fs.existsSync(HELPER_JAR), HELPER_JAR);
  assert.ok(fs.existsSync(path.join(__dirname, '..', 'helper', 'src', 'studio', 'kognitio', 'KognitioHelper.java')));
  const all = [];
  const walk = (dir) =>
    fs.readdirSync(dir, { withFileTypes: true }).forEach((entry) => {
      if (entry.name === 'node_modules') return;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else all.push(entry.name);
    });
  walk(path.join(__dirname, '..'));
  assert.deepEqual(all.filter((name) => name.endsWith('.jar')), ['kognitio-helper.jar']);
  assert.equal(classPathOf('/drivers/KognitioJDBC.jar'), [HELPER_JAR, '/drivers/KognitioJDBC.jar'].join(path.delimiter));
});

// --------------------------------------------------------- settings

test('what the helper is told: trimmed settings, encryption with its trust store, a timeout', () => {
  assert.deepEqual(
    toHelperConn(conn({ host: ' h ', port: '', schema: ' demo ', queryTimeout: '30', driverJar: '/x.jar', trustStore: ' /certs/server.pem ' })),
    {
      host: 'h',
      port: 6550,
      user: 'SYS',
      password: 'secret',
      schema: 'demo',
      encryption: 'on',
      trustStore: '/certs/server.pem',
      trustStorePassword: '',
      queryTimeout: 30,
    },
  );
  const off = toHelperConn(conn({ encryption: 'off', trustStore: '/t.jks', trustStorePassword: 'pw' }));
  assert.equal(off.encryption, 'off');
  assert.equal(off.trustStore, '');
  assert.equal(off.trustStorePassword, '');
  assert.equal(toHelperConn(conn({ encryption: 'whatever', trustStore: '/t.jks', trustStorePassword: 'pw' })).trustStorePassword, 'pw');
  assert.equal(toHelperConn(conn({ queryTimeout: -3 })).queryTimeout, 0);
});

test('validate: host, port, user, encryption and the timeout', async () => {
  await validate(conn());
  await assert.rejects(validate(conn({ host: '' })), /Host is required/);
  await assert.rejects(validate(conn({ host: 'jdbc:kognitio://h:6550' })), /server name only/);
  await assert.rejects(validate(conn({ port: 'x' })), /Port must be/);
  await assert.rejects(validate(conn({ port: 70000 })), /Port must be/);
  await assert.rejects(validate(conn({ username: '' })), /User is required/);
  await assert.rejects(validate(conn({ encryption: 'maybe' })), /Encryption must be on or off/);
  await assert.rejects(validate(conn({ queryTimeout: '1.5' })), /whole number of seconds/);
  await validate(conn({ queryTimeout: '', encryption: 'off' }));
});

// ------------------------------------------------------ the driver jar

test('the driver jar: the setting, a folder with KognitioJDBC*.jar, an installed one, or where to find it', () => {
  const files = new Set(['/dl/KognitioJDBC.jar', '/dl', '/opt/kognitio/wx2/current/java/KognitioJDBC.jar', '/dl/readme.txt', '/empty']);
  const deps = (installed) => ({
    exists: (file) => files.has(file),
    isFolder: (file) => file === '/dl' || file === '/empty',
    list: (folder) => (folder === '/dl' ? ['readme.txt', 'KogSQL.jar', 'KognitioJDBC.jar'] : []),
    installed,
  });
  assert.equal(resolveDriverJar(conn({ driverJar: ' /dl/KognitioJDBC.jar ' }), deps()), '/dl/KognitioJDBC.jar');
  assert.equal(resolveDriverJar(conn({ driverJar: '/dl' }), deps()), path.join('/dl', 'KognitioJDBC.jar'));
  assert.throws(() => resolveDriverJar(conn({ driverJar: '/empty' }), deps()), /No KognitioJDBC\*\.jar is in the folder \/empty/);
  assert.throws(() => resolveDriverJar(conn({ driverJar: '/dl/readme.txt' }), deps()), /must be a \.jar file/);
  assert.throws(() => resolveDriverJar(conn({ driverJar: '/nowhere.jar' }), deps()), (error) => {
    assert.match(error.message, /\/nowhere\.jar does not exist/);
    assert.ok(error.message.includes(NO_DRIVER));
    return true;
  });
  assert.equal(resolveDriverJar(conn(), deps(['/opt/kognitio/wx2/current/java/KognitioJDBC.jar'])), '/opt/kognitio/wx2/current/java/KognitioJDBC.jar');
  assert.throws(() => resolveDriverJar(conn(), deps(['/opt/none.jar'])), (error) => error.message === NO_DRIVER);
  assert.match(NO_DRIVER, /licence does not allow it to be passed on/);
  assert.match(NO_DRIVER, /docker cp <container>:\/opt\/kognitio\/wx2\/current\/java\/KognitioJDBC\.jar/);
  assert.match(NO_DRIVER, /JDBC driver jar/);
  assert.deepEqual(INSTALLED_DRIVER_JARS, ['/opt/kognitio/wx2/current/java/KognitioJDBC.jar']);
});

// ------------------------------------------------------------- Java

test('Java versions from `java -version` output', () => {
  assert.equal(javaVersionOf('openjdk version "21.0.13.1" 2026-11-17'), 21);
  assert.equal(javaVersionOf('Picked up JAVA_TOOL_OPTIONS: -Dx=1\nopenjdk version "11.0.22" 2024-01-16'), 11);
  assert.equal(javaVersionOf('java version "1.8.0_402"'), 8);
  assert.equal(javaVersionOf('No Java runtime present, requesting install.'), null);
});

test('where Java is looked for: the setting, JAVA_HOME, java_home on macOS, PATH', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'kognitio-jdk-'));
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
  const answer = await runHelper(fake.java, '/dl/KognitioJDBC.jar', { action: 'test', conn: { host: 'h' } });
  assert.deepEqual(answer, { ok: true, echo: 'test' });
  assert.deepEqual(JSON.parse(fake.read('request.json')), { action: 'test', conn: { host: 'h' } });
  const args = JSON.parse(fake.read('args.json'));
  assert.deepEqual(args.slice(0, JAVA_OPTIONS.length), JAVA_OPTIONS);
  assert.equal(args[JAVA_OPTIONS.length], '-cp');
  assert.equal(args[JAVA_OPTIONS.length + 1], [HELPER_JAR, '/dl/KognitioJDBC.jar'].join(path.delimiter));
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
  assert.deepEqual(splitStatements('/* a; */ SELECT 1;; -- only a comment;\n'), ['/* a; */ SELECT 1']);
  assert.deepEqual(splitStatements("SELECT 'it''s; fine'"), ["SELECT 'it''s; fine'"]);
  assert.deepEqual(splitStatements(''), []);
});

test("a script body S'EOF( ... )EOF' keeps its quotes and semicolons", () => {
  const script =
    "CREATE SCRIPT studio.words ENVIRONMENT python3 RECEIVES (t VARCHAR) SENDS (w VARCHAR) SCRIPT S'EOF(\n" +
    "import sys; print('it''s; a ' + \"quote\")\n)EOF'";
  assert.deepEqual(splitStatements(`${script};\nSELECT 1;`), [script, 'SELECT 1']);
  // A word ending in s before a string is no script body.
  assert.deepEqual(splitStatements("SELECT names'(x' FROM t; SELECT 2"), ["SELECT names'(x' FROM t", 'SELECT 2']);
  assert.deepEqual(topLevelWords("SELECT a FROM (SELECT b FROM t LIMIT 1) s WHERE c = 'offset'"), ['SELECT', 'A', 'FROM', 'S', 'WHERE', 'C']);
});

test('notebook cells: the row cap becomes LIMIT n on the query itself, which keeps its ORDER BY', () => {
  assert.equal(
    studioPaging('SELECT * FROM (\nSELECT * FROM flights ORDER BY departs -- latest\n) AS rs_result LIMIT 500'),
    'SELECT * FROM flights ORDER BY departs -- latest\nLIMIT 500',
  );
  assert.equal(
    studioPaging('SELECT * FROM (\nSELECT TOP 3 * FROM flights ORDER BY 1;\n) AS rs_result LIMIT 10'),
    'SELECT TOP 3 * FROM flights ORDER BY 1\nLIMIT 10',
  );
  assert.equal(studioPaging('SELECT * FROM (\nSELECT * FROM flights ORDER BY 1 limit 20\n) AS rs_result LIMIT 10'), 'SELECT * FROM flights ORDER BY 1 LIMIT 10');
  assert.equal(studioPaging('SELECT * FROM (\nSELECT * FROM flights ORDER BY 1 LIMIT 3 ;\n) AS rs_result LIMIT 10'), 'SELECT * FROM flights ORDER BY 1 LIMIT 3');
  assert.equal(
    studioPaging('SELECT * FROM (\nSELECT * FROM flights LIMIT 3 -- three\n) AS rs_result LIMIT 10'),
    'SELECT * FROM (\nSELECT * FROM flights LIMIT 3 -- three\n) AS rs_result LIMIT 10',
  );
  // A LIMIT inside a derived table or a string is the query's own business.
  assert.equal(
    studioPaging("SELECT * FROM (\nSELECT * FROM (SELECT * FROM t LIMIT 5) s WHERE c = 'limit 2'\n) AS rs_result LIMIT 10"),
    "SELECT * FROM (SELECT * FROM t LIMIT 5) s WHERE c = 'limit 2'\nLIMIT 10",
  );
  assert.equal(studioPaging('SELECT 1 FROM t'), 'SELECT 1 FROM t');
  assert.equal(studioPaging(undefined), undefined);
});

// ------------------------------------------------------- the connector

const connector = (answers, seen = [], driver = '/dl/KognitioJDBC.jar') =>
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
      fields: [{ name: 'FLIGHT_ID', type: 4 }, { name: 'CARRIER', type: 1 }, { name: 'CARRIER', type: 1 }, { name: '', type: 4 }],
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
      { FLIGHT_ID: 1, CARRIER: 'AA', CARRIER_2: 'AA', column4: 7 },
      { FLIGHT_ID: 2, CARRIER: 'UA', CARRIER_2: null, column4: 8 },
    ],
    fields: [{ name: 'FLIGHT_ID', type: 4 }, { name: 'CARRIER', type: 1 }, { name: 'CARRIER_2', type: 1 }, { name: 'column4', type: 4 }],
    rowCount: 2,
  });
  assert.equal(seen[0].java, '/jdk/bin/java');
  assert.equal(seen[0].driverJar, '/mine.jar');
  assert.deepEqual(seen[0].request.statements, ['SELECT flight_id, carrier, carrier, 1 FROM flights\nLIMIT 2']);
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

test('errors: a hint for OFFSET and for the query timeout; Stop as is; line ends made plain', async () => {
  const c = connector((request) => ({
    ok: false,
    error: /WAIT/.test(request.statements[0])
      ? 'Query cancelled'
      : /SLOW/.test(request.statements[0])
        ? 'Query timeout: the statement ran longer than 5 seconds and was cancelled on the server (HY000 [Kognitio][JDBC Driver] RS2003: Query aborted)'
        : '42000 [Kognitio][JDBC Driver] CI2012: Syntax error near 2, offset 37\r\n\r\n\r\nmore',
  }));
  const offset = await c.query(conn(), 'SELECT * FROM flights OFFSET 2 ROWS', {});
  assert.equal(offset.success, false);
  assert.match(offset.error, /offset 37\n\nmore\nKognitio has no OFFSET: use LIMIT n/);
  assert.match((await c.query(conn({ queryTimeout: 5 }), 'SELECT SLOW', {})).error, /RS2003: Query aborted\)\nThis connection's query timeout \(5 s\) ended it/);
  assert.deepEqual(await c.query(conn(), 'WAIT', {}), { success: false, error: 'Query cancelled' });
  assert.doesNotMatch((await c.query(conn(), "SELECT 'offset' FROM t", {})).error, /no OFFSET/);
});

test('Test Connection: validates, signs in through the helper, explains failures', async () => {
  const seen = [];
  assert.equal(await connector({ ok: true, server: 'Kognitio 8.02.04' }, seen).test(conn()), true);
  assert.equal(seen[0].request.action, 'test');
  assert.equal(seen[0].options.timeoutMs, 60000);
  await assert.rejects(connector({ ok: true }).test(conn({ host: '' })), /Host is required/);
  const failing = (error) => connector({ ok: false, error }).test(conn());
  await assert.rejects(failing('08001 [Kognitio][JDBC Driver] Unable to connect to database server: Connection refused'), /Connection refused\nIs the Kognitio server running/);
  await assert.rejects(
    failing('08004 [Kognitio][JDBC Driver] SSL handshake failed: (certificate_unknown) PKIX path building failed\r\n\r\nNote: from version 8.2.4 onwards'),
    (error) => {
      assert.match(error.message, /PKIX path building failed\n\nNote: from version 8\.2\.4 onwards\nThe server's certificate is not trusted/);
      assert.match(error.message, /servercert-<system id>\.pem in \/opt\/kognitio\/wx2\/etc/);
      assert.match(error.message, /set Encryption to Off/);
      return true;
    },
  );
  await assert.rejects(failing('08004 Failed to create session: java.security.InvalidAlgorithmParameterException: the trustAnchors parameter must be non-empty'), /not trusted/);
  await assert.rejects(failing('08001 [Kognitio][JDBC Driver] Server rejected SSL encryption request'), /before 8\.2\.4\): set Encryption to Off/);
  await assert.rejects(failing('08001 [Kognitio][JDBC Driver] Unable to set user trust store: keystore password was incorrect'), /Check the trust store password/);
  await assert.rejects(failing('28000 [Kognitio][JDBC Driver] AM0020: Password check failed'), /Check the user \(such as SYS\) and the password/);
  await assert.rejects(failing('28000 [Kognitio][JDBC Driver] AM0024: Unknown user'), /Check the user/);
  await assert.rejects(
    failing('Could not set the schema nope: 3F000 [Kognitio][JDBC Driver] CI3011: Schema NOPE does not exist, offset 11'),
    /Check the Schema field: a plain name is folded to upper case/,
  );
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

test('the Data tree: schemas, tables and views, type labels, keys and foreign keys without names', async () => {
  const c = connector({
    ok: true,
    tables: [
      {
        schema: 'DEMO',
        name: 'LEGS',
        type: 'TABLE',
        columns: [
          { name: 'FLIGHT_ID', typeName: 'INTEGER', size: 10, digits: 0, position: 2, nullable: true },
          { name: 'LEG_ID', typeName: 'BIGINT', size: 19, digits: 0, position: 1, nullable: false },
        ],
      },
      {
        schema: 'DEMO',
        name: 'FLIGHTS',
        type: 'TABLE',
        columns: [
          { name: 'FLIGHT_ID', typeName: 'INTEGER', size: 10, digits: 0, position: 1, nullable: false },
          { name: 'FARE', typeName: 'DECIMAL', size: 8, digits: 2, position: 2, nullable: true },
          { name: 'DEPARTS', typeName: 'TIMESTAMP', size: 23, digits: 3, position: 3, nullable: false },
        ],
      },
      { schema: 'DEMO', name: 'DELAYED_FLIGHTS', type: 'VIEW', columns: [{ name: 'CARRIER', typeName: 'CHAR', size: 2, position: 1 }] },
    ],
    primaryKeys: [
      { schema: 'DEMO', table: 'LEGS', column: 'LEG_ID', seq: 1 },
      { schema: 'DEMO', table: 'FLIGHTS', column: 'FLIGHT_ID', seq: 1 },
    ],
    foreignKeys: [{ schema: 'DEMO', table: 'LEGS', column: 'FLIGHT_ID', seq: 1, name: null, refSchema: 'DEMO', refTable: 'FLIGHTS', refColumn: 'FLIGHT_ID' }],
  });
  const { tables } = await c.extractSchema(conn());
  assert.deepEqual(tables.map((t) => `${t.schema}.${t.name}:${t.type}`), ['DEMO.LEGS:TABLE', 'DEMO.FLIGHTS:TABLE', 'DEMO.DELAYED_FLIGHTS:VIEW']);
  const legs = tables[0];
  assert.deepEqual(legs.columns.map((col) => col.name), ['LEG_ID', 'FLIGHT_ID']);
  assert.equal(legs.columns[0].primaryKey, true);
  assert.equal(legs.columns[0].nullable, false);
  assert.deepEqual(legs.columns[1].foreignKeys, [{ name: 'LEGS_FLIGHT_ID_fk', schema: 'DEMO', tableName: 'FLIGHTS', columnName: 'FLIGHT_ID', keySeq: 1 }]);
  assert.deepEqual(tables[1].columns.map((col) => [col.typeName, col.precision, col.scale]), [
    ['INTEGER', 0, 0],
    ['DECIMAL(8,2)', 8, 2],
    ['TIMESTAMP(3)', 0, 3],
  ]);
  assert.equal(tables[2].columns[0].typeName, 'CHAR(2)');
  assert.equal(tables[2].columns[0].nullable, true);
  await assert.rejects(connector({ ok: false, error: '42S02 CI3013: Table NOSUCH does not exist' }).extractSchema(conn()), /NOSUCH/);
});

test("type labels for Kognitio's type names", () => {
  assert.equal(typeLabel({ typeName: 'VARCHAR', size: 40 }), 'VARCHAR(40)');
  assert.equal(typeLabel({ typeName: 'NVARCHAR', size: 20 }), 'NVARCHAR(20)');
  assert.equal(typeLabel({ typeName: 'VARBINARY', size: 4, digits: 4 }), 'VARBINARY(4)');
  assert.equal(typeLabel({ typeName: 'CHAR', size: 1 }), 'CHAR(1)');
  assert.equal(typeLabel({ typeName: 'TIMESTAMP', size: 23, digits: 3 }), 'TIMESTAMP(3)');
  assert.equal(typeLabel({ typeName: 'TIMESTAMP', size: 19, digits: 0 }), 'TIMESTAMP');
  assert.equal(typeLabel({ typeName: 'TIME', size: 8, digits: null }), 'TIME');
  assert.equal(typeLabel({ typeName: 'DATE', size: 10, digits: null }), 'DATE');
  assert.equal(typeLabel({ typeName: 'NUMERIC', size: 10, digits: null }), 'NUMERIC(10,0)');
  assert.equal(typeLabel({ typeName: 'DOUBLE PRECISION', size: 15 }), 'DOUBLE PRECISION');
  assert.equal(typeLabel({ typeName: 'BIGINT', size: 19, digits: 0 }), 'BIGINT');
});

test('the schema picker reads the schemas without the saved schema', async () => {
  const seen = [];
  const c = connector({ ok: true, schemas: ['STUDIO_DEMO', 'GRP_A'] }, seen);
  assert.deepEqual(await c.listSchemas(conn({ schema: 'missing' })), ['STUDIO_DEMO', 'GRP_A']);
  assert.equal(seen[0].request.action, 'schemas');
  assert.equal(seen[0].request.conn.schema, '');
  assert.deepEqual(toTables({}), []);
});

// ------------------------------------------------------------ others

test('sameTarget, nameHint, the agent hint and repeated names', () => {
  assert.equal(sameTarget(conn(), conn({ host: 'KOGNITIO.example.com', username: 'other', schema: 'x' })), true);
  assert.equal(sameTarget(conn(), conn({ host: 'other' })), false);
  assert.equal(sameTarget(conn(), conn({ port: 6551 })), false);
  assert.equal(nameHint(conn()), 'kognitio.example.com');
  assert.match(agentHint(), /Kognitio/);
  assert.match(agentHint(), /LIMIT n or SELECT TOP n/);
  assert.match(agentHint(), /no OFFSET/);
  assert.match(agentHint(), /upper case/);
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

// The helper alone: a request with stdin held open until the answer.
const runReal = (request, driverJar = HELPER_JAR) => runHelper(java, driverJar, request, { timeoutMs: 30000 });

test('the real helper says when the driver jar does not hold the Kognitio driver', withJava, async () => {
  // The helper jar itself stands in for a wrong jar.
  const answer = await runReal({ action: 'test', conn: { host: '127.0.0.1', port: 1 } });
  assert.deepEqual(answer, { ok: false, error: 'The Kognitio JDBC driver (com.kognitio.jdbc.Driver) is not in the JDBC driver jar given' });
});

test('the real helper reads a PEM certificate into a trust store of its own, and wants a password for a JKS', withJava, async () => {
  // A stand-in driver that only reports the properties it was given: the
  // helper finds com.kognitio.jdbc.Driver by name.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kognitio-stub-'));
  const source = path.join(dir, 'src', 'com', 'kognitio', 'jdbc');
  fs.mkdirSync(source, { recursive: true });
  fs.writeFileSync(
    path.join(source, 'Driver.java'),
    `package com.kognitio.jdbc;
public class Driver implements java.sql.Driver {
  public java.sql.Connection connect(String url, java.util.Properties p) throws java.sql.SQLException {
    String store = p.getProperty("truststorepath");
    String seen = url + " enc=" + p.getProperty("requestencryption") + " store=" + (store == null ? null : new java.io.File(store).getName().startsWith("kognitio-trust-") + ":" + new java.io.File(store).exists()) + " pw=" + (p.getProperty("truststorepassword") != null);
    throw new java.sql.SQLException(seen, "08001");
  }
  public boolean acceptsURL(String url) { return true; }
  public java.sql.DriverPropertyInfo[] getPropertyInfo(String u, java.util.Properties p) { return new java.sql.DriverPropertyInfo[0]; }
  public int getMajorVersion() { return 1; }
  public int getMinorVersion() { return 0; }
  public boolean jdbcCompliant() { return false; }
  public java.util.logging.Logger getParentLogger() { return null; }
}
`,
  );
  const javac = process.env.JAVA_HOME ? path.join(process.env.JAVA_HOME, 'bin', 'javac') : 'javac';
  const built = spawnSync(javac, ['-d', path.join(dir, 'classes'), path.join(source, 'Driver.java')], { encoding: 'utf8' });
  if (built.status !== 0) return; // a runtime without javac: nothing more to check here
  const stub = path.join(dir, 'classes');
  // A self-signed certificate to read: made with the JDK's keytool.
  const keytool = process.env.JAVA_HOME ? path.join(process.env.JAVA_HOME, 'bin', 'keytool') : 'keytool';
  const store = path.join(dir, 'made.p12');
  const pem = path.join(dir, 'server.pem');
  const made = spawnSync(keytool, ['-genkeypair', '-alias', 's', '-keyalg', 'RSA', '-keysize', '2048', '-dname', 'CN=studio', '-validity', '2', '-storetype', 'PKCS12', '-keystore', store, '-storepass', 'stubpass'], { encoding: 'utf8' });
  assert.equal(made.status, 0, made.stderr);
  const exported = spawnSync(keytool, ['-exportcert', '-rfc', '-alias', 's', '-keystore', store, '-storepass', 'stubpass', '-file', pem], { encoding: 'utf8' });
  assert.equal(exported.status, 0, exported.stderr);
  const before = fs.readdirSync(os.tmpdir()).filter((name) => name.startsWith('kognitio-trust-')).length;
  const base = { host: 'h', port: 6550, user: 'SYS', password: 'x' };
  assert.deepEqual(await runReal({ action: 'test', conn: { ...base, trustStore: pem } }, stub), {
    ok: false,
    error: 'jdbc:kognitio://h:6550 enc=null store=true:true pw=true (SQLState 08001)',
  });
  assert.equal(fs.readdirSync(os.tmpdir()).filter((name) => name.startsWith('kognitio-trust-')).length, before, 'the trust store made for the run is deleted');
  assert.deepEqual(await runReal({ action: 'test', conn: { ...base, encryption: 'off', trustStore: pem } }, stub), {
    ok: false,
    error: 'jdbc:kognitio://h:6550 enc=false store=null pw=false (SQLState 08001)',
  });
  assert.match((await runReal({ action: 'test', conn: { ...base, trustStore: store } }, stub)).error, /needs its password \(Trust store password\)/);
  assert.match((await runReal({ action: 'test', conn: { ...base, trustStore: path.join(dir, 'none.pem') } }, stub)).error, /none\.pem does not exist/);
});
