// The main half: what Studio is given, the URL and its defaults, finding Java, the helper protocol
// (with a stand-in "java" that is a Node script), statements and the row
// cap, results, Stop, errors and the Data tree. The last tests run the real
// helper jar when a Java 11+ is on this computer, and are skipped otherwise.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const extension = require('../main.js');
const {
  descriptor,
  DEFAULT_PORTS,
  schemeOf,
  portOf,
  urlOf,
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
  messageOf,
  makeConnector,
  uniqueNames,
  sameTarget,
  nameHint,
  agentHint,
  HELPER_JARS,
  HELPER_CLASS,
  JAVA_OPTIONS,
  NO_JAVA,
  MAX_ROWS,
} = extension.internals;

const conn = (extra) => ({
  type: 'hsqldb',
  name: 'demo',
  protocol: 'hsql',
  host: 'hsqldb.example.com',
  port: 9001,
  database: 'demo',
  username: 'SA',
  password: 'secret',
  ...extra,
});

// A stand-in "java": a shell script that runs a Node program, which reads
// the request line and acts as `behaviour` says.
const fakeJava = (behaviour) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hsqldb-fake-java-'));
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

test('describes HyperSQL to Studio, without dbt, with LIMIT and upper-case folding', () => {
  assert.equal(descriptor.type, 'hsqldb');
  assert.equal(descriptor.displayName, 'HyperSQL (HSQLDB)');
  assert.deepEqual(descriptor.sql.rules, { quote: 'double', folding: 'upper', limit: 'limit' });
  assert.equal(descriptor.capabilities.dbt, false);
  assert.deepEqual(descriptor.aliases, ['hsqldb', 'hypersql', 'hsql']);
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
  assert.deepEqual(Object.keys(handlers), ['hsqldb:list-schemas']);
  const answer = await handlers['hsqldb:list-schemas']({}, {});
  assert.deepEqual(answer, { ok: false, error: 'Host is required' });
  assert.deepEqual(logged, ['HyperSQL (HSQLDB) connections are available']);
  extension.deactivate();
});

test('the helper jar and the HyperSQL jar are in the extension', () => {
  assert.equal(HELPER_CLASS, 'studio.hsqldb.HsqldbHelper');
  HELPER_JARS.forEach((jar) => assert.ok(fs.existsSync(jar), jar));
  assert.deepEqual(HELPER_JARS.map((jar) => path.basename(jar)), ['hsqldb-helper.jar', 'hsqldb-2.7.4.jar']);
  assert.ok(fs.existsSync(path.join(__dirname, '..', 'helper', 'src', 'studio', 'hsqldb', 'HsqldbHelper.java')));
  assert.ok(fs.existsSync(path.join(__dirname, '..', 'vendor', 'LICENSES.md')));
});

// --------------------------------------------------------- settings

test('modes, TLS, default ports and the URL', () => {
  assert.deepEqual(DEFAULT_PORTS, { hsql: 9001, hsqls: 554, http: 80, https: 443 });
  assert.equal(schemeOf({}), 'hsql');
  assert.equal(schemeOf({ protocol: 'HTTP' }), 'http');
  assert.equal(schemeOf({ protocol: 'http', tls: true }), 'https');
  assert.equal(schemeOf({ protocol: 'hsql', tls: true }), 'hsqls');
  assert.equal(schemeOf({ protocol: 'file' }), 'hsql');
  assert.equal(schemeOf({ tls: 'true' }), 'hsql');
  assert.equal(portOf({ protocol: 'http' }), 80);
  assert.equal(portOf({ protocol: 'http', tls: true, port: '' }), 443);
  assert.equal(portOf({ tls: true }), 554);
  assert.equal(portOf({ port: '9101' }), 9101);
  assert.equal(urlOf(conn()), 'jdbc:hsqldb:hsql://hsqldb.example.com:9001/demo');
  assert.equal(urlOf(conn({ protocol: 'http', port: '', database: '' })), 'jdbc:hsqldb:http://hsqldb.example.com:80');
  assert.equal(urlOf(conn({ host: '::1', tls: true, port: 9443 })), 'jdbc:hsqldb:hsqls://[::1]:9443/demo');
});

test('what the helper is told: the scheme, trimmed settings, SA by default, a timeout', () => {
  assert.deepEqual(toHelperConn(conn({ host: ' h ', port: '', schema: ' sales ', queryTimeout: '30' })), {
    protocol: 'hsql',
    host: 'h',
    port: 9001,
    database: 'demo',
    user: 'SA',
    password: 'secret',
    schema: 'sales',
    queryTimeout: 30,
  });
  assert.equal(toHelperConn(conn({ username: ' ' })).user, 'SA');
  assert.equal(toHelperConn(conn({ protocol: 'http', tls: true, port: undefined })).protocol, 'https');
  assert.equal(toHelperConn(conn({ protocol: 'http', tls: true, port: undefined })).port, 443);
  assert.equal(toHelperConn(conn({ queryTimeout: -3 })).queryTimeout, 0);
  assert.equal(toHelperConn(conn({ password: undefined })).password, '');
});

test('validate: host, mode, port, database alias and the timeout', async () => {
  await validate(conn());
  await validate(conn({ database: '' }));
  await validate(conn({ protocol: 'http', tls: true }));
  await assert.rejects(validate(conn({ host: '' })), /Host is required/);
  await assert.rejects(validate(conn({ host: 'http://h/x' })), /no URL/);
  await assert.rejects(validate(conn({ protocol: 'mem' })), /Mode must be hsql/);
  await assert.rejects(validate(conn({ port: 'x' })), /Port must be/);
  await assert.rejects(validate(conn({ port: 70000 })), /Port must be/);
  await assert.rejects(validate(conn({ database: 'demo;ifexists=true' })), /no JDBC URL, path or ;properties/);
  await assert.rejects(validate(conn({ database: 'jdbc:hsqldb:hsql://h/demo' })), /no JDBC URL/);
  await assert.rejects(validate(conn({ database: 'file:/data/demo' })), /no JDBC URL, path/);
  await assert.rejects(validate(conn({ database: 'a b' })), /no JDBC URL/);
  await assert.rejects(validate(conn({ queryTimeout: '1.5' })), /whole number of seconds/);
  await validate(conn({ queryTimeout: '' }));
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
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'hsqldb-jdk-'));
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

test('runHelper: one request line in, one answer line out, with the class path', posixOnly, async () => {
  const fake = fakeJava(`process.stdout.write(JSON.stringify({ ok: true, echo: first.action }) + '\\n');`);
  const answer = await runHelper(fake.java, { action: 'test', conn: { host: 'h' } });
  assert.deepEqual(answer, { ok: true, echo: 'test' });
  assert.deepEqual(JSON.parse(fake.read('request.json')), { action: 'test', conn: { host: 'h' } });
  const args = JSON.parse(fake.read('args.json'));
  assert.deepEqual(args.slice(0, JAVA_OPTIONS.length), JAVA_OPTIONS);
  assert.equal(args[JAVA_OPTIONS.length], '-cp');
  assert.equal(args[JAVA_OPTIONS.length + 1], HELPER_JARS.join(path.delimiter));
  assert.equal(args[JAVA_OPTIONS.length + 2], HELPER_CLASS);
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

test('runHelper: an exit without an answer shows stderr without Java\'s notices; a timeout', posixOnly, async () => {
  const crash = fakeJava(`process.stderr.write('Picked up JAVA_TOOL_OPTIONS: -Dx\\nError: Could not find or load main class\\n'); process.exit(1);`);
  await assert.rejects(runHelper(crash.java, { action: 'test' }), (error) => {
    assert.match(error.message, /ended without an answer \(exit code 1\):\nError: Could not find or load main class$/);
    return true;
  });
  const garbage = fakeJava(`process.stdout.write('hello\\n');`);
  await assert.rejects(runHelper(garbage.java, { action: 'test' }), /not JSON: hello/);
  const slow = fakeJava('/* never answers */');
  await assert.rejects(runHelper(slow.java, { action: 'test' }, { timeoutMs: 300 }), /did not answer within 0 seconds/);
  await assert.rejects(runHelper('/nowhere/java', { action: 'test' }), /Could not start Java \(\/nowhere\/java\)/);
});

// ------------------------------------------------ statements and row cap

test('statements split at semicolons outside strings, names and comments', () => {
  assert.deepEqual(splitStatements("INSERT INTO t VALUES ('a;b'); SELECT \"x;y\" FROM t -- c;d\n;"), [
    "INSERT INTO t VALUES ('a;b')",
    'SELECT "x;y" FROM t -- c;d',
  ]);
  assert.deepEqual(splitStatements("/* a; */ VALUES (1);; -- only a comment;\n"), ['/* a; */ VALUES (1)']);
  assert.deepEqual(splitStatements("VALUES ('it''s; fine')"), ["VALUES ('it''s; fine')"]);
  assert.deepEqual(splitStatements(''), []);
});

test("notebook cells: Studio's row-cap wrapper stays (HyperSQL has LIMIT), without a trailing semicolon", () => {
  assert.equal(
    studioPaging('SELECT * FROM (\nSELECT * FROM FLIGHTS ORDER BY DEPARTS -- latest\n) AS rs_result LIMIT 500'),
    'SELECT * FROM (\nSELECT * FROM FLIGHTS ORDER BY DEPARTS -- latest\n) AS rs_result LIMIT 500',
  );
  assert.equal(
    studioPaging('SELECT * FROM (\nSELECT * FROM FLIGHTS LIMIT 3;  \n) AS rs_result LIMIT 10'),
    'SELECT * FROM (\nSELECT * FROM FLIGHTS LIMIT 3\n) AS rs_result LIMIT 10',
  );
  assert.equal(studioPaging('SELECT 1 FROM T;'), 'SELECT 1 FROM T;');
  assert.equal(studioPaging(undefined), undefined);
});

// ------------------------------------------------------- the connector

const connector = (answers, seen = []) =>
  makeConnector({
    resolveJava: async () => ({ java: '/jdk/bin/java', version: 21 }),
    runHelper: async (java, request, options) => {
      seen.push({ java, request, options });
      const answer = typeof answers === 'function' ? answers(request, options) : answers;
      return answer;
    },
  });

test('a query: statements, the row cap, rows as objects with their JDBC types', async () => {
  const seen = [];
  const c = connector(
    {
      ok: true,
      fields: [{ name: 'FLIGHT_ID', type: 4 }, { name: 'FARE', type: 3 }, { name: 'FARE', type: 3 }],
      rows: [[1, '329.00', '1.00'], [2, '149.50', null]],
      rowCount: 2,
    },
    seen,
  );
  const ctx = { onCancelable: () => {} };
  const result = await c.query(conn({ schema: 'STUDIO_DEMO' }), 'SELECT * FROM (\nSELECT FLIGHT_ID, FARE, FARE FROM FLIGHTS;\n) AS rs_result LIMIT 2', ctx);
  assert.deepEqual(result, {
    success: true,
    data: [{ FLIGHT_ID: 1, FARE: '329.00', FARE_2: '1.00' }, { FLIGHT_ID: 2, FARE: '149.50', FARE_2: null }],
    fields: [{ name: 'FLIGHT_ID', type: 4 }, { name: 'FARE', type: 3 }, { name: 'FARE_2', type: 3 }],
    rowCount: 2,
  });
  assert.equal(seen[0].java, '/jdk/bin/java');
  assert.deepEqual(seen[0].request.statements, ['SELECT * FROM (\nSELECT FLIGHT_ID, FARE, FARE FROM FLIGHTS\n) AS rs_result LIMIT 2']);
  assert.equal(seen[0].request.maxRows, MAX_ROWS);
  assert.equal(seen[0].request.conn.schema, 'STUDIO_DEMO');
  assert.equal(seen[0].request.conn.protocol, 'hsql');
  assert.equal(seen[0].options.onCancelable, ctx.onCancelable);
});

test('a statement without rows gives its update count; an empty run asks nothing', async () => {
  const seen = [];
  const c = connector({ ok: true, fields: [], rows: [], rowCount: 3 }, seen);
  assert.deepEqual(await c.query(conn(), 'DELETE FROM T; ', {}), { success: true, data: [], fields: [], rowCount: 3 });
  assert.deepEqual(seen[0].request.statements, ['DELETE FROM T']);
  assert.deepEqual(await c.query(conn(), ' -- nothing\n', {}), { success: true, data: [], fields: [], rowCount: 0 });
  assert.equal(seen.length, 1);
});

test("errors: HyperSQL's message with hints for quoted names, SHOW and the query timeout; Stop as is", async () => {
  const c = connector((request) => ({
    ok: false,
    error: /WAIT/.test(request.statements[0])
      ? 'Query cancelled'
      : /SLOW/.test(request.statements[0])
        ? 'statement execution aborted: timeout reached (SQLState 40502)'
        : /SHOW/.test(request.statements[0])
          ? 'unexpected token: SHOW (SQLState 42581)'
          : 'user lacks privilege or object not found: flights (SQLState 42501)',
  }));
  assert.match((await c.query(conn(), 'SELECT * FROM "flights"', {})).error, /42501\)\nUnquoted names fold to upper case/);
  assert.doesNotMatch((await c.query(conn(), 'SELECT * FROM flights', {})).error, /Unquoted/);
  assert.match((await c.query(conn(), 'SHOW TABLES', {})).error, /HyperSQL has no SHOW/);
  assert.match((await c.query(conn({ queryTimeout: 5 }), 'SELECT SLOW', {})).error, /query timeout \(5 s\) ended it/);
  assert.doesNotMatch((await c.query(conn(), 'SELECT SLOW', {})).error, /query timeout/);
  assert.deepEqual(await c.query(conn(), 'WAIT', {}), { success: false, error: 'Query cancelled' });
});

test('Test Connection: validates, signs in through the helper, explains failures', async () => {
  const seen = [];
  assert.equal(await connector({ ok: true, server: 'HSQL Database Engine 2.7.4' }, seen).test(conn()), true);
  assert.equal(seen[0].request.action, 'test');
  assert.equal(seen[0].options.timeoutMs, 60000);
  await assert.rejects(connector({ ok: true }).test(conn({ host: '' })), /Host is required/);
  const fails = async (error, pattern) => assert.rejects(connector({ ok: false, error }).test(conn()), pattern);
  await fails('java.net.ConnectException: Connection refused (SQLState 08001)', /Connection refused.*\nIs the HyperSQL server running/s);
  await fails('General error: database alias does not exist (SQLState S1000)', /alias does not exist.*\nCheck the database alias/s);
  await fails('invalid authorization specification: SA (SQLState 28000)', /28000\)\nCheck the user and password\. A new HyperSQL database has the user SA/);
  await fails(
    'connection exception: connection failure: org.hsqldb.HsqlException: java.io.EOFException (SQLState 08006)',
    /EOFException.*\nThe server did not answer in the chosen mode/s,
  );
  await fails(
    'connection exception: connection failure: java.net.SocketException: Unexpected end of file from server (SQLState 08006)',
    /\nThe server did not answer in the chosen mode: a HyperSQL Server takes Mode HSQL, a WebServer takes Mode HTTP/,
  );
  await fails(
    'connection exception: connection failure: java.lang.OutOfMemoryError: Java heap space (SQLState 08006)',
    /\nThe server did not answer in the chosen mode/,
  );
  await fails('javax.net.ssl.SSLHandshakeException: Remote host terminated the handshake (SQLState 08001)', /chosen mode.*TLS ticked/s);
  await fails('sun.security.validator.ValidatorException: PKIX path building failed', /trust store \(cacerts\)/);
  const noJava = makeConnector({ resolveJava: async () => { throw new Error(NO_JAVA); }, runHelper: async () => ({ ok: true }) });
  await assert.rejects(noJava.test(conn()), /No Java 11 or later was found/);
  assert.match((await noJava.query(conn(), 'VALUES (1)', {})).error, /No Java 11 or later was found/);
});

test('the Data tree: schemas, tables and views, declared types, keys and foreign keys', async () => {
  const c = connector({
    ok: true,
    tables: [
      {
        schema: 'STUDIO_DEMO',
        name: 'FLIGHTS',
        type: 'BASE TABLE',
        columns: [
          { name: 'CARRIER', typeName: 'VARCHAR(3)', dataType: 'CHARACTER VARYING', size: 3, position: 2, nullable: false },
          { name: 'FLIGHT_ID', typeName: 'INTEGER', dataType: 'INTEGER', size: 32, precision: 32, digits: 0, position: 1, nullable: false, autoincrement: true },
          { name: 'FARE', typeName: 'DECIMAL(8,2)', dataType: 'DECIMAL', size: 8, precision: 8, digits: 2, position: 3, nullable: true },
          { name: 'TAGS', typeName: 'VARCHAR(10) ARRAY', dataType: 'ARRAY', position: 4, nullable: true },
        ],
      },
      {
        schema: 'STUDIO_DEMO',
        name: 'CARRIERS',
        type: 'BASE TABLE',
        columns: [{ name: 'CARRIER', typeName: 'VARCHAR(3)', dataType: 'CHARACTER VARYING', size: 3, position: 1, nullable: false }],
      },
      { schema: 'PUBLIC', name: 'DELAYED', type: 'VIEW', columns: [{ name: 'CARRIER', dataType: 'CHARACTER VARYING', position: 1, nullable: true }] },
    ],
    primaryKeys: [
      { schema: 'STUDIO_DEMO', table: 'FLIGHTS', column: 'FLIGHT_ID', seq: 1 },
      { schema: 'STUDIO_DEMO', table: 'CARRIERS', column: 'CARRIER', seq: 1 },
    ],
    foreignKeys: [
      { schema: 'STUDIO_DEMO', table: 'FLIGHTS', column: 'CARRIER', seq: 1, name: 'SYS_FK_10106', refSchema: 'STUDIO_DEMO', refTable: 'CARRIERS', refColumn: 'CARRIER' },
    ],
  });
  const { tables } = await c.extractSchema(conn());
  assert.deepEqual(tables.map((t) => `${t.schema}.${t.name}:${t.type}`), ['STUDIO_DEMO.FLIGHTS:TABLE', 'STUDIO_DEMO.CARRIERS:TABLE', 'PUBLIC.DELAYED:VIEW']);
  const flights = tables[0];
  assert.deepEqual(flights.columns.map((col) => col.name), ['FLIGHT_ID', 'CARRIER', 'FARE', 'TAGS']);
  assert.equal(flights.columns[0].primaryKey, true);
  assert.equal(flights.columns[0].primaryKeySequenceId, 1);
  assert.equal(flights.columns[0].autoincrement, true);
  assert.equal(flights.columns[0].nullable, false);
  assert.deepEqual(flights.columns[1].foreignKeys, [{ name: 'SYS_FK_10106', schema: 'STUDIO_DEMO', tableName: 'CARRIERS', columnName: 'CARRIER', keySeq: 1 }]);
  assert.deepEqual(flights.columns.map((col) => [col.typeName, col.precision, col.scale]), [
    ['INTEGER', 0, 0],
    ['VARCHAR(3)', 0, 0],
    ['DECIMAL(8,2)', 8, 2],
    ['VARCHAR(10) ARRAY', 0, 0],
  ]);
  assert.equal(flights.columns[3].nullable, true);
  assert.equal(tables[2].columns[0].typeName, 'CHARACTER VARYING');
  await assert.rejects(
    connector({ ok: false, error: 'invalid authorization specification: SA (SQLState 28000)' }).extractSchema(conn()),
    /Check the user and password/,
  );
});

test('type labels: the declared type, else the data type', () => {
  assert.equal(typeLabel({ typeName: 'TIMESTAMP(0)', dataType: 'TIMESTAMP' }), 'TIMESTAMP(0)');
  assert.equal(typeLabel({ typeName: ' CLOB(1G) ' }), 'CLOB(1G)');
  assert.equal(typeLabel({ dataType: 'UUID' }), 'UUID');
  assert.equal(typeLabel({}), '');
});

test('the schema picker reads the schemas without the saved schema', async () => {
  const seen = [];
  const c = connector({ ok: true, schemas: ['PUBLIC', 'STUDIO_DEMO'] }, seen);
  assert.deepEqual(await c.listSchemas(conn({ schema: 'MISSING' })), ['PUBLIC', 'STUDIO_DEMO']);
  assert.equal(seen[0].request.action, 'schemas');
  assert.equal(seen[0].request.conn.schema, '');
  await assert.rejects(c.listSchemas(conn({ database: 'x;y' })), /no JDBC URL/);
  assert.deepEqual(toTables({}), []);
});

// ------------------------------------------------------------ others

test('sameTarget, nameHint, the agent hint and repeated names', () => {
  assert.equal(sameTarget(conn(), conn({ host: 'HSQLDB.example.com', username: 'other', database: 'DEMO' })), true);
  assert.equal(sameTarget(conn(), conn({ database: 'other' })), false);
  assert.equal(sameTarget(conn(), conn({ protocol: 'http' })), false);
  assert.equal(sameTarget(conn({ port: '' }), conn({ port: 9001 })), true);
  assert.equal(nameHint(conn()), 'demo');
  assert.equal(nameHint(conn({ database: '' })), 'hsqldb.example.com');
  assert.match(agentHint(), /HyperSQL \(HSQLDB\)/);
  assert.match(agentHint(), /LIMIT n OFFSET m/);
  assert.match(agentHint(), /UPPER case/);
  assert.match(agentHint(), /INFORMATION_SCHEMA/);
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

test('the real helper answers a refused port, and refuses a database path or an unknown protocol', withJava, async () => {
  const refused = await runHelper(java, { action: 'test', conn: { host: '127.0.0.1', port: 1, database: 'x' } }, { timeoutMs: 30000 });
  assert.equal(refused.ok, false);
  assert.match(refused.error, /Connection refused \(SQLState 08001\)/);
  const file = await runHelper(java, { action: 'test', conn: { host: '127.0.0.1', port: 1, database: 'file:/tmp/x' } }, { timeoutMs: 30000 });
  assert.deepEqual(file, { ok: false, error: 'The host and the database alias are names only: no URL, path or ;properties' });
  const mem = await runHelper(java, { action: 'test', conn: { protocol: 'mem', host: 'x' } }, { timeoutMs: 30000 });
  assert.deepEqual(mem, { ok: false, error: 'Unknown protocol mem (hsql, hsqls, http or https)' });
});
