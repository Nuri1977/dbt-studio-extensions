// The main half: what Studio is given, the driver jar, finding Java, the
// helper protocol (with a stand-in "java" that is a Node script), statements
// (SQL, SPARQL and procedure bodies) and the row cap, results, Stop, errors
// and the Data tree. The last tests run the real helper jar with the bundled
// driver when a Java 11+ is on this computer, and are skipped otherwise.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const extension = require('../main.js');
const {
  descriptor,
  toHelperConn,
  attributesOf,
  treeCatalogsOf,
  qualifiesSchemas,
  javaVersionOf,
  javaCandidates,
  resolveJava,
  javaCache,
  driverJarFor,
  classPathOf,
  runHelper,
  firstWord,
  splitStatements,
  escapeSparqlStrings,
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
  BUNDLED_DRIVER,
  JAVA_OPTIONS,
  NO_JAVA,
  MAX_ROWS,
} = extension.internals;

const conn = (extra) => ({
  type: 'virtuoso',
  name: 'demo',
  host: 'vos.example.com',
  port: 1111,
  catalog: 'Demo',
  username: 'dba',
  password: 'secret',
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
  const dir = tempDir('virtuoso-fake-java-');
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

test('describes Virtuoso to Studio, without dbt, with TOP and no case folding', () => {
  assert.equal(descriptor.type, 'virtuoso');
  assert.equal(descriptor.displayName, 'OpenLink Virtuoso');
  assert.deepEqual(descriptor.sql.rules, { quote: 'double', folding: 'none', limit: 'top' });
  assert.equal(descriptor.capabilities.dbt, false);
  assert.deepEqual(descriptor.aliases, ['virtuoso', 'openlink-virtuoso', 'virtuoso-opensource', 'vos']);
});

test('activate registers the connection without integrations, and the catalog picker', async () => {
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
  assert.deepEqual(Object.keys(handlers), ['virtuoso:list-catalogs']);
  assert.deepEqual(await handlers['virtuoso:list-catalogs']({}, {}), { ok: false, error: 'Host is required' });
  assert.deepEqual(logged, ['OpenLink Virtuoso connections are available']);
  extension.deactivate();
});

test('the helper jar, its source and the bundled driver (as published on Maven Central) are in the extension', () => {
  assert.equal(HELPER_CLASS, 'studio.virtuoso.VirtuosoHelper');
  assert.ok(fs.existsSync(HELPER_JAR), HELPER_JAR);
  assert.ok(fs.existsSync(path.join(__dirname, '..', 'helper', 'src', 'studio', 'virtuoso', 'VirtuosoHelper.java')));
  const vendor = path.join(__dirname, '..', 'vendor');
  assert.deepEqual(fs.readdirSync(vendor).sort(), ['LICENSES.md', 'virtjdbc4_3-3.123.jar', 'virtjdbc4_3.COPYING.txt']);
  assert.equal(BUNDLED_DRIVER, path.join(vendor, 'virtjdbc4_3-3.123.jar'));
  // SHA-1 as published on Maven Central (com.openlinksw:virtjdbc4_3:3.123).
  const sha1 = crypto.createHash('sha1').update(fs.readFileSync(BUNDLED_DRIVER)).digest('hex');
  assert.equal(sha1, 'b476096e55081eae3131523238669e9cb7d20d21');
  const licenses = fs.readFileSync(path.join(vendor, 'LICENSES.md'), 'utf8');
  assert.match(licenses, /Client Protocol Driver exemption/);
  assert.match(fs.readFileSync(path.join(vendor, 'virtjdbc4_3.COPYING.txt'), 'utf8'), /GNU GENERAL PUBLIC LICENSE\s+Version 2, June 1991/);
  assert.equal(classPathOf('/d/virtjdbc4_3.jar'), [HELPER_JAR, '/d/virtjdbc4_3.jar'].join(path.delimiter));
});

// --------------------------------------------------------- settings

test('what the helper is told: trimmed settings, the catalog (DB by default), URL attributes, a timeout', () => {
  assert.deepEqual(toHelperConn(conn({ host: ' h ', port: '', catalog: ' Demo ', queryTimeout: '30', attributes: 'SSL; TIMEOUT=60;' })), {
    host: 'h',
    port: 1111,
    catalog: 'Demo',
    user: 'dba',
    password: 'secret',
    attributes: 'SSL;TIMEOUT=60',
    queryTimeout: 30,
  });
  assert.equal(toHelperConn(conn({ catalog: '' })).catalog, 'DB');
  assert.equal(toHelperConn(conn({ queryTimeout: -3 })).queryTimeout, 0);
  assert.deepEqual(attributesOf({ attributes: 'A=1\nB;;' }), ['A=1', 'B']);
});

test('the catalogs of the Data tree, and when schemas are named catalog.owner', () => {
  assert.deepEqual(treeCatalogsOf(conn()), ['Demo']);
  assert.deepEqual(treeCatalogsOf(conn({ treeCatalogs: '*' })), ['*']);
  assert.deepEqual(treeCatalogsOf(conn({ treeCatalogs: 'DB, Demo,Demo ;WS' })), ['DB', 'Demo', 'WS']);
  assert.equal(qualifiesSchemas(conn()), false);
  assert.equal(qualifiesSchemas(conn({ treeCatalogs: 'Demo' })), false);
  assert.equal(qualifiesSchemas(conn({ treeCatalogs: 'DB' })), true);
  assert.equal(qualifiesSchemas(conn({ treeCatalogs: 'DB,Demo' })), true);
  assert.equal(qualifiesSchemas(conn({ treeCatalogs: '*' })), true);
});

test('validate: host, port, catalog, tree catalogs, URL attributes and the timeout', async () => {
  await validate(conn());
  await validate(conn({ catalog: '', treeCatalogs: '*', attributes: 'SSL;TIMEOUT=60', queryTimeout: '' }));
  await assert.rejects(validate(conn({ host: '' })), /Host is required/);
  await assert.rejects(validate(conn({ port: '70000' })), /Port must be/);
  await assert.rejects(validate(conn({ catalog: 'jdbc:virtuoso://h:1111' })), /qualifier name only/);
  await assert.rejects(validate(conn({ catalog: 'De mo' })), /qualifier name only/);
  await assert.rejects(validate(conn({ treeCatalogs: 'DB, "x"' })), /Catalogs in the Data tree.*"x"/);
  await assert.rejects(validate(conn({ attributes: 'CERT=/home/me/c.pem' })), /no "\/": "CERT=\/home\/me\/c.pem"/);
  await assert.rejects(validate(conn({ attributes: 'PWD=x' })), /own fields/);
  await assert.rejects(validate(conn({ queryTimeout: '1.5' })), /whole number of seconds/);
});

test('the driver jar: the bundled one unless another is set, which must be a .jar that is there', () => {
  const exists = (file) => file === '/drivers/virtjdbc4_2.jar';
  assert.equal(driverJarFor(conn(), { exists }), BUNDLED_DRIVER);
  assert.equal(driverJarFor(conn({ driverJar: ' ' }), { exists }), BUNDLED_DRIVER);
  assert.equal(driverJarFor(conn({ driverJar: '/drivers/virtjdbc4_2.jar' }), { exists }), path.resolve('/drivers/virtjdbc4_2.jar'));
  assert.throws(() => driverJarFor(conn({ driverJar: '/drivers/virtjdbc.zip' }), { exists }), /must be a \.jar file/);
  assert.throws(() => driverJarFor(conn({ driverJar: '/elsewhere/v.jar' }), { exists }), /not found: \/elsewhere\/v\.jar\nLeave "JDBC driver jar" empty/);
});

// ------------------------------------------------------------- Java

test('Java versions from `java -version` output', () => {
  assert.equal(javaVersionOf('openjdk version "21.0.13.1" 2026-11-17'), 21);
  assert.equal(javaVersionOf('Picked up JAVA_TOOL_OPTIONS: -Dx=1\nopenjdk version "11.0.22" 2024-01-16'), 11);
  assert.equal(javaVersionOf('java version "1.8.0_402"'), 8);
  assert.equal(javaVersionOf('No Java runtime present, requesting install.'), null);
});

test('where Java is looked for: the setting, JAVA_HOME, java_home on macOS, PATH', async () => {
  const home = tempDir('virtuoso-jdk-');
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

test('SQL statements split at semicolons outside strings (with \\ escapes), names and comments', () => {
  assert.deepEqual(splitStatements("INSERT INTO t VALUES ('a;b'); SELECT \"x;y\" FROM t -- c;d\n;"), [
    "INSERT INTO t VALUES ('a;b')",
    'SELECT "x;y" FROM t -- c;d',
  ]);
  assert.deepEqual(splitStatements("SELECT 'it\\'s; fine', 'and''s; this' FROM t; /* b; */ ;"), ["SELECT 'it\\'s; fine', 'and''s; this' FROM t"]);
  assert.deepEqual(splitStatements(''), []);
  assert.deepEqual(splitStatements(' -- only a comment;\n'), []);
});

test('a procedure body in { } is one statement', () => {
  const body = 'CREATE PROCEDURE demo.demo.add_one (IN x INTEGER) { DECLARE y INTEGER; y := x + 1; RETURN y; }';
  assert.deepEqual(splitStatements(`${body};\nSELECT demo.demo.add_one(1)`), [body, 'SELECT demo.demo.add_one(1)']);
});

test('SPARQL statements: ; in graph patterns, # comments, IRIs with # and "strings" with \\ escapes', () => {
  const query = 'SPARQL PREFIX ex: <http://example.org/ns#>\nSELECT ?s ?o WHERE { ?s a ex:Thing ; ex:says "a \\"quoted\\"; text" . # a comment; with \' and }\n ?s ex:p ?o }';
  assert.deepEqual(splitStatements(`${query};\nSELECT 1`), [query, 'SELECT 1']);
  assert.deepEqual(splitStatements('sparql select * where { ?s ?p ?o } limit 1; select count(*) from DB.DBA.RDF_QUAD'), [
    'sparql select * where { ?s ?p ?o } limit 1',
    'select count(*) from DB.DBA.RDF_QUAD',
  ]);
  // In SQL, # and < are just characters.
  assert.deepEqual(splitStatements("SELECT 1 WHERE 2 < 3; SELECT '#'"), ['SELECT 1 WHERE 2 < 3', "SELECT '#'"]);
  assert.equal(firstWord('  -- note\n/* x */ SPARQL SELECT 1'), 'SPARQL');
  assert.equal(firstWord('42'), '');
});

test('top-level words skip parentheses, braces, strings and comments', () => {
  assert.deepEqual(topLevelWords("SELECT TOP 2 x FROM (SELECT y FROM z) WHERE a = 'LIMIT' -- LIMIT"), ['SELECT', 'TOP', 'X', 'FROM', 'WHERE', 'A']);
  assert.deepEqual(topLevelWords('SPARQL SELECT ?s WHERE { ?s ?p ?o } LIMIT 3'), ['SPARQL', 'SELECT', 'S', 'WHERE', 'LIMIT']);
});

test('notebook cells: the query runs as typed (SPARQL too) and the cap becomes the driver row limit', () => {
  assert.deepEqual(studioPaging('SELECT * FROM (\nSELECT * FROM demo.customers ORDER BY name -- latest\n) AS rs_result LIMIT 500'), {
    sql: 'SELECT * FROM demo.customers ORDER BY name -- latest',
    maxRows: 500,
  });
  assert.deepEqual(studioPaging('SELECT * FROM (\nSPARQL SELECT ?s WHERE { ?s ?p ?o };\n) AS rs_result LIMIT 50000'), {
    sql: 'SPARQL SELECT ?s WHERE { ?s ?p ?o }',
    maxRows: MAX_ROWS,
  });
  assert.deepEqual(studioPaging('SELECT TOP 3 * FROM t'), { sql: 'SELECT TOP 3 * FROM t', maxRows: MAX_ROWS });
  assert.deepEqual(studioPaging(undefined), { sql: undefined, maxRows: MAX_ROWS });
});

// ------------------------------------------------------- the connector

const connector = (answers, seen = []) =>
  makeConnector({
    driverJarFor: (c) => c.driverJar || '/ext/vendor/virtjdbc4_3-3.123.jar',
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
      fields: [{ name: 'name', type: 12 }, { name: 'amount', type: 2 }, { name: 'amount', type: 2 }],
      rows: [['ada', '12.50', '1.00'], ['linus', '7.25', null]],
      rowCount: 2,
    },
    seen,
  );
  const ctx = { onCancelable: () => {} };
  const result = await c.query(conn(), 'SELECT * FROM (\nSELECT name, amount, amount FROM demo.orders\n) AS rs_result LIMIT 2', ctx);
  assert.deepEqual(result, {
    success: true,
    data: [{ name: 'ada', amount: '12.50', amount_2: '1.00' }, { name: 'linus', amount: '7.25', amount_2: null }],
    fields: [{ name: 'name', type: 12 }, { name: 'amount', type: 2 }, { name: 'amount_2', type: 2 }],
    rowCount: 2,
  });
  assert.equal(seen[0].java, '/jdk/bin/java');
  assert.equal(seen[0].classPath, classPathOf('/ext/vendor/virtjdbc4_3-3.123.jar'));
  assert.deepEqual(seen[0].request.statements, ['SELECT name, amount, amount FROM demo.orders']);
  assert.equal(seen[0].request.maxRows, 2);
  assert.equal(seen[0].request.conn.catalog, 'Demo');
  assert.equal(seen[0].options.onCancelable, ctx.onCancelable);
});

test('a statement without rows gives its update count; an empty run asks nothing', async () => {
  const seen = [];
  const c = connector({ ok: true, fields: [], rows: [], rowCount: 3 }, seen);
  assert.deepEqual(await c.query(conn(), 'DELETE FROM t; ', {}), { success: true, data: [], fields: [], rowCount: 3 });
  assert.deepEqual(seen[0].request.statements, ['DELETE FROM t']);
  assert.equal(seen[0].request.maxRows, MAX_ROWS);
  assert.deepEqual(await c.query(conn(), ' -- nothing\n/* nor this */', {}), { success: true, data: [], fields: [], rowCount: 0 });
  assert.equal(seen.length, 1);
});

test('errors with hints for LIMIT, SPARQL without its keyword, names, permissions and the timeout; Stop as is', async () => {
  const c = connector((request) => {
    const sql = request.statements[0];
    let error = 'SQ074: Line 1: syntax error (SQLState 37000)';
    if (/WAIT/.test(sql)) error = 'Query cancelled';
    else if (/SLOW/.test(sql)) error = 'Query timeout: the statement ran longer than 5 s, so it was cancelled and the connection closed';
    else if (/nowhere/.test(sql)) error = 'SQ200: No table demo.nowhere (SQLState 42S02)';
    else if (/INSERT DATA/.test(sql)) error = 'SR186: No permission to execute procedure DB.DBA.SPARUL_RUN with user ID 106 (SQLState 42000)';
    return { ok: false, error };
  });
  assert.match((await c.query(conn(), 'SELECT * FROM demo.customers LIMIT 2', {})).error, /syntax error \(SQLState 37000\)\nVirtuoso SQL has no LIMIT: use SELECT TOP n/);
  assert.doesNotMatch((await c.query(conn(), 'SPARQL SELECT ?s WHERE { ?s ?p } LIMIT 2', {})).error, /no LIMIT/);
  assert.match((await c.query(conn(), 'SELECT ?s WHERE { ?s ?p ?o }', {})).error, /starts with the keyword SPARQL/);
  assert.match((await c.query(conn(), 'PREFIX ex: <http://e/> SELECT * WHERE { ?s ?p ?o }', {})).error, /starts with the keyword SPARQL/);
  assert.match((await c.query(conn(), 'SELECT * FROM demo.nowhere', {})).error, /catalog\.owner\.table.*this connection's catalog \(Demo\)/);
  assert.match((await c.query(conn(), 'SPARQL INSERT DATA { GRAPH <urn:g> { <urn:a> <urn:b> 1 } }', {})).error, /GRANT SPARQL_UPDATE/);
  assert.match((await c.query(conn({ queryTimeout: 5 }), 'SELECT SLOW', {})).error, /query timeout \(5 s\) ended it/);
  assert.deepEqual(await c.query(conn(), 'WAIT', {}), { success: false, error: 'Query cancelled' });
});

test('Test Connection: validates, signs in through the helper, explains failures', async () => {
  const seen = [];
  assert.equal(await connector({ ok: true, version: '07.20.3243' }, seen).test(conn()), true);
  assert.equal(seen[0].request.action, 'test');
  assert.equal(seen[0].options.timeoutMs, 60000);
  await assert.rejects(connector({ ok: true }).test(conn({ host: '' })), /Host is required/);
  const fails = (error) => connector({ ok: false, error }).test(conn());
  await assert.rejects(fails('Connection failed: Connection refused'), /Connection refused\nIs Virtuoso running.*ServerPort/s);
  await assert.rejects(fails('Virtuoso Communications Link Failure (timeout) : connect timed out'), /HTTP port \(8890\)/);
  await assert.rejects(fails('Bad login (SQLState 28000)'), /Virtuoso signs in its own SQL users/);
  await assert.rejects(fails('The Virtuoso JDBC driver (virtuoso.jdbc4.Driver) is not in the driver jar'), /Leave "JDBC driver jar" empty/);
  const noJava = makeConnector({ driverJarFor: () => '/d.jar', resolveJava: async () => { throw new Error(NO_JAVA); }, runHelper: async () => ({ ok: true }) });
  await assert.rejects(noJava.test(conn()), /No Java 11 or later was found/);
  assert.match((await noJava.query(conn(), 'SELECT 1', {})).error, /No Java 11 or later was found/);
  const badJar = makeConnector({ resolveJava: async () => ({ java: 'java' }), runHelper: async () => ({ ok: true }) });
  await assert.rejects(badJar.test(conn({ driverJar: '/nowhere/v.jar' })), /JDBC driver jar was not found/);
});

const SCHEMA_ANSWER = {
  ok: true,
  tables: [
    {
      catalog: 'Demo',
      schema: 'demo',
      name: 'orders',
      type: 'TABLE',
      columns: [
        { name: 'customer_id', typeName: 'INTEGER', size: 10, position: 2, nullable: true, autoincrement: false },
        { name: 'id', typeName: 'INTEGER', size: 10, position: 1, nullable: false, autoincrement: true },
        { name: 'amount', typeName: 'DECIMAL', size: 10, digits: 2, position: 3, nullable: true },
      ],
    },
    {
      catalog: 'Demo',
      schema: 'demo',
      name: 'customers',
      type: 'TABLE',
      columns: [
        { name: 'id', typeName: 'INTEGER', size: 10, position: 1, nullable: false },
        { name: 'name', typeName: 'NVARCHAR', size: 40, position: 2, nullable: true },
      ],
    },
    { catalog: 'Demo', schema: 'demo', name: 'totals', type: 'VIEW', columns: [{ name: 'total', typeName: 'DECIMAL', size: 0, position: 1 }] },
    { catalog: 'DB', schema: 'DBA', name: 'RDF_QUAD', type: 'SYSTEM TABLE', columns: [{ name: 'G', typeName: 'IRI_ID_8', size: 8, position: 1 }] },
  ],
  primaryKeys: [
    { catalog: 'Demo', schema: 'demo', table: 'orders', column: 'id', seq: 1 },
    { catalog: 'Demo', schema: 'demo', table: 'customers', column: 'id', seq: 1 },
  ],
  foreignKeys: [
    { catalog: 'Demo', schema: 'demo', table: 'orders', column: 'customer_id', seq: 1, name: 'orders_fk', refCatalog: 'Demo', refSchema: 'demo', refTable: 'customers', refColumn: 'id' },
  ],
};

test('the Data tree: owners as schemas, tables, views, labels, keys, IDENTITY and foreign keys', async () => {
  const seen = [];
  const c = connector(SCHEMA_ANSWER, seen);
  const { tables } = await c.extractSchema(conn());
  assert.deepEqual(seen[0].request.catalogs, ['Demo']);
  assert.equal(seen[0].request.system, false);
  assert.deepEqual(tables.map((t) => `${t.schema}.${t.name}:${t.type}`), [
    'demo.orders:TABLE',
    'demo.customers:TABLE',
    'demo.totals:VIEW',
    'DBA.RDF_QUAD:TABLE',
  ]);
  const orders = tables[0];
  assert.deepEqual(orders.columns.map((col) => col.name), ['id', 'customer_id', 'amount']);
  assert.equal(orders.columns[0].primaryKey, true);
  assert.equal(orders.columns[0].autoincrement, true);
  assert.equal(orders.columns[0].nullable, false);
  assert.deepEqual(orders.columns[1].foreignKeys, [{ name: 'orders_fk', schema: 'demo', tableName: 'customers', columnName: 'id', keySeq: 1 }]);
  assert.deepEqual(orders.columns[2].typeName, 'DECIMAL(10,2)');
  assert.equal(tables[1].columns[1].typeName, 'NVARCHAR(40)');
  assert.equal(tables[2].columns[0].nullable, true);
  await assert.rejects(connector({ ok: false, error: 'SQ200: No table' }).extractSchema(conn()), /catalog\.owner\.table/);
});

test('the Data tree with several catalogs names schemas catalog.owner, foreign keys too; system tables on request', async () => {
  const seen = [];
  const { tables } = await connector(SCHEMA_ANSWER, seen).extractSchema(conn({ treeCatalogs: '*', systemTables: true }));
  assert.deepEqual(seen[0].request.catalogs, ['*']);
  assert.equal(seen[0].request.system, true);
  assert.deepEqual(tables.map((t) => `${t.schema}|${t.name}`), ['Demo.demo|orders', 'Demo.demo|customers', 'Demo.demo|totals', 'DB.DBA|RDF_QUAD']);
  assert.equal(tables[0].columns[1].foreignKeys[0].schema, 'Demo.demo');
  assert.deepEqual(toTables({}, false), []);
});

test('SPARQL strings carry characters beyond ASCII as u-escapes', () => {
  assert.equal(escapeSparqlStrings('SPARQL SELECT ("é 中" AS ?x) WHERE {}'), 'SPARQL SELECT ("\\u00E9 \\u4E2D" AS ?x) WHERE {}');
  // Long strings, single quotes, escapes kept, characters beyond U+FFFF.
  assert.equal(
    escapeSparqlStrings('SPARQL INSERT DATA { <urn:a> <urn:p> """a \\" é""" , \'😀\' }'),
    'SPARQL INSERT DATA { <urn:a> <urn:p> """a \\" \\u00E9""" , \'\\U0001F600\' }',
  );
  // IRIs (Virtuoso takes them as typed) and comments stay; SQL is untouched.
  assert.equal(escapeSparqlStrings('SPARQL SELECT * WHERE { <urn:café> ?p ?o } # ü'), 'SPARQL SELECT * WHERE { <urn:café> ?p ?o } # ü');
  assert.equal(escapeSparqlStrings("SELECT N'é' FROM t"), "SELECT N'é' FROM t");
  assert.equal(escapeSparqlStrings("-- it's\nSPARQL SELECT ('ü' AS ?x) {}"), "-- it's\nSPARQL SELECT ('\\u00FC' AS ?x) {}");
});

test('the query sends SPARQL strings escaped', async () => {
  const seen = [];
  const c = connector({ ok: true, fields: [], rows: [] }, seen);
  await c.query(conn(), 'SPARQL SELECT ("Zürich" AS ?x) {}; SELECT N\'Zürich\'', {});
  assert.deepEqual(seen[0].request.statements, ['SPARQL SELECT ("Z\\u00FCrich" AS ?x) {}', "SELECT N'Zürich'"]);
});

test('type labels', () => {
  assert.equal(typeLabel({ typeName: 'VARCHAR', size: 40 }), 'VARCHAR(40)');
  assert.equal(typeLabel({ typeName: 'VARBINARY', size: 8 }), 'VARBINARY(8)');
  assert.equal(typeLabel({ typeName: 'DECIMAL', size: 10, digits: null }), 'DECIMAL(10,0)');
  assert.equal(typeLabel({ typeName: 'LONG VARCHAR', size: 2147483647 }), 'LONG VARCHAR');
  assert.equal(typeLabel({ typeName: 'DATETIME', size: 19 }), 'DATETIME');
});

test('the catalog picker asks the helper', async () => {
  const seen = [];
  const c = connector({ ok: true, catalogs: ['DB', 'Demo', 'WS'] }, seen);
  assert.deepEqual(await c.listCatalogs(conn({ catalog: '' })), ['DB', 'Demo', 'WS']);
  assert.equal(seen[0].request.action, 'catalogs');
});

// ------------------------------------------------------------ others

test('sameTarget, nameHint, the agent hint and repeated names', () => {
  assert.equal(sameTarget(conn(), conn({ host: 'VOS.example.com', username: 'other' })), true);
  assert.equal(sameTarget(conn(), conn({ catalog: 'DB' })), false);
  assert.equal(nameHint(conn()), 'Demo');
  assert.equal(nameHint(conn({ catalog: 'DB' })), 'vos.example.com');
  assert.match(agentHint(conn()), /OpenLink Virtuoso/);
  assert.match(agentHint(conn()), /current catalog \(Demo\)/);
  assert.match(agentHint(), /SELECT TOP n/);
  assert.match(agentHint(), /starts with the keyword SPARQL/);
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

test('the real helper says so when the driver is not on its class path', withJava, async () => {
  const missing = await runHelper(java, HELPER_JAR, { action: 'test', conn: { host: '127.0.0.1', port: 1 } }, { timeoutMs: 30000 });
  assert.deepEqual(missing, { ok: false, error: 'The Virtuoso JDBC driver (virtuoso.jdbc4.Driver) is not in the driver jar' });
});

test('the real helper with the bundled driver answers a port where nothing listens', withJava, async () => {
  // A port that was free a moment ago.
  const port = await new Promise((resolve) => {
    const server = net.createServer().listen(0, '127.0.0.1', () => {
      const { port: free } = server.address();
      server.close(() => resolve(free));
    });
  });
  const refused = await runHelper(java, classPathOf(BUNDLED_DRIVER), { action: 'test', conn: { host: '127.0.0.1', port } }, { timeoutMs: 60000 });
  assert.equal(refused.ok, false);
  assert.match(refused.error, /Connection refused|Communications Link Failure|connect/i);
});
