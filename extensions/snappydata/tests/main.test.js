// The main half: what Studio is given, finding Java, the helper protocol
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
  CLIENT_JARS,
  JAVA_OPTIONS,
  NO_JAVA,
  MAX_ROWS,
} = extension.internals;

const conn = (extra) => ({
  type: 'snappydata',
  name: 'cluster',
  host: 'snappy.example.com',
  port: 1527,
  username: 'app',
  password: 'secret',
  ...extra,
});

// A stand-in "java": a shell script that runs a Node program, which reads
// the request line and acts as `behaviour` says.
const fakeJava = (behaviour) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'snappydata-fake-java-'));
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

test('describes SnappyData to Studio, without dbt, with LIMIT and upper-case folding', () => {
  assert.equal(descriptor.type, 'snappydata');
  assert.equal(descriptor.displayName, 'SnappyData');
  assert.deepEqual(descriptor.sql.rules, { quote: 'double', folding: 'upper', limit: 'limit' });
  assert.equal(descriptor.capabilities.dbt, false);
  assert.deepEqual(descriptor.aliases, ['snappydata', 'snappy', 'computedb', 'tibco-computedb']);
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
  assert.deepEqual(Object.keys(handlers), ['snappydata:list-schemas']);
  const answer = await handlers['snappydata:list-schemas']({}, {});
  assert.deepEqual(answer, { ok: false, error: 'Host is required' });
  assert.deepEqual(logged, ['SnappyData connections are available']);
  extension.deactivate();
});

test('the helper jar and the SnappyData client jars are in the extension, with their licenses', () => {
  assert.equal(HELPER_CLASS, 'studio.snappydata.SnappyDataHelper');
  HELPER_JARS.forEach((jar) => assert.ok(fs.existsSync(jar), jar));
  assert.equal(path.basename(HELPER_JARS[0]), 'snappydata-helper.jar');
  assert.deepEqual(HELPER_JARS.slice(1).map((jar) => path.basename(jar)), CLIENT_JARS);
  assert.ok(CLIENT_JARS.includes('snappydata-jdbc_2.11-1.3.1-only.jar'));
  // Every jar in vendor/ is on the class path and in LICENSES.md, and no
  // native library is shipped.
  const vendor = path.join(__dirname, '..', 'vendor');
  const licenses = fs.readFileSync(path.join(vendor, 'LICENSES.md'), 'utf8');
  const jars = fs.readdirSync(vendor).filter((name) => name.endsWith('.jar')).sort();
  assert.deepEqual(jars, CLIENT_JARS.slice().sort());
  jars.forEach((jar) => assert.ok(licenses.includes(`\`${jar}\``), `${jar} not in LICENSES.md`));
  assert.ok(fs.readdirSync(vendor).every((name) => !/\.(so|dll|dylib|jnilib)$/.test(name)));
  assert.ok(fs.existsSync(path.join(__dirname, '..', 'helper', 'src', 'studio', 'snappydata', 'SnappyDataHelper.java')));
});

test('Java options: a small heap and the module openings the client needs', () => {
  assert.ok(JAVA_OPTIONS.includes('-Xmx256m'));
  assert.ok(JAVA_OPTIONS.includes('--add-opens=java.base/java.net=ALL-UNNAMED'));
  assert.ok(JAVA_OPTIONS.every((option) => option.startsWith('-')));
});

// --------------------------------------------------------- settings

test('what the helper is told: trimmed settings, load balancing off unless ticked, a timeout', () => {
  assert.deepEqual(toHelperConn(conn({ host: ' h ', port: '', schema: ' sales ', queryTimeout: '30' })), {
    host: 'h',
    port: 1527,
    user: 'app',
    password: 'secret',
    schema: 'sales',
    loadBalance: false,
    queryTimeout: 30,
  });
  assert.equal(toHelperConn(conn({ loadBalance: true })).loadBalance, true);
  assert.equal(toHelperConn(conn({ loadBalance: 'true' })).loadBalance, false);
  assert.equal(toHelperConn(conn({ queryTimeout: -3 })).queryTimeout, 0);
  assert.equal(toHelperConn(conn({ username: undefined, password: undefined })).user, '');
});

test('validate: host, port and the timeout', async () => {
  await validate(conn());
  await assert.rejects(validate(conn({ host: '' })), /Host is required/);
  await assert.rejects(validate(conn({ host: 'jdbc:snappydata://h:1527/' })), /no JDBC URL/);
  await assert.rejects(validate(conn({ host: 'h/x' })), /host name or address only/);
  await assert.rejects(validate(conn({ port: 'x' })), /Port must be/);
  await assert.rejects(validate(conn({ port: 70000 })), /Port must be/);
  await assert.rejects(validate(conn({ queryTimeout: '1.5' })), /whole number of seconds/);
  await validate(conn({ queryTimeout: '', port: '' }));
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
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'snappydata-jdk-'));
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
  assert.deepEqual(splitStatements("/* a; */ VALUES 1;; -- only a comment;\n"), ['/* a; */ VALUES 1']);
  assert.deepEqual(splitStatements("VALUES 'it''s; fine'"), ["VALUES 'it''s; fine'"]);
  assert.deepEqual(splitStatements(''), []);
});

test('statements: a ; inside backticked names is kept', () => {
  assert.deepEqual(splitStatements('SELECT `a;b` FROM t; SELECT 2'), ['SELECT `a;b` FROM t', 'SELECT 2']);
});

test('notebook cells: the LIMIT wrapper runs as it is, without a trailing semicolon', () => {
  assert.equal(
    studioPaging('SELECT * FROM (\nSELECT * FROM FLIGHTS ORDER BY DEPARTS;\n) AS rs_result LIMIT 500'),
    'SELECT * FROM (\nSELECT * FROM FLIGHTS ORDER BY DEPARTS\n) AS rs_result LIMIT 500',
  );
  assert.equal(
    studioPaging('SELECT * FROM (\nSELECT * FROM FLIGHTS -- latest\n) AS rs_result LIMIT 5'),
    'SELECT * FROM (\nSELECT * FROM FLIGHTS -- latest\n) AS rs_result LIMIT 5',
  );
  assert.deepEqual(splitStatements(studioPaging('SELECT * FROM (\nSELECT 1;\n) AS rs_result LIMIT 5')), [
    'SELECT * FROM (\nSELECT 1\n) AS rs_result LIMIT 5',
  ]);
  assert.equal(studioPaging('SELECT 1 FROM T'), 'SELECT 1 FROM T');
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
  const result = await c.query(conn({ schema: 'APP' }), 'SELECT * FROM (\nSELECT FLIGHT_ID, FARE, FARE FROM FLIGHTS\n) AS rs_result LIMIT 2', ctx);
  assert.deepEqual(result, {
    success: true,
    data: [{ FLIGHT_ID: 1, FARE: '329.00', FARE_2: '1.00' }, { FLIGHT_ID: 2, FARE: '149.50', FARE_2: null }],
    fields: [{ name: 'FLIGHT_ID', type: 4 }, { name: 'FARE', type: 3 }, { name: 'FARE_2', type: 3 }],
    rowCount: 2,
  });
  assert.equal(seen[0].java, '/jdk/bin/java');
  assert.deepEqual(seen[0].request.statements, ['SELECT * FROM (\nSELECT FLIGHT_ID, FARE, FARE FROM FLIGHTS\n) AS rs_result LIMIT 2']);
  assert.equal(seen[0].request.action, 'query');
  assert.equal(seen[0].request.maxRows, MAX_ROWS);
  assert.equal(seen[0].request.conn.schema, 'APP');
  assert.equal(seen[0].request.conn.loadBalance, false);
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

test('errors: the message, with hints for a missing schema and the query timeout; Stop as is', async () => {
  const c = connector((request) => ({
    ok: false,
    error: /WAIT/.test(request.statements[0])
      ? 'Query cancelled'
      : /SLOW/.test(request.statements[0])
        ? 'The statement has been been cancelled due to query time out. (SQLState XCL52)'
        : "Syntax error or analysis exception: Table or view not found: `APP`.`NOPE`;; (SQLState 42000)",
  }));
  const missing = await c.query(conn(), 'SELECT * FROM NOPE', {});
  assert.deepEqual(missing, { success: false, error: "Syntax error or analysis exception: Table or view not found: `APP`.`NOPE`;; (SQLState 42000)" });
  assert.match((await c.query(conn({ queryTimeout: 5 }), 'SELECT SLOW', {})).error, /query timeout \(5 s\) ended it/);
  assert.doesNotMatch((await c.query(conn(), 'SELECT SLOW', {})).error, /query timeout \(/);
  assert.deepEqual(await c.query(conn(), 'WAIT', {}), { success: false, error: 'Query cancelled' });
  assert.match(messageOf("Schema 'NOSUCH' does not exist (SQLState 42Y07)", null, conn()), /Check the schema/);
  assert.match(
    messageOf('No current connection. (SQLState 08003)\nCaused by java.net.UnknownHostException: nohost: Name or service not known', null, conn()),
    /\nThe host name is not known/,
  );
});

test('Test Connection: validates, signs in through the helper, explains failures', async () => {
  const seen = [];
  assert.equal(await connector({ ok: true, members: ['locator RUNNING'] }, seen).test(conn()), true);
  assert.equal(seen[0].request.action, 'test');
  assert.equal(seen[0].options.timeoutMs, 60000);
  await assert.rejects(connector({ ok: true }).test(conn({ host: '' })), /Host is required/);
  const refused =
    "Connection refused {failed after trying all available servers: {h[1527]=h[1527]}}. (SQLState 08006)";
  await assert.rejects(connector({ ok: false, error: refused }).test(conn()), /failed after trying.*\nIs SnappyData running/s);
  const moved =
    "([localhost/0.0.0.0[1527]]) Container has been closed or has moved from '127.0.0.1[11527]' {failed after trying all available servers}. (SQLState 40XD0)";
  await assert.rejects(connector({ ok: false, error: moved }).test(conn({ loadBalance: true })), /moved.*\nWith load balancing .*Turn load balancing off/s);
  const noJava = makeConnector({ resolveJava: async () => { throw new Error(NO_JAVA); }, runHelper: async () => ({ ok: true }) });
  await assert.rejects(noJava.test(conn()), /No Java 11 or later was found/);
  assert.match((await noJava.query(conn(), 'VALUES 1', {})).error, /No Java 11 or later was found/);
});

test('the Data tree: row and column tables, views, labels, keys and foreign keys', async () => {
  const c = connector({
    ok: true,
    tables: [
      {
        schema: 'APP',
        name: 'LEGS',
        type: 'ROW TABLE',
        columns: [
          { name: 'FLIGHT_ID', typeName: 'INTEGER', size: 10, digits: 0, position: 2, nullable: true, autoincrement: false },
          { name: 'LEG_ID', typeName: 'BIGINT', size: 19, digits: 0, position: 1, nullable: false, autoincrement: true },
        ],
      },
      {
        schema: 'APP',
        name: 'FLIGHTS',
        type: 'ROW TABLE',
        columns: [
          { name: 'FLIGHT_ID', typeName: 'INTEGER', size: 10, digits: 0, position: 1, nullable: false },
          { name: 'FARE', typeName: 'DECIMAL', size: 8, digits: 2, position: 2, nullable: true },
        ],
      },
      {
        schema: 'APP',
        name: 'FARES',
        type: 'COLUMN TABLE',
        columns: [
          { name: 'TOTAL', typeName: 'DOUBLE PRECISION', size: 52, digits: 0, position: 1, nullable: true },
          { name: 'NOTE', typeName: 'CLOB', size: 2147483647, position: 2, nullable: true },
        ],
      },
      { schema: 'SALES', name: 'DELAYED', type: 'VIEW', columns: [{ name: 'CARRIER', typeName: 'VARCHAR', size: 3, position: 1, nullable: true }] },
    ],
    primaryKeys: [
      { schema: 'APP', table: 'LEGS', column: 'LEG_ID', seq: 1 },
      { schema: 'APP', table: 'FLIGHTS', column: 'FLIGHT_ID', seq: 1 },
    ],
    foreignKeys: [{ schema: 'APP', table: 'LEGS', column: 'FLIGHT_ID', seq: 1, name: 'LEGS_FK', refSchema: 'APP', refTable: 'FLIGHTS', refColumn: 'FLIGHT_ID' }],
  });
  const { tables } = await c.extractSchema(conn());
  assert.deepEqual(tables.map((t) => `${t.schema}.${t.name}:${t.type}`), [
    'APP.LEGS:TABLE',
    'APP.FLIGHTS:TABLE',
    'APP.FARES:TABLE',
    'SALES.DELAYED:VIEW',
  ]);
  const legs = tables[0];
  assert.deepEqual(legs.columns.map((col) => col.name), ['LEG_ID', 'FLIGHT_ID']);
  assert.equal(legs.columns[0].primaryKey, true);
  assert.equal(legs.columns[0].autoincrement, true);
  assert.equal(legs.columns[0].nullable, false);
  assert.deepEqual(legs.columns[1].foreignKeys, [{ name: 'LEGS_FK', schema: 'APP', tableName: 'FLIGHTS', columnName: 'FLIGHT_ID', keySeq: 1 }]);
  assert.deepEqual(tables[1].columns.map((col) => [col.typeName, col.precision, col.scale]), [['INTEGER', 0, 0], ['DECIMAL(8,2)', 8, 2]]);
  assert.deepEqual(tables[2].columns.map((col) => col.typeName), ['DOUBLE PRECISION', 'CLOB']);
  assert.equal(tables[2].columns[0].primaryKey, false);
  assert.equal(tables[3].columns[0].typeName, 'VARCHAR(3)');
  await assert.rejects(connector({ ok: false, error: "Schema 'NOPE' does not exist (SQLState 42Y07)" }).extractSchema(conn()), /NOPE[\s\S]*Check the schema/);
});

test('type labels', () => {
  assert.equal(typeLabel({ typeName: 'CHAR', size: 3 }), 'CHAR(3)');
  assert.equal(typeLabel({ typeName: 'NUMERIC', size: 10, digits: null }), 'NUMERIC(10,0)');
  assert.equal(typeLabel({ typeName: 'TIMESTAMP', size: 26 }), 'TIMESTAMP');
  assert.equal(typeLabel({ typeName: 'CLOB', size: 2147483647 }), 'CLOB');
});

test('the schema picker reads the schemas without the saved schema', async () => {
  const seen = [];
  const c = connector({ ok: true, schemas: ['APP', 'SALES'] }, seen);
  assert.deepEqual(await c.listSchemas(conn({ schema: 'MISSING' })), ['APP', 'SALES']);
  assert.equal(seen[0].request.action, 'schemas');
  assert.equal(seen[0].request.conn.schema, '');
  assert.deepEqual(toTables({}), []);
});

// ------------------------------------------------------------ others

test('sameTarget, nameHint, the agent hint and repeated names', () => {
  assert.equal(sameTarget(conn(), conn({ host: 'SNAPPY.example.com', username: 'other', schema: 'X' })), true);
  assert.equal(sameTarget(conn(), conn({ port: 1528 })), false);
  assert.equal(nameHint(conn()), 'snappy.example.com');
  assert.equal(nameHint({ name: 'n' }), 'n');
  assert.match(agentHint(), /SnappyData/);
  assert.match(agentHint(), /Spark SQL/);
  assert.match(agentHint(), /USING column/);
  assert.match(agentHint(), /UPPER case/);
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

test('the helper jar carries its log4j2.properties, so the client writes no log files', () => {
  const jar = fs.readFileSync(HELPER_JARS[0]);
  assert.ok(jar.includes(Buffer.from('log4j2.properties')), 'log4j2.properties is not in the helper jar');
  assert.ok(jar.includes(Buffer.from('studio/snappydata/SnappyDataHelper.class')));
});

test('the real helper with the bundled client answers a refused port, writes no log files and stays quiet on stdout', withJava, async () => {
  const here = process.cwd();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'snappydata-cwd-'));
  process.chdir(dir);
  let refused;
  try {
    refused = await runHelper(java, { action: 'test', conn: { host: '127.0.0.1', port: 1 } }, { timeoutMs: 60000 });
  } finally {
    process.chdir(here);
  }
  assert.deepEqual(fs.readdirSync(dir), []);
  assert.equal(refused.ok, false);
  assert.match(refused.error, /No current connection\. \(SQLState 08003\)\nCaused by java\.net\.ConnectException: Connection refused/);
  const bad = await runHelper(java, { action: 'nothing', conn: { host: '127.0.0.1', port: 1 } }, { timeoutMs: 60000 });
  assert.equal(bad.ok, false);
});
