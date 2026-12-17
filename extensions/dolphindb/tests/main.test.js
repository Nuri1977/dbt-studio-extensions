// The main half: what Studio is given, finding Java, the helper protocol
// (with a stand-in "java" that is a Node script), the row cap, the Data tree
// menu's SQL, results, Stop, errors and the Data tree. The last tests run
// the real helper jar when a Java 11+ is on this computer, and are skipped
// otherwise.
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
  studioPaging,
  treeSql,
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
  SHARED_SCHEMA,
} = extension.internals;

const conn = (extra) => ({
  type: 'dolphindb',
  name: 'demo',
  host: 'ddb.example.com',
  port: 8848,
  username: 'admin',
  password: 'secret',
  ...extra,
});

// A stand-in "java": a shell script that runs a Node program, which reads
// the request line and acts as `behaviour` says.
const fakeJava = (behaviour) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dolphindb-fake-java-'));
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

test('describes DolphinDB to Studio, without dbt, with LIMIT and no case folding', () => {
  assert.equal(descriptor.type, 'dolphindb');
  assert.equal(descriptor.displayName, 'DolphinDB');
  assert.deepEqual(descriptor.sql.rules, { quote: 'double', folding: 'none', limit: 'limit' });
  assert.equal(descriptor.capabilities.dbt, false);
  assert.deepEqual(descriptor.aliases, ['dolphindb', 'ddb', 'dolphin-db']);
});

test('activate registers the connection without integrations and without IPC channels', () => {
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
  assert.deepEqual(Object.keys(handlers), []);
  assert.deepEqual(logged, ['DolphinDB connections are available']);
  extension.deactivate();
});

test('the helper jar and the DolphinDB Java API are in the extension', () => {
  assert.equal(HELPER_CLASS, 'studio.dolphindb.DolphinDBHelper');
  HELPER_JARS.forEach((jar) => assert.ok(fs.existsSync(jar), jar));
  assert.deepEqual(HELPER_JARS.map((jar) => path.basename(jar)), [
    'dolphindb-helper.jar',
    'dolphindb-javaapi-3.00.6.1.jar',
    'slf4j-api-2.0.7.jar',
    'slf4j-nop-2.0.7.jar',
  ]);
  assert.ok(fs.existsSync(path.join(__dirname, '..', 'helper', 'src', 'studio', 'dolphindb', 'DolphinDBHelper.java')));
  assert.ok(fs.existsSync(path.join(__dirname, '..', 'vendor', 'LICENSES.md')));
  // No native code: the jars hold only classes and resources (the names in
  // each zip's central directory).
  const entries = (file) => {
    const bytes = fs.readFileSync(file);
    const names = [];
    for (let at = bytes.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02])); at >= 0; at = bytes.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]), at + 4)) {
      const length = bytes.readUInt16LE(at + 28);
      names.push(bytes.subarray(at + 46, at + 46 + length).toString('utf8'));
    }
    return names;
  };
  HELPER_JARS.forEach((jar) => {
    const names = entries(jar);
    assert.ok(names.some((name) => name.endsWith('.class')), jar);
    assert.deepEqual(names.filter((name) => /\.(so|dll|dylib|jnilib)$/i.test(name)), [], jar);
  });
});

// --------------------------------------------------------- settings

test('what the helper is told: trimmed settings and a timeout', () => {
  assert.deepEqual(toHelperConn(conn({ host: ' h ', port: '', username: ' admin ', queryTimeout: '30' })), {
    host: 'h',
    port: 8848,
    user: 'admin',
    password: 'secret',
    queryTimeout: 30,
  });
  assert.equal(toHelperConn(conn({ queryTimeout: -3 })).queryTimeout, 0);
  assert.equal(toHelperConn(conn({ password: undefined })).password, '');
});

test('validate: host, port and the timeout', async () => {
  await validate(conn());
  await assert.rejects(validate(conn({ host: '' })), /Host is required/);
  await assert.rejects(validate(conn({ host: 'ws://h:8848' })), /no ws:\/\//);
  await assert.rejects(validate(conn({ port: 'x' })), /Port must be/);
  await assert.rejects(validate(conn({ port: 70000 })), /Port must be/);
  await assert.rejects(validate(conn({ queryTimeout: '1.5' })), /whole number of seconds/);
  await validate(conn({ queryTimeout: '' }));
  await validate(conn({ port: '' }));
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
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'dolphindb-jdk-'));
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
  const running = runHelper(fake.java, { action: 'query', script: '1' }, { onCancelable: (fn) => (cancel = fn), killAfterMs: 200 });
  while (!fake.read('request.json')) await wait(20);
  cancel();
  assert.deepEqual(await running, { ok: false, error: 'Query cancelled' });
  assert.ok(Date.now() - started < 5000);
  for (let i = 0; i < 50 && !fake.read('later.txt'); i += 1) await wait(20);
  assert.equal(fake.read('later.txt'), '{"action":"cancel"}\n');
});

test("runHelper: an exit without an answer shows stderr without Java's notices; a timeout", posixOnly, async () => {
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

// --------------------------------------- the row cap and the Data tree's SQL

test('notebook cells: the wrapper is taken off and the cap goes to the helper', () => {
  assert.deepEqual(studioPaging('SELECT * FROM (\nselect * from t order by ts desc // latest\n) AS rs_result LIMIT 500'), {
    text: 'select * from t order by ts desc // latest',
    cap: 500,
  });
  assert.deepEqual(studioPaging('SELECT * FROM (\n1..10;\n) AS rs_result LIMIT 5'), { text: '1..10', cap: 5 });
  assert.deepEqual(studioPaging('select 1'), { text: 'select 1', cap: null });
  assert.deepEqual(studioPaging(undefined), { text: undefined, cap: null });
});

test("the Data tree menu's SQL becomes DolphinDB's: loadTable, shared names, count, _\"column\"", () => {
  assert.equal(
    treeSql('SELECT *\nFROM "dfs://studio_demo".trades\nLIMIT 100;'),
    'SELECT *\nFROM loadTable("dfs://studio_demo", "trades")\nLIMIT 100;',
  );
  assert.equal(
    treeSql('SELECT COUNT(*) AS total_rows\nFROM "dfs://studio_demo"."order";'),
    'SELECT count(*) AS total_rows\nFROM loadTable("dfs://studio_demo", "order");',
  );
  assert.equal(
    treeSql('SELECT DISTINCT "date"\nFROM "dfs://studio_demo".trades\nLIMIT 100;'),
    'SELECT DISTINCT _"date"\nFROM loadTable("dfs://studio_demo", "trades")\nLIMIT 100;',
  );
  assert.equal(
    treeSql(`SELECT\n  "date",\n  COUNT(*) AS total_rows\nFROM "${SHARED_SCHEMA}".ticks\nGROUP BY "date"\nORDER BY total_rows DESC;`),
    'SELECT\n  _"date",\n  count(*) AS total_rows\nFROM ticks\nGROUP BY _"date"\nORDER BY total_rows DESC;',
  );
  assert.equal(treeSql(`SELECT * FROM "${SHARED_SCHEMA}"."odd name" LIMIT 1`), 'SELECT * FROM objByName("odd name", true) LIMIT 1');
  assert.equal(
    treeSql('INSERT INTO "dfs://a\\\\b".t ("date", sym)\nVALUES (?, ?);'),
    'INSERT INTO loadTable("dfs://a\\\\\\\\b", "t") (_"date", sym)\nVALUES (?, ?);',
  );
  // Without a Data tree name, the text is sent as typed.
  const typed = 'select * from t where s = "date" and COUNT(*) > 0';
  assert.equal(treeSql(typed), typed);
  // A non-reserved double-quoted text stays a string.
  assert.equal(treeSql('SELECT * FROM "dfs://d".t WHERE sym = "AAPL"'), 'SELECT * FROM loadTable("dfs://d", "t") WHERE sym = "AAPL"');
  assert.equal(treeSql(undefined), undefined);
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

test("a query: the script as typed, the row cap, rows as objects with DolphinDB's types", async () => {
  const seen = [];
  const c = connector(
    {
      ok: true,
      fields: [{ name: 'ts', type: 'TIMESTAMP' }, { name: 'price', type: 'DOUBLE' }, { name: 'price', type: 'DOUBLE' }],
      rows: [['2026-01-02 09:30:00.123', 1.5, 2], ['2026-01-02 09:31:00.000', null, 3]],
      rowCount: 2,
      truncated: false,
      form: 'TABLE',
    },
    seen,
  );
  const ctx = { onCancelable: () => {} };
  const result = await c.query(conn(), 'SELECT * FROM (\nselect ts, price, price from t\n) AS rs_result LIMIT 2', ctx);
  assert.deepEqual(result, {
    success: true,
    data: [
      { ts: '2026-01-02 09:30:00.123', price: 1.5, price_2: 2 },
      { ts: '2026-01-02 09:31:00.000', price: null, price_2: 3 },
    ],
    fields: [{ name: 'ts', type: 'TIMESTAMP' }, { name: 'price', type: 'DOUBLE' }, { name: 'price_2', type: 'DOUBLE' }],
    rowCount: 2,
  });
  assert.equal(seen[0].java, '/jdk/bin/java');
  assert.equal(seen[0].request.action, 'query');
  assert.equal(seen[0].request.script, 'select ts, price, price from t');
  assert.equal(seen[0].request.maxRows, 2);
  assert.deepEqual(seen[0].request.conn, { host: 'ddb.example.com', port: 8848, user: 'admin', password: 'secret', queryTimeout: 0 });
  assert.equal(seen[0].options.onCancelable, ctx.onCancelable);
  await c.query(conn(), 'x = 1; y = 2\nx + y', {});
  assert.equal(seen[1].request.script, 'x = 1; y = 2\nx + y');
  assert.equal(seen[1].request.maxRows, MAX_ROWS);
  await c.query(conn(), 'SELECT * FROM (\nselect * from t\n) AS rs_result LIMIT 50000', {});
  assert.equal(seen[2].request.maxRows, MAX_ROWS);
});

test('a script without a value gives no rows; an empty run asks nothing', async () => {
  const seen = [];
  const c = connector({ ok: true, fields: [], rows: [], rowCount: 0, form: 'VOID' }, seen);
  assert.deepEqual(await c.query(conn(), 'share table(1 2 as a) as s', {}), { success: true, data: [], fields: [], rowCount: 0 });
  assert.deepEqual(await c.query(conn(), ' // nothing\n/* at all */', {}), { success: true, data: [], fields: [], rowCount: 0 });
  assert.equal(seen.length, 1);
});

test("the Data tree menu's SQL is rewritten before it is sent", async () => {
  const seen = [];
  const c = connector({ ok: true, fields: [], rows: [] }, seen);
  await c.query(conn(), 'SELECT *\nFROM "dfs://demo".trades\nLIMIT 100;', {});
  assert.equal(seen[0].request.script, 'SELECT *\nFROM loadTable("dfs://demo", "trades")\nLIMIT 100;');
});

test("errors: the server's message without the echo of the script, with hints; Stop and timeout as they are", async () => {
  const c = connector((request) => ({
    ok: false,
    error: /WAIT/.test(request.script)
      ? 'Query cancelled'
      : /SLOW/.test(request.script)
        ? 'Query timeout: the job ran longer than 5 s and was cancelled on the server'
        : /COUNT/.test(request.script)
          ? "127.0.0.1:8848 Server response: Syntax Error: [line #1] Can't recognize function COUNT script: SELECT COUNT(x) FROM t"
          : '127.0.0.1:8848 Server response: select [1073741824] * from "dfs://d"."t" => getMember method not supported script: select * from "dfs://d"."t"',
  }));
  const count = await c.query(conn(), 'SELECT COUNT(x) FROM t', {});
  assert.equal(count.success, false);
  assert.equal(count.error.split('\n')[0], "Syntax Error: [line #1] Can't recognize function COUNT");
  assert.match(count.error, /function names are case-sensitive and lower case/);
  const member = await c.query(conn(), 'select * from "dfs://d"."t" where x = 1 and "dfs://d".y', {});
  assert.match(member.error, /^select \[1073741824\] \* from "dfs:\/\/d"\."t" => getMember method not supported\n/);
  assert.match(member.error, /loadTable\("dfs:\/\/<database>", "<table>"\)/);
  assert.deepEqual(await c.query(conn(), 'WAIT', {}), { success: false, error: 'Query cancelled' });
  assert.deepEqual(await c.query(conn({ queryTimeout: 5 }), 'SLOW', {}), {
    success: false,
    error: 'Query timeout: the job ran longer than 5 s and was cancelled on the server',
  });
});

test('Test Connection: validates, signs in through the helper, explains failures', async () => {
  const seen = [];
  assert.equal(await connector({ ok: true, server: '3.00.6.4 2026.10.20 LINUX x86_64' }, seen).test(conn()), true);
  assert.equal(seen[0].request.action, 'test');
  assert.equal(seen[0].options.timeoutMs, 60000);
  await assert.rejects(connector({ ok: true }).test(conn({ host: '' })), /Host is required/);
  await assert.rejects(
    connector({ ok: false, error: 'Could not connect to DolphinDB at h:8848 (ConnectException: Connection refused)' }).test(conn()),
    /Connection refused\)\nIs the DolphinDB server \(or data node\) running/,
  );
  await assert.rejects(
    connector({ ok: false, error: '127.0.0.1:8848 Server response: The user name or password is incorrect. function: login' }).test(conn()),
    (error) => {
      assert.equal(error.message, 'The user name or password is incorrect.\nCheck the user and password (a new server has the user admin).');
      return true;
    },
  );
  const noJava = makeConnector({ resolveJava: async () => { throw new Error(NO_JAVA); }, runHelper: async () => ({ ok: true }) });
  await assert.rejects(noJava.test(conn()), /No Java 11 or later was found/);
  assert.match((await noJava.query(conn(), '1', {})).error, /No Java 11 or later was found/);
});

test('the Data tree: DFS databases as schemas, shared tables under (shared), columns in order', async () => {
  const seen = [];
  const row = (kind, db, tbl, col, typ, pos) => ({ kind, db, tbl, col, typ, pos, note: null, part: kind === 'dfs' ? 'date' : null });
  const c = connector(
    {
      ok: true,
      columns: [
        row('dfs', 'dfs://market', 'trades', 'sym', 'SYMBOL', 1),
        row('dfs', 'dfs://market', 'trades', 'date', 'DATE', 0),
        row('dfs', 'dfs://market', 'trades', 'price', 'DOUBLE', 2),
        row('dfs', 'dfs://market', 'quotes', 'bid', 'DECIMAL64(4)', 0),
        { kind: 'db', db: 'dfs://empty', tbl: '', col: '', typ: '', pos: 0 },
        { kind: 'error', db: 'dfs://secret', tbl: 't', col: '', typ: '', pos: 0, note: 'No access' },
        row('shared', null, 'ticks', 'ts', 'TIMESTAMP', 0),
      ],
    },
    seen,
  );
  const { tables } = await c.extractSchema(conn());
  assert.equal(seen[0].request.action, 'schema');
  assert.equal(seen[0].options.timeoutMs, 180000);
  assert.deepEqual(tables.map((t) => `${t.schema}|${t.name}|${t.type}`), [
    'dfs://market|trades|TABLE',
    'dfs://market|quotes|TABLE',
    `${SHARED_SCHEMA}|ticks|TABLE`,
  ]);
  assert.deepEqual(tables[0].columns.map((col) => [col.name, col.typeName, col.ordinalPosition]), [
    ['date', 'DATE', 1],
    ['sym', 'SYMBOL', 2],
    ['price', 'DOUBLE', 3],
  ]);
  assert.equal(tables[0].columns[0].primaryKey, false);
  assert.equal(tables[0].columns[0].nullable, true);
  assert.deepEqual(tables[0].columns[0].foreignKeys, []);
  assert.deepEqual(toTables({}), []);
  await assert.rejects(connector({ ok: false, error: 'h:1 Server response: Not granted to read script: x' }).extractSchema(conn()), /Not granted to read\nThe signed-in user lacks/);
});

// ------------------------------------------------------------ others

test('sameTarget, nameHint, the agent hint and repeated names', () => {
  assert.equal(sameTarget(conn(), conn({ host: 'DDB.example.com', username: 'other' })), true);
  assert.equal(sameTarget(conn(), conn({ port: 8849 })), false);
  assert.equal(nameHint(conn()), 'ddb.example.com-8848');
  assert.match(agentHint(), /DolphinDB/);
  assert.match(agentHint(), /loadTable\("dfs:\/\/<database>", "<table>"\)/);
  assert.match(agentHint(), /case-sensitive/);
  assert.deepEqual(uniqueNames([{ name: '' }, { name: '1' }, { name: '1' }, {}]), ['label', '1', '1_2', 'column4']);
  assert.equal(messageOf(''), 'Unknown error');
});

// ------------------------------------- the real helper, when Java is here

const java = (() => {
  const answer = spawnSync(process.env.JAVA_HOME ? path.join(process.env.JAVA_HOME, 'bin', 'java') : 'java', ['-version'], { encoding: 'utf8' });
  const version = javaVersionOf(`${answer.stdout || ''}${answer.stderr || ''}`);
  return version && version >= 11 ? (process.env.JAVA_HOME ? path.join(process.env.JAVA_HOME, 'bin', 'java') : 'java') : null;
})();
const withJava = { skip: java ? false : 'no Java 11+ on this computer' };

test('the real helper answers a refused port and a request that is not JSON', withJava, async () => {
  const refused = await runHelper(java, { action: 'test', conn: { host: '127.0.0.1', port: 1, user: 'admin', password: 'x' } }, { timeoutMs: 30000 });
  assert.deepEqual(refused.ok, false);
  assert.match(refused.error, /^Could not connect to DolphinDB at 127\.0\.0\.1:1 \(ConnectException: Connection refused/);
  const unknown = await runHelper(java, { action: 'nope', conn: { host: '127.0.0.1', port: 1 } }, { timeoutMs: 30000 });
  assert.match(unknown.error, /Could not connect to DolphinDB/);
});
