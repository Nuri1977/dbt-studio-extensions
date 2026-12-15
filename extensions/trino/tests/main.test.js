// The main half against a stand-in coordinator (tests/fakeTrino.js) that
// speaks the Trino client protocol over real HTTP and HTTPS.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const extension = require('../main.js');
const fake = require('./fakeTrino.js');

const {
  descriptor,
  dbtSupport,
  rosettaSupport,
  validate,
  query,
  extractSchema,
  listCatalogs,
  listSchemas,
  sameTarget,
  parseSessionProperties,
  parseJson,
  parseAuthenticate,
  stripStatement,
  hooks,
  oauthTokens,
} = extension.internals;

// No real waiting in tests.
hooks.sleep = () => new Promise((resolve) => setImmediate(resolve));

const conn = (port, extra = {}) => ({
  type: 'trino',
  name: 'local',
  server: 'trino',
  host: '127.0.0.1',
  port,
  https: false,
  catalog: 'hive',
  schema: 'sales',
  authType: 'none',
  username: 'nuri',
  ...extra,
});

const columns = (...names) => names.map((name) => ({ name, type: 'varchar' }));

test('runs a statement across pages, with the session headers', async () => {
  const server = await fake.start({
    respond: () => [
      { stats: { state: 'QUEUED' } },
      { columns: [{ name: 'id', type: 'bigint' }, { name: 'name', type: 'varchar' }], data: [[1, 'a']] },
      { data: [[2, 'b']] },
      { stats: { state: 'FINISHED' } },
    ],
  });
  try {
    const result = await query(
      conn(server.port, { role: 'analyst', sessionProperties: 'query_max_run_time=1h, hive.compression_codec=ZSTD' }),
      'SELECT id, name FROM orders;  ',
      {},
    );
    assert.equal(result.success, true, result.error);
    assert.deepEqual(result.data, [{ id: 1, name: 'a' }, { id: 2, name: 'b' }]);
    assert.deepEqual(result.fields.map((field) => field.name), ['id', 'name']);
    assert.equal(result.fields[0].dataTypeName, 'bigint');
    assert.equal(result.rowCount, 2);

    const post = server.log[0];
    assert.equal(post.method, 'POST');
    assert.equal(post.body, 'SELECT id, name FROM orders');
    assert.equal(post.headers['x-trino-user'], 'nuri');
    assert.equal(post.headers['x-trino-catalog'], 'hive');
    assert.equal(post.headers['x-trino-schema'], 'sales');
    assert.equal(post.headers['x-trino-source'], 'rosetta-dbt-studio');
    assert.equal(post.headers['x-trino-role'], 'system=ROLE{analyst}');
    assert.equal(post.headers['x-trino-session'], 'query_max_run_time=1h,hive.compression_codec=ZSTD');
    assert.equal(post.headers.authorization, undefined);
    assert.equal(server.log.filter((entry) => entry.method === 'GET').length, 3);
  } finally {
    await server.close();
  }
});

test('returns Trino\'s error with its line and column', async () => {
  const server = await fake.start({
    respond: () => [
      { stats: { state: 'QUEUED' } },
      {
        error: {
          message: "line 1:15: Table 'hive.sales.nope' does not exist",
          errorName: 'TABLE_NOT_FOUND',
          errorLocation: { lineNumber: 1, columnNumber: 15 },
        },
      },
    ],
  });
  try {
    const result = await query(conn(server.port), 'SELECT * FROM nope', {});
    assert.equal(result.success, false);
    assert.equal(result.error, "line 1:15: Table 'hive.sales.nope' does not exist (line 1, column 15)");
  } finally {
    await server.close();
  }
});

test('retries 503 and 429 answers as the protocol asks', async () => {
  const waits = [];
  const sleep = hooks.sleep;
  hooks.sleep = (ms) => {
    waits.push(ms);
    return sleep(ms);
  };
  const server = await fake.start({
    respond: () => [
      { stats: {} },
      { httpStatus: 503, columns: columns('x'), data: [['one']] },
      { httpStatus: 429, httpHeaders: { 'Retry-After': '2' }, data: [['two']] },
    ],
  });
  try {
    const result = await query(conn(server.port), 'SELECT x FROM t', {});
    assert.equal(result.success, true, result.error);
    assert.deepEqual(result.data, [{ x: 'one' }, { x: 'two' }]);
    assert.deepEqual(waits, [100, 2000]);
  } finally {
    hooks.sleep = sleep;
    await server.close();
  }
});

test('Stop cancels the query on the server', async () => {
  const pages = [{ stats: { state: 'RUNNING' } }];
  for (let i = 0; i < 200; i += 1) pages.push({ hold: true });
  const server = await fake.start({ respond: () => pages.map((page) => ({ ...page })) });
  try {
    let cancel = null;
    const running = query(conn(server.port), 'SELECT count(*) FROM huge', {
      onCancelable: (fn) => {
        cancel = fn;
      },
    });
    await new Promise((resolve) => setTimeout(resolve, 120));
    assert.equal(typeof cancel, 'function');
    cancel();
    const result = await running;
    assert.deepEqual(result, { success: false, error: 'Query cancelled' });
    await new Promise((resolve) => setTimeout(resolve, 50));
    assert.ok(server.log.some((entry) => entry.method === 'DELETE'), 'DELETE sent');
    assert.equal(server.queries.get('q1').cancelled, true);
  } finally {
    await server.close();
  }
});

test('sends HTTP basic, JWT and Presto headers', async () => {
  const server = await fake.start({ respond: () => [{ columns: columns('ok'), data: [['y']] }] });
  try {
    await query(conn(server.port, { authType: 'password', password: 'p@ss:word' }), 'SELECT 1', {});
    assert.equal(
      server.log[0].headers.authorization,
      `Basic ${Buffer.from('nuri:p@ss:word').toString('base64')}`,
    );

    await query(conn(server.port, { authType: 'jwt', token: 'aaa.bbb.ccc', username: '' }), 'SELECT 1', {});
    assert.equal(server.log[1].headers.authorization, 'Bearer aaa.bbb.ccc');
    assert.equal(server.log[1].headers['x-trino-user'], undefined);

    await query(conn(server.port, { server: 'presto', authType: 'oauth' }), 'SELECT 1', {});
    const presto = server.log[2].headers;
    assert.equal(presto['x-presto-user'], 'nuri');
    assert.equal(presto['x-presto-catalog'], 'hive');
    assert.equal(presto['x-trino-user'], undefined);
    // OAuth is not offered for Presto: no sign-in is tried.
    assert.equal(presto.authorization, undefined);
  } finally {
    await server.close();
  }
});

test('OAuth 2.0: opens the sign-in page, waits for the token, then retries', async () => {
  oauthTokens.clear();
  const opened = [];
  const open = hooks.openBrowser;
  hooks.openBrowser = async (url) => {
    opened.push(url);
  };
  let polls = 0;
  const server = await fake.start({
    respond: () => [{ columns: columns('ok'), data: [['signed in']] }],
    onRequest: (entry, reply, base) => {
      if (entry.url === '/v1/statement' && entry.headers.authorization !== 'Bearer tok-123') {
        reply(401, '', {
          'WWW-Authenticate': `Bearer x_redirect_server="${base}/oauth2/token/initiate/abc", x_token_server="${base}/oauth2/token/abc"`,
        });
        return true;
      }
      if (entry.url === '/oauth2/token/abc') {
        polls += 1;
        reply(200, polls < 3 ? { nextUri: `${base}/oauth2/token/abc` } : { token: 'tok-123' });
        return true;
      }
      return false;
    },
  });
  try {
    const target = conn(server.port, { authType: 'oauth' });
    const result = await query(target, 'SELECT 1', {});
    assert.equal(result.success, true, result.error);
    assert.deepEqual(result.data, [{ ok: 'signed in' }]);
    assert.deepEqual(opened, [`http://127.0.0.1:${server.port}/oauth2/token/initiate/abc`]);
    assert.equal(polls, 3);

    // The token is kept for the next statement: no second sign-in.
    await query(target, 'SELECT 2', {});
    assert.equal(opened.length, 1);
  } finally {
    hooks.openBrowser = open;
    oauthTokens.clear();
    await server.close();
  }
});

test('OAuth 2.0: a server without the token endpoint gets a clear message', async () => {
  const server = await fake.start({
    respond: () => ({ status: 401, headers: { 'WWW-Authenticate': 'Basic realm="Trino"' } }),
  });
  try {
    const result = await query(conn(server.port, { authType: 'oauth' }), 'SELECT 1', {});
    assert.equal(result.success, false);
    assert.match(result.error, /did not offer OAuth 2.0/);
    const basic = await query(conn(server.port, { authType: 'password', password: 'x' }), 'SELECT 1', {});
    assert.match(basic.error, /refused the sign-in \(401\)/);
  } finally {
    await server.close();
  }
});

test('keeps big integers, names repeated columns and shows nested values as JSON', async () => {
  const raw = '{"id":"q1","columns":[{"name":"id","type":"bigint"},{"name":"id","type":"bigint"},{"name":"m","type":"map(varchar,integer)"},{"name":"_col3","type":"array(integer)"}],"data":[[9007199254740993,1,{"a":1},[1,2]]]}';
  const server = await fake.start({
    respond: () => [{}],
    onRequest: (entry, reply) => {
      if (entry.method === 'POST') {
        reply(200, raw);
        return true;
      }
      return false;
    },
  });
  try {
    const result = await query(conn(server.port), 'SELECT ...', {});
    assert.equal(result.success, true, result.error);
    assert.deepEqual(result.data, [{ id: '9007199254740993', id_2: 1, m: '{"a":1}', _col3: '[1,2]' }]);
  } finally {
    await server.close();
  }
});

test('a statement without rows reports its update count', async () => {
  const server = await fake.start({
    respond: () => [{ stats: {} }, { updateType: 'DELETE', updateCount: 7 }],
  });
  try {
    const result = await query(conn(server.port), 'DELETE FROM t WHERE x = 1', {});
    assert.deepEqual(result, { success: true, data: [], fields: [], rowCount: 7 });
  } finally {
    await server.close();
  }
});

test('reads the catalog\'s tables and columns for the Data tree', async () => {
  const seen = [];
  const server = await fake.start({
    respond: (sql) => {
      seen.push(sql);
      if (/information_schema"?\.tables/.test(sql)) {
        return [
          {
            columns: columns('table_schema', 'table_name', 'table_type'),
            data: [
              ['sales', 'orders', 'BASE TABLE'],
              ['sales', 'orders_v', 'VIEW'],
            ],
          },
        ];
      }
      return [
        {
          columns: columns('table_schema', 'table_name', 'column_name', 'data_type', 'ordinal_position', 'is_nullable'),
          data: [
            ['sales', 'orders', 'id', 'bigint', 1, 'NO'],
            ['sales', 'orders', 'note', 'varchar', 2, 'YES'],
            ['sales', 'orders_v', 'id', 'bigint', 1, 'YES'],
          ],
        },
      ];
    },
  });
  try {
    const { tables } = await extractSchema(conn(server.port, { catalog: 'my"lake', schemaFilter: "sales, o'brien" }));
    assert.equal(tables.length, 2);
    assert.deepEqual(
      tables.map((table) => [table.schema, table.name, table.type, table.columns.length]),
      [
        ['sales', 'orders', 'TABLE', 2],
        ['sales', 'orders_v', 'VIEW', 1],
      ],
    );
    assert.equal(tables[0].columns[0].nullable, false);
    assert.equal(tables[0].columns[1].nullable, true);
    assert.equal(tables[0].columns[1].typeName, 'varchar');
    assert.match(seen[0], /FROM "my""lake"\.information_schema\.tables WHERE table_schema IN \('sales', 'o''brien'\)/);

    await extractSchema(conn(server.port));
    assert.match(seen[2], /table_schema NOT IN \('information_schema'\)/);
  } finally {
    await server.close();
  }
});

test('lists catalogs and schemas for the form without a session catalog', async () => {
  const server = await fake.start({
    respond: (sql) =>
      sql === 'SHOW CATALOGS'
        ? [{ columns: columns('Catalog'), data: [['tpch'], ['hive'], ['system']] }]
        : [{ columns: columns('Schema'), data: [['tiny'], ['information_schema'], ['sf1']] }],
  });
  try {
    assert.deepEqual(await listCatalogs(conn(server.port, { catalog: '' })), ['hive', 'system', 'tpch']);
    assert.equal(server.log[0].headers['x-trino-catalog'], undefined);
    assert.deepEqual(await listSchemas(conn(server.port), 'tpch'), ['information_schema', 'sf1', 'tiny']);
    assert.equal(server.log[1].body, 'SHOW SCHEMAS FROM "tpch"');
    await assert.rejects(listSchemas(conn(server.port, { catalog: '' }), ''), /Pick a catalog first/);
  } finally {
    await server.close();
  }
});

test('test() runs SELECT 1 and reports the server\'s message', async () => {
  const server = await fake.start({ respond: () => [{ columns: [{ name: '_col0', type: 'integer' }], data: [[1]] }] });
  try {
    assert.equal(await extension.internals.test(conn(server.port)), true);
  } finally {
    await server.close();
  }
  await assert.rejects(extension.internals.test(conn(1)), /ECONNREFUSED/);
});

// A self-signed certificate for 127.0.0.1, made with openssl when it is there.
const makeCertificate = () => {
  try {
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'trino-tls-'));
    const key = path.join(folder, 'key.pem');
    const cert = path.join(folder, 'cert.pem');
    execFileSync(
      'openssl',
      ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', key, '-out', cert, '-days', '2',
        '-subj', '/CN=127.0.0.1', '-addext', 'subjectAltName=IP:127.0.0.1'],
      { stdio: 'ignore' },
    );
    return { key: fs.readFileSync(key), cert: fs.readFileSync(cert), certPath: cert };
  } catch {
    return null;
  }
};

test('HTTPS: verifies the certificate, takes a CA file, or skips the check', async (t) => {
  const tls = makeCertificate();
  if (!tls) {
    t.skip('openssl is not available');
    return;
  }
  const server = await fake.start({
    tls: { key: tls.key, cert: tls.cert },
    respond: () => [{ columns: columns('ok'), data: [['tls']] }],
  });
  try {
    const secure = conn(server.port, { https: true, authType: 'password', password: 'x' });
    const strict = await query(secure, 'SELECT 1', {});
    assert.equal(strict.success, false);
    assert.match(strict.error, /self[- ]signed|certificate/i);

    const withCa = await query({ ...secure, caCertPath: tls.certPath }, 'SELECT 1', {});
    assert.deepEqual(withCa.data, [{ ok: 'tls' }], withCa.error);

    const unchecked = await query({ ...secure, verifyTls: false }, 'SELECT 1', {});
    assert.deepEqual(unchecked.data, [{ ok: 'tls' }], unchecked.error);

    const missing = await query({ ...secure, caCertPath: '/nope/ca.pem' }, 'SELECT 1', {});
    assert.match(missing.error, /Cannot read the CA certificate file/);
  } finally {
    await server.close();
  }
});

test('validate', async () => {
  await assert.rejects(validate({ catalog: 'c' }), /Host is required/);
  await assert.rejects(validate({ host: 'https://x.io', catalog: 'c' }), /host name only/);
  await assert.rejects(validate({ host: 'x', port: 'abc', catalog: 'c' }), /Port must be a number/);
  await assert.rejects(validate({ host: 'x' }), /Catalog is required/);
  await assert.rejects(validate({ host: 'x', catalog: 'c' }), /Username is required/);
  await assert.rejects(validate({ host: 'x', catalog: 'c', authType: 'jwt', https: true }), /token \(JWT\) is required/);
  await assert.rejects(
    validate({ host: 'x', catalog: 'c', authType: 'password', username: 'u' }),
    /needs HTTPS/,
  );
  await assert.rejects(
    validate({ host: 'x', catalog: 'c', username: 'u', sessionProperties: 'nonsense' }),
    /must look like name=value/,
  );
  await validate({ host: 'x', catalog: 'c', username: 'u' });
  await validate({ host: 'a-b.trino.galaxy.starburst.io', server: 'starburst-galaxy', catalog: 'c', authType: 'password', username: 'u@x.com/accountadmin' });
});

test('dbt profiles for each sign-in method', () => {
  const refs = { env: (field) => `{{ env_var("db-${field}-local") }}` };
  assert.deepEqual(
    dbtSupport.toProfileOutput(
      { host: 'trino.local', port: 8080, catalog: 'hive', schema: 'dbt', authType: 'none', username: 'nuri' },
      refs,
    ),
    {
      type: 'trino',
      method: 'none',
      host: 'trino.local',
      port: 8080,
      database: 'hive',
      schema: 'dbt',
      http_scheme: 'http',
      user: '{{ env_var("db-user-local") }}',
      cert: true,
      threads: 4,
    },
  );
  assert.deepEqual(
    dbtSupport.toProfileOutput(
      {
        server: 'starburst-galaxy',
        host: 'acme-main.trino.galaxy.starburst.io',
        catalog: 'lake',
        schema: 'dbt',
        authType: 'password',
        username: 'me@acme.com/accountadmin',
        role: 'analyst',
        sessionProperties: 'query_max_run_time=4h',
      },
      refs,
    ),
    {
      type: 'trino',
      method: 'ldap',
      host: 'acme-main.trino.galaxy.starburst.io',
      port: 443,
      database: 'lake',
      schema: 'dbt',
      http_scheme: 'https',
      user: '{{ env_var("db-user-local") }}',
      password: '{{ env_var("db-password-local") }}',
      cert: true,
      roles: { system: 'analyst' },
      session_properties: { query_max_run_time: '4h' },
      threads: 4,
    },
  );
  const jwt = dbtSupport.toProfileOutput(
    { host: 'h', https: true, catalog: 'c', schema: 's', authType: 'jwt', token: 't', verifyTls: false },
    refs,
  );
  assert.equal(jwt.method, 'jwt');
  assert.equal(jwt.jwt_token, '{{ env_var("db-token-local") }}');
  assert.equal(jwt.user, undefined);
  assert.equal(jwt.cert, false);
  assert.equal(jwt.suppress_cert_warning, true);
  const oauth = dbtSupport.toProfileOutput(
    { host: 'h', https: true, catalog: 'c', schema: 's', authType: 'oauth', caCertPath: '/certs/ca.pem' },
    refs,
  );
  assert.equal(oauth.method, 'oauth');
  assert.equal(oauth.cert, '/certs/ca.pem');
  assert.equal(oauth.password, undefined);
});

test('reads a dbt-trino profile back', () => {
  assert.deepEqual(
    dbtSupport.fromProfileOutput({
      type: 'trino',
      method: 'ldap',
      user: 'me@acme.com/accountadmin',
      password: '{{ env_var("x") }}',
      host: 'acme-main.trino.galaxy.starburst.io',
      port: 443,
      database: 'lake',
      schema: 'dbt',
      roles: { system: 'analyst' },
      session_properties: { query_max_run_time: '4h' },
    }),
    {
      server: 'starburst-galaxy',
      host: 'acme-main.trino.galaxy.starburst.io',
      https: true,
      port: 443,
      catalog: 'lake',
      schema: 'dbt',
      authType: 'password',
      verifyTls: true,
      username: 'me@acme.com/accountadmin',
      role: 'analyst',
      sessionProperties: 'query_max_run_time=4h',
    },
  );
  const oauth = dbtSupport.fromProfileOutput({ method: 'oauth_console', host: 'h', catalog: 'c', schema: 's', port: 443 });
  assert.equal(oauth.authType, 'oauth');
  assert.equal(oauth.catalog, 'c');
  const plain = dbtSupport.fromProfileOutput({ method: 'none', user: '{{ env_var("u") }}', host: 'h', port: 8080, database: 'c', schema: 's', cert: false });
  assert.equal(plain.https, false);
  assert.equal(plain.username, undefined);
  assert.equal(plain.verifyTls, false);
});

test('JDBC URLs for the Rosetta CLI', () => {
  const refs = { ref: (field) => `\${db-${field}-local}` };
  assert.equal(
    rosettaSupport.toJdbcUrl({ host: 'h', port: 8080, catalog: 'hive', schema: 'sales', username: 'u' }, refs),
    'jdbc:trino://h:8080/hive/sales?source=rosetta-dbt-studio',
  );
  assert.equal(
    rosettaSupport.toJdbcUrl(
      {
        host: 'h',
        https: true,
        catalog: 'c',
        schema: 's',
        authType: 'jwt',
        verifyTls: false,
        role: 'analyst',
        sessionProperties: 'a=1, cat.b=2',
      },
      refs,
    ),
    'jdbc:trino://h:443/c/s?SSL=true&SSLVerification=NONE&accessToken=${db-token-local}&roles=system:analyst&sessionProperties=a:1;cat.b:2&source=rosetta-dbt-studio',
  );
  assert.equal(
    rosettaSupport.toJdbcUrl({ host: 'h', https: true, catalog: 'c', authType: 'oauth', caCertPath: '/ca.pem' }, refs),
    'jdbc:trino://h:443/c?SSL=true&SSLTrustStorePath=/ca.pem&externalAuthentication=true&source=rosetta-dbt-studio',
  );
  assert.equal(
    rosettaSupport.toJdbcUrl({ server: 'presto', host: 'p', port: 8080, catalog: 'hive', schema: 'x' }, refs),
    'jdbc:presto://p:8080/hive/x',
  );
});

test('helpers', () => {
  assert.deepEqual(parseSessionProperties(' a=1,\n b = x=y '), [['a', '1'], ['b', 'x=y']]);
  assert.deepEqual(parseSessionProperties(''), []);
  assert.equal(parseJson('{"n":12345678901234567890,"d":1.5,"s":9007199254740991}').n, '12345678901234567890');
  assert.equal(parseJson('{"d":1.5}').d, 1.5);
  assert.deepEqual(
    parseAuthenticate('Bearer x_redirect_server="https://a/r", x_token_server="https://a/t"'),
    { redirect: 'https://a/r', token: 'https://a/t' },
  );
  assert.equal(stripStatement(' SELECT 1 ;\n; '), 'SELECT 1');
  assert.equal(sameTarget({ host: 'H', port: 8080, catalog: 'c' }, { host: 'h', catalog: 'c' }), true);
  assert.equal(sameTarget({ host: 'h', catalog: 'a' }, { host: 'h', catalog: 'b' }), false);
  assert.equal(descriptor.type, 'trino');
});

test('activate registers the connection and the form\'s two channels', () => {
  const registered = [];
  const channels = [];
  extension.activate({
    connections: { register: (item) => registered.push(item) },
    ipc: { handle: (channel) => channels.push(channel) },
    log: { info() {} },
  });
  assert.equal(registered.length, 1);
  assert.equal(registered[0].descriptor.type, 'trino');
  assert.equal(registered[0].descriptor.capabilities.dbt, true);
  assert.ok(registered[0].integrations['rosetta.dbt'].toProfileOutput);
  assert.ok(registered[0].integrations['rosetta.rosetta-cli'].toJdbcUrl);
  assert.deepEqual(channels, ['trino:list-catalogs', 'trino:list-schemas']);
});

test("notebooks: the LIMIT goes on the query, so Trino keeps its ORDER BY", () => {
  const { studioPaging } = extension.internals;
  const wrap = (q) => `SELECT * FROM (\n${q}\n) AS rs_result LIMIT 100001`;
  assert.equal(
    studioPaging(wrap('SELECT a FROM t ORDER BY a DESC')),
    'SELECT a FROM t ORDER BY a DESC\nLIMIT 100001',
  );
  assert.equal(studioPaging(wrap('SELECT a FROM t -- note')), 'SELECT a FROM t -- note\nLIMIT 100001');
  assert.equal(studioPaging(wrap('SELECT a FROM t LIMIT 5')), wrap('SELECT a FROM t LIMIT 5'));
  assert.equal(
    studioPaging('SELECT * FROM (SELECT a FROM t) AS subquery ORDER BY a LIMIT 50 OFFSET 100'),
    'SELECT * FROM (SELECT a FROM t) AS subquery ORDER BY a OFFSET 100 LIMIT 50',
  );
  assert.equal(studioPaging('SELECT 1'), 'SELECT 1');
});
