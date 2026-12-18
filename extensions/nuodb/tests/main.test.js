// The main half: what Studio is given, finding Java, the helper protocol
// (with a stand-in "java" that is a Node script), statements and the row
// cap, results, Stop, errors and the Data tree. The last tests run the real
// helper jar with the bundled NuoDB driver when a Java 11+ is on this
// computer, and are skipped otherwise.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const net = require('node:net');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const extension = require('../main.js');
const {
  descriptor,
  parseProperties,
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
  type: 'nuodb',
  name: 'demo',
  host: 'nuodb.example.com',
  port: 48004,
  database: 'demo',
  username: 'dba',
  password: 'secret',
  ...extra,
});

// A stand-in "java": a shell script that runs a Node program, which reads
// the request line and acts as `behaviour` says.
const fakeJava = (behaviour) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nuodb-fake-java-'));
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

test('describes NuoDB to Studio, without dbt, with LIMIT and upper-case folding', () => {
  assert.equal(descriptor.type, 'nuodb');
  assert.equal(descriptor.displayName, 'NuoDB');
  assert.deepEqual(descriptor.sql.rules, { quote: 'double', folding: 'upper', limit: 'limit' });
  assert.equal(descriptor.capabilities.dbt, false);
  assert.deepEqual(descriptor.aliases, ['nuodb', 'nuo']);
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
  assert.deepEqual(Object.keys(handlers), ['nuodb:list-schemas']);
  const answer = await handlers['nuodb:list-schemas']({}, {});
  assert.deepEqual(answer, { ok: false, error: 'Host is required' });
  assert.deepEqual(logged, ['NuoDB connections are available']);
  extension.deactivate();
});

test('the helper jar and the NuoDB driver are in the extension', () => {
  assert.equal(HELPER_CLASS, 'studio.nuodb.NuoDBHelper');
  HELPER_JARS.forEach((jar) => assert.ok(fs.existsSync(jar), jar));
  assert.deepEqual(HELPER_JARS.map((jar) => path.basename(jar)), ['nuodb-helper.jar', 'nuodb-jdbc-24.3.2.jar']);
  assert.ok(fs.existsSync(path.join(__dirname, '..', 'helper', 'src', 'studio', 'nuodb', 'NuoDBHelper.java')));
  assert.ok(fs.existsSync(path.join(__dirname, '..', 'vendor', 'LICENSES.md')));
});

// --------------------------------------------------------- settings

test('connection properties: KEY=VALUE pairs separated by ; or new lines', () => {
  assert.deepEqual(parseProperties(''), {});
  assert.deepEqual(parseProperties(undefined), {});
  assert.deepEqual(parseProperties(' trustStore=/x/ca.jks ; verifyHostname=false;\nTimeZone = UTC '), {
    trustStore: '/x/ca.jks',
    verifyHostname: 'false',
    TimeZone: 'UTC',
  });
  assert.deepEqual(parseProperties('a=b=c'), { a: 'b=c' });
  assert.throws(() => parseProperties('trustStore'), /"trustStore" has no "="/);
  assert.throws(() => parseProperties('=x'), /has no "="/);
});

test('what the helper is told: trimmed settings, direct off unless ticked, extra properties, a timeout', () => {
  assert.deepEqual(
    toHelperConn(conn({ host: ' h ', port: '', schema: ' sales ', queryTimeout: '30', properties: 'TimeZone=UTC; USER=x; Password=y; direct=true' })),
    {
      host: 'h',
      port: 48004,
      database: 'demo',
      user: 'dba',
      password: 'secret',
      schema: 'sales',
      direct: false,
      properties: { TimeZone: 'UTC' },
      queryTimeout: 30,
    },
  );
  assert.equal(toHelperConn(conn({ direct: true })).direct, true);
  assert.equal(toHelperConn(conn({ direct: 'true' })).direct, false);
  assert.equal(toHelperConn(conn({ queryTimeout: -3 })).queryTimeout, 0);
});

test('validate: host, port, database name, properties and the timeout', async () => {
  await validate(conn());
  await assert.rejects(validate(conn({ host: '' })), /Host is required/);
  await assert.rejects(validate(conn({ port: 'x' })), /Port must be/);
  await assert.rejects(validate(conn({ port: 70000 })), /Port must be/);
  await assert.rejects(validate(conn({ database: ' ' })), /Database is required/);
  await assert.rejects(validate(conn({ database: 'demo?schema=x' })), /database name only/);
  await assert.rejects(validate(conn({ database: 'jdbc:com.nuodb://h/demo' })), /no JDBC URL/);
  await assert.rejects(validate(conn({ database: 'demo@h' })), /database name only/);
  await assert.rejects(validate(conn({ properties: 'nonsense' })), /has no "="/);
  await assert.rejects(validate(conn({ queryTimeout: '1.5' })), /whole number of seconds/);
  await validate(conn({ queryTimeout: '', properties: 'TimeZone=UTC' }));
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
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'nuodb-jdk-'));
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
  assert.deepEqual(splitStatements('/* a; */ SELECT 1 FROM DUAL;; -- only a comment;\n'), ['/* a; */ SELECT 1 FROM DUAL']);
  assert.deepEqual(splitStatements("SELECT 'it''s; fine' FROM DUAL"), ["SELECT 'it''s; fine' FROM DUAL"]);
  assert.deepEqual(splitStatements('SELECT `a;b` FROM t'), ['SELECT `a;b` FROM t']);
  assert.deepEqual(splitStatements(''), []);
});

test('notebook cells: the row cap wrapper is taken off and becomes the row limit', () => {
  assert.deepEqual(studioPaging('SELECT * FROM (\nSELECT * FROM FLIGHTS ORDER BY DEPARTS -- latest\n) AS rs_result LIMIT 500'), {
    sql: 'SELECT * FROM FLIGHTS ORDER BY DEPARTS -- latest',
    maxRows: 500,
  });
  assert.deepEqual(studioPaging('SELECT * FROM (\nSELECT * FROM FLIGHTS LIMIT 3 OFFSET 2;\n) AS rs_result LIMIT 10'), {
    sql: 'SELECT * FROM FLIGHTS LIMIT 3 OFFSET 2',
    maxRows: 10,
  });
  assert.deepEqual(studioPaging('SELECT * FROM (\nSELECT * FROM T\n) AS rs_result LIMIT 50000'), { sql: 'SELECT * FROM T', maxRows: MAX_ROWS });
  assert.deepEqual(studioPaging('SELECT 1 FROM T'), { sql: 'SELECT 1 FROM T', maxRows: MAX_ROWS });
  assert.deepEqual(studioPaging(undefined), { sql: undefined, maxRows: MAX_ROWS });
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
      fields: [{ name: 'ID', type: 4 }, { name: 'FARE', type: 3 }, { name: 'FARE', type: 3 }],
      rows: [[1, '329.00', '1.00'], [2, '149.50', null]],
      rowCount: 2,
    },
    seen,
  );
  const ctx = { onCancelable: () => {} };
  const result = await c.query(conn({ schema: 'SALES' }), 'SELECT * FROM (\nSELECT ID, FARE, FARE FROM FLIGHTS ORDER BY ID\n) AS rs_result LIMIT 2', ctx);
  assert.deepEqual(result, {
    success: true,
    data: [{ ID: 1, FARE: '329.00', FARE_2: '1.00' }, { ID: 2, FARE: '149.50', FARE_2: null }],
    fields: [{ name: 'ID', type: 4 }, { name: 'FARE', type: 3 }, { name: 'FARE_2', type: 3 }],
    rowCount: 2,
  });
  assert.equal(seen[0].java, '/jdk/bin/java');
  assert.deepEqual(seen[0].request.statements, ['SELECT ID, FARE, FARE FROM FLIGHTS ORDER BY ID']);
  assert.equal(seen[0].request.maxRows, 2);
  assert.equal(seen[0].request.conn.schema, 'SALES');
  assert.equal(seen[0].options.onCancelable, ctx.onCancelable);
  await c.query(conn(), 'SELECT 1 FROM DUAL', {});
  assert.equal(seen[1].request.maxRows, MAX_ROWS);
});

test('a statement without rows gives its update count; an empty run asks nothing', async () => {
  const seen = [];
  const c = connector({ ok: true, fields: [], rows: [], rowCount: 3 }, seen);
  assert.deepEqual(await c.query(conn(), 'DELETE FROM T; ', {}), { success: true, data: [], fields: [], rowCount: 3 });
  assert.deepEqual(seen[0].request.statements, ['DELETE FROM T']);
  assert.deepEqual(await c.query(conn(), ' -- nothing\n', {}), { success: true, data: [], fields: [], rowCount: 0 });
  assert.equal(seen.length, 1);
  assert.match((await c.query(conn({ properties: 'bad' }), 'SELECT 1 FROM DUAL', {})).error, /has no "="/);
});

test("errors: NuoDB's message with hints for TOP and the query timeout; Stop as is", async () => {
  const c = connector((request) => ({
    ok: false,
    error: /WAIT/.test(request.statements[0])
      ? 'Query cancelled'
      : /SLOW/.test(request.statements[0])
        ? 'Query canceled (SQLState HY008)'
        : 'syntax error on line 1\nSELECT TOP 3 * FROM T\n           ^ expected FROM got 3 (SQLState 42000)',
  }));
  const top = await c.query(conn(), 'SELECT TOP 3 * FROM T', {});
  assert.equal(top.success, false);
  assert.match(top.error, /42000\)\nNuoDB has no TOP: use LIMIT n/);
  assert.match((await c.query(conn({ queryTimeout: 5 }), 'SELECT SLOW', {})).error, /query timeout \(5 s\) ended it/);
  assert.doesNotMatch((await c.query(conn(), 'SELECT SLOW', {})).error, /query timeout/);
  assert.deepEqual(await c.query(conn(), 'WAIT', {}), { success: false, error: 'Query cancelled' });
});

// The connection messages below are the ones NuoDB's JDBC driver 24.3.2
// gave against a real NuoDB 8.0.2 admin process (the TE one is made up).
test('Test Connection: validates, signs in through the helper, explains failures', async () => {
  const seen = [];
  assert.equal(await connector({ ok: true, server: 'NuoDB 8.0.2' }, seen).test(conn()), true);
  assert.equal(seen[0].request.action, 'test');
  assert.equal(seen[0].options.timeoutMs, 60000);
  await assert.rejects(connector({ ok: true }).test(conn({ host: '' })), /Host is required/);
  await assert.rejects(
    connector({ ok: false, error: 'Could not connect to any host [127.0.0.1:1]. Errors are [java.io.IOException: Connection refused, /127.0.0.1:1] (SQLState 08S01)' }).test(conn()),
    /Connection refused.*\nIs NuoDB's admin process \(nuoadmin\) running/s,
  );
  await assert.rejects(
    connector({ ok: false, error: 'Could not connect to any host [h:48006]. Errors are [java.io.IOException: Connection refused] (SQLState 08S01)' }).test(conn({ direct: true })),
    /\nIs the transaction engine running/,
  );
  await assert.rejects(
    connector({ ok: false, error: 'Could not connect to any host [127.0.0.1:38004]. Errors are [Connection failed: No suitable transaction engine found for database=demo] (SQLState 08S01)' }).test(conn()),
    /No suitable transaction engine.*\nThe admin process answered, but the database has no running transaction engine/s,
  );
  await assert.rejects(
    connector({ ok: false, error: 'Could not connect to any host [127.0.0.1:38004]. Errors are [Expected int type on message 3, but actual is 8] (SQLState 08S01)' }).test(conn({ direct: true })),
    /\nWith "Connect directly to a transaction engine" on, the port is the engine's \(48006 by default\)/,
  );
  await assert.rejects(
    connector({ ok: false, error: 'Could not connect to any host [te1:48006]. Errors are [java.net.UnknownHostException: te1] (SQLState 08S01)' }).test(conn()),
    /UnknownHostException: te1.*\nThe admin process sent Studio to a transaction engine address/s,
  );
  const noJava = makeConnector({ resolveJava: async () => { throw new Error(NO_JAVA); }, runHelper: async () => ({ ok: true }) });
  await assert.rejects(noJava.test(conn()), /No Java 11 or later was found/);
  assert.match((await noJava.query(conn(), 'SELECT 1 FROM DUAL', {})).error, /No Java 11 or later was found/);
});

test('the Data tree: schemas, tables and views, labels, keys and foreign keys', async () => {
  const c = connector({
    ok: true,
    tables: [
      {
        schema: 'SHOP',
        name: 'LINES',
        type: 'TABLE',
        columns: [
          { name: 'ORDER_ID', typeName: 'bigint', size: 19, digits: 0, position: 2, nullable: true, autoincrement: false },
          { name: 'LINE_ID', typeName: 'bigint', size: 19, digits: 0, position: 1, nullable: false, autoincrement: true },
        ],
      },
      {
        schema: 'SHOP',
        name: 'ORDERS',
        type: 'TABLE',
        columns: [
          { name: 'ID', typeName: 'bigint', size: 19, digits: 0, position: 1, nullable: false },
          { name: 'AMOUNT', typeName: 'decimal', size: 10, digits: 2, position: 2, nullable: true },
          { name: 'NOTE', typeName: 'string', size: 0, position: 3, nullable: true },
        ],
      },
      { schema: 'SALES', name: 'TOTALS', type: 'VIEW', columns: [{ name: 'CUSTOMER', typeName: 'varchar', size: 40, position: 1, nullable: true }] },
    ],
    primaryKeys: [
      { schema: 'SHOP', table: 'LINES', column: 'LINE_ID', seq: 1 },
      { schema: 'SHOP', table: 'ORDERS', column: 'ID', seq: 1 },
    ],
    foreignKeys: [{ schema: 'SHOP', table: 'LINES', column: 'ORDER_ID', seq: 1, name: 'LINES_FK', refSchema: 'SHOP', refTable: 'ORDERS', refColumn: 'ID' }],
  });
  const { tables } = await c.extractSchema(conn());
  assert.deepEqual(tables.map((t) => `${t.schema}.${t.name}:${t.type}`), ['SHOP.LINES:TABLE', 'SHOP.ORDERS:TABLE', 'SALES.TOTALS:VIEW']);
  const lines = tables[0];
  assert.deepEqual(lines.columns.map((col) => col.name), ['LINE_ID', 'ORDER_ID']);
  assert.equal(lines.columns[0].primaryKey, true);
  assert.equal(lines.columns[0].autoincrement, true);
  assert.equal(lines.columns[0].nullable, false);
  assert.deepEqual(lines.columns[1].foreignKeys, [{ name: 'LINES_FK', schema: 'SHOP', tableName: 'ORDERS', columnName: 'ID', keySeq: 1 }]);
  assert.deepEqual(tables[1].columns.map((col) => [col.typeName, col.precision, col.scale]), [['bigint', 0, 0], ['decimal(10,2)', 10, 2], ['string', 0, 0]]);
  assert.equal(tables[2].columns[0].typeName, 'varchar(40)');
  await assert.rejects(connector({ ok: false, error: 'can\'t find schema "NOPE"' }).extractSchema(conn()), /NOPE/);
});

test('type labels', () => {
  assert.equal(typeLabel({ typeName: 'char', size: 3 }), 'char(3)');
  assert.equal(typeLabel({ typeName: 'VARBINARY', size: 16 }), 'VARBINARY(16)');
  assert.equal(typeLabel({ typeName: 'NUMERIC', size: 10, digits: null }), 'NUMERIC(10,0)');
  assert.equal(typeLabel({ typeName: 'timestamp', size: 29 }), 'timestamp');
  assert.equal(typeLabel({ typeName: 'clob', size: 2147483647 }), 'clob');
  assert.equal(typeLabel({}), '');
});

test('the schema picker reads the schemas without the saved schema', async () => {
  const seen = [];
  const c = connector({ ok: true, schemas: ['SALES', 'USER'] }, seen);
  assert.deepEqual(await c.listSchemas(conn({ schema: 'MISSING' })), ['SALES', 'USER']);
  assert.equal(seen[0].request.action, 'schemas');
  assert.equal(seen[0].request.conn.schema, '');
  await assert.rejects(c.listSchemas(conn({ database: '' })), /Database is required/);
  assert.deepEqual(toTables({}), []);
});

// ------------------------------------------------------------ others

test('sameTarget, nameHint, the agent hint and repeated names', () => {
  assert.equal(sameTarget(conn(), conn({ host: 'NUODB.example.com', database: 'DEMO', username: 'other' })), true);
  assert.equal(sameTarget(conn(), conn({ database: 'other' })), false);
  assert.equal(sameTarget(conn(), conn({ port: 48006 })), false);
  assert.equal(nameHint(conn()), 'demo');
  assert.equal(nameHint(conn({ database: '' })), 'nuodb.example.com');
  assert.match(agentHint(), /NuoDB/);
  assert.match(agentHint(), /LIMIT n OFFSET m/);
  assert.match(agentHint(), /UPPER case/);
  assert.match(agentHint(), /SYSTEM\.TABLES/);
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

test('the real helper loads the bundled driver: a refused port, no database, an unknown action', withJava, async () => {
  const refused = await runHelper(java, { action: 'test', conn: { host: '127.0.0.1', port: 1, database: 'demo', user: 'dba' } }, { timeoutMs: 30000 });
  assert.equal(refused.ok, false);
  assert.match(refused.error, /Could not connect to any host \[127\.0\.0\.1:1\].*Connection refused.*\(SQLState 08S01\)/);
  const missing = await runHelper(java, { action: 'test', conn: { host: '127.0.0.1', port: 1 } }, { timeoutMs: 30000 });
  assert.deepEqual(missing, { ok: false, error: 'No database name was given' });
  const unknown = await runHelper(java, { action: 'nothing', conn: { host: '127.0.0.1', port: 1, database: 'demo' } }, { timeoutMs: 30000 });
  assert.equal(unknown.ok, false);
});

test('the real helper: Stop before an answer says "Query cancelled" and the helper ends', withJava, async () => {
  // A local port that takes the connection and never answers: the sign-in
  // waits until Stop.
  const sockets = [];
  const silent = net.createServer((socket) => sockets.push(socket));
  await new Promise((resolve) => silent.listen(0, '127.0.0.1', resolve));
  let cancel = null;
  try {
    const running = runHelper(
      java,
      { action: 'test', conn: { host: '127.0.0.1', port: silent.address().port, database: 'demo' } },
      { onCancelable: (fn) => (cancel = fn), killAfterMs: 3000 },
    );
    for (let i = 0; i < 100 && !sockets.length; i += 1) await wait(50);
    assert.ok(sockets.length > 0, 'the driver did not connect');
    cancel();
    assert.deepEqual(await running, { ok: false, error: 'Query cancelled' });
  } finally {
    sockets.forEach((socket) => socket.destroy());
    silent.close();
  }
});
