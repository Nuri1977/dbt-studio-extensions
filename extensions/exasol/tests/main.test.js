// The main half against a stand-in Exasol server (Exasol's WebSocket JSON
// API, served with the bundled `ws`): what Studio is given, the dbt profile,
// the JDBC URL, the login, results, fetch, cancel and errors.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const path = require('node:path');

const extension = require('../main.js');
const {
  descriptor,
  dbtSupport,
  rosettaSupport,
  validate,
  query,
  extractSchema,
  listSchemas,
  sameTarget,
  nameHint,
  agentHint,
  uniqueNames,
  typeLabel,
  toCell,
  withEmptyDefault,
  studioPaging,
  splitStatements,
  statementsOf,
  protectBigIntegers,
  parseMessage,
  socketUrl,
  closeAllClients,
  clients,
  MAX_ROWS,
} = extension.internals;

const WebSocket = require(path.join(__dirname, '..', 'vendor', 'ws.js'));

// ------------------------------------------------- a stand-in server

const keys = crypto.generateKeyPairSync('rsa', {
  modulusLength: 1024,
  publicKeyEncoding: { type: 'pkcs1', format: 'pem' },
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
});

// The password the client sent, decrypted. Node 20 refuses PKCS#1 v1.5
// private decryption, so the stand-in decrypts without padding and strips
// the v1.5 padding itself: 0x00 0x02 <nonzero bytes> 0x00 <message>.
const decryptPassword = (base64) => {
  const block = crypto.privateDecrypt(
    { key: keys.privateKey, padding: crypto.constants.RSA_NO_PADDING },
    Buffer.from(base64, 'base64'),
  );
  if (block[0] !== 0 || block[1] !== 2) return null;
  const end = block.indexOf(0, 2);
  return end < 10 ? null : block.subarray(end + 1).toString('utf8');
};

const ok = (responseData) => ({ status: 'ok', responseData });
const fail = (text, sqlCode = '42000') => ({ status: 'error', exception: { text, sqlCode } });
const resultSet = (columns, rows, extra) => ({
  resultType: 'resultSet',
  resultSet: {
    numColumns: columns.length,
    numRows: rows.length,
    numRowsInMessage: rows.length,
    columns,
    // Column-major, as Exasol sends it.
    data: columns.map((_, c) => rows.map((row) => row[c])),
    ...extra,
  },
});
const results = (...items) => ok({ results: items, numResults: items.length });
const col = (name, type = 'VARCHAR', extra) => ({ name, dataType: { type, ...extra } });

// `answer(command, client)` gives the answer to a command after the login:
// an object (sent as JSON), a string (sent as it is), or undefined for no
// answer. A statement 'WAIT' is answered only when abortQuery arrives.
const startServer = async (answer = () => results({ resultType: 'rowCount', rowCount: 0 })) => {
  const server = new WebSocket.Server({ port: 0, host: '127.0.0.1' });
  await new Promise((resolve) => server.once('listening', resolve));
  const state = { commands: [], logins: [], clients: [] };
  server.on('connection', (socket) => {
    const client = { socket, step: 'hello', waiting: null, commands: [] };
    state.clients.push(client);
    const reply = (message) => socket.send(typeof message === 'string' ? message : JSON.stringify(message));
    socket.on('message', (data) => {
      const command = JSON.parse(data.toString());
      client.commands.push(command);
      if (client.step === 'hello') {
        assert.equal(command.command, 'login');
        assert.equal(command.protocolVersion, 3);
        client.step = 'credentials';
        reply(ok({ publicKeyPem: keys.publicKey }));
        return;
      }
      if (client.step === 'credentials') {
        const login = { ...command, decrypted: decryptPassword(command.password) };
        state.logins.push(login);
        if (login.decrypted !== 'secret') {
          reply(fail('Connection exception - authentication failed.', '08004'));
          socket.close();
          return;
        }
        client.step = 'ready';
        reply(ok({ protocolVersion: 3, sessionId: 1884634275235364900, databaseName: 'DB' }));
        return;
      }
      state.commands.push(command);
      if (command.command === 'abortQuery') {
        if (client.waiting) {
          const stop = client.waiting;
          client.waiting = null;
          stop();
        }
        return;
      }
      if (command.command === 'disconnect') {
        reply(ok());
        return;
      }
      if (command.command === 'closeResultSet') {
        reply(ok());
        return;
      }
      if (command.command === 'execute' && command.sqlText === 'WAIT') {
        client.waiting = () => reply(fail('Client requested execution abort. (Session: 1)', 'R0003'));
        return;
      }
      const message = answer(command, client);
      if (message !== undefined) reply(message);
    });
  });
  const port = server.address().port;
  return {
    state,
    port,
    conn: (extra) => conn({ port, ...extra }),
    close: () =>
      new Promise((resolve) => {
        state.clients.forEach((client) => client.socket.terminate());
        server.close(() => resolve());
      }),
  };
};

const conn = (extra) => ({
  type: 'exasol',
  name: 'warehouse',
  host: '127.0.0.1',
  port: 8563,
  username: 'analyst',
  password: 'secret',
  schema: 'sales',
  // The stand-in server speaks plain WebSocket.
  encryption: false,
  verifyCertificate: false,
  fingerprint: '',
  schemaFilter: '',
  ...extra,
});

const refs = {
  env: (name) => `{{ env_var("db-${name}-warehouse") }}`,
  envInt: (name) => `{{ env_var("db-${name}-warehouse") | int }}`,
};

const statements = (state) => state.commands.filter((c) => c.command === 'execute').map((c) => c.sqlText);

test.afterEach(async () => {
  await closeAllClients();
});

// --------------------------------------------------------- activation

test('registers one connection with dbt and Rosetta support, and the schema picker', async () => {
  const registered = [];
  const handlers = {};
  extension.activate({
    connections: { register: (connection) => registered.push(connection) },
    ipc: { handle: (channel, fn) => { handlers[channel] = fn; } },
    log: { info() {} },
  });
  assert.equal(registered.length, 1);
  const [connection] = registered;
  assert.equal(connection.descriptor.type, 'exasol');
  assert.equal(connection.descriptor.displayName, 'Exasol');
  assert.equal(connection.descriptor.capabilities.dbt, true);
  assert.equal(connection.descriptor.lineageDialect, 'exasol');
  assert.deepEqual(connection.descriptor.sql.rules, { quote: 'double', folding: 'upper', limit: 'limit' });
  assert.equal(connection.integrations['rosetta.dbt'].adapterType, 'exasol');
  assert.equal(connection.integrations['rosetta.dbt'].adapterPackage, 'dbt-exasol');
  assert.equal(typeof connection.integrations['rosetta.rosetta-cli'].toJdbcUrl, 'function');
  ['validate', 'test', 'query', 'extractSchema', 'sameTarget', 'nameHint', 'agentHint', 'dispose'].forEach(
    (name) => assert.equal(typeof connection[name], 'function', name),
  );

  const server = await startServer((command) =>
    results(resultSet([col('SCHEMA_NAME')], [['DEMO'], ['SALES']])),
  );
  try {
    assert.deepEqual(await handlers['exasol:list-schemas']({}, server.conn({ schema: '' })), {
      ok: true,
      items: ['DEMO', 'SALES'],
    });
    assert.match(statements(server.state).pop(), /FROM SYS\.EXA_ALL_SCHEMAS/);
    // The picker opens no schema and closes its session.
    assert.equal(statements(server.state).some((sql) => /OPEN SCHEMA/.test(sql)), false);
    assert.equal(server.state.commands.at(-1).command, 'disconnect');
    assert.deepEqual(await handlers['exasol:list-schemas']({}, conn({ host: '' })), { ok: false, error: 'Host is required' });
    assert.deepEqual(await handlers['exasol:list-schemas']({}, undefined), { ok: false, error: 'Host is required' });
    const wrong = await handlers['exasol:list-schemas']({}, server.conn({ password: 'nope' }));
    assert.deepEqual(wrong, { ok: false, error: 'Connection exception - authentication failed.' });
  } finally {
    await server.close();
  }
});

test('the bundled WebSocket client loads and has what the extension uses', () => {
  assert.equal(typeof WebSocket, 'function');
  assert.equal(typeof WebSocket.Server, 'function');
  ['send', 'close', 'terminate', 'on', 'once', 'removeAllListeners'].forEach((name) =>
    assert.equal(typeof WebSocket.prototype[name], 'function', name),
  );
});

// ----------------------------------------------------------- validate

test('validate asks for the host, a port in range, the user, the schema and a well-formed fingerprint', async () => {
  await validate(conn());
  await validate(conn({ port: '' }));
  await validate(conn({ encryption: true, fingerprint: 'ab:'.repeat(32).slice(0, -1) }));
  await validate(conn({ encryption: true, fingerprint: 'nocertcheck' }));
  await assert.rejects(validate(conn({ host: ' ' })), /Host is required/);
  await assert.rejects(validate(conn({ host: 'h/ABC' })), /cannot contain spaces or slashes/);
  await assert.rejects(validate(conn({ port: 'abc' })), /Port must be a number/);
  await assert.rejects(validate(conn({ port: 70000 })), /Port must be a number/);
  await assert.rejects(validate(conn({ username: '' })), /User is required/);
  await assert.rejects(validate(conn({ schema: '  ' })), /Schema is required/);
  await assert.rejects(validate(conn({ encryption: true, fingerprint: 'XYZ' })), /64 hex characters/);
  await assert.rejects(validate(conn({ encryption: false, fingerprint: 'A'.repeat(64) })), /needs encryption/);
});

test('the WebSocket address follows the encryption setting', () => {
  assert.equal(socketUrl(conn({ encryption: true, host: 'exa.example.com' })), 'wss://exa.example.com:8563');
  assert.equal(socketUrl(conn({ encryption: undefined, port: '' })), 'wss://127.0.0.1:8563');
  assert.equal(socketUrl(conn()), 'ws://127.0.0.1:8563');
  assert.equal(socketUrl(conn({ host: '::1', encryption: true })), 'wss://[::1]:8563');
});

// ---------------------------------------------------------------- dbt

test('dbt profile keeps secrets out of the file', () => {
  const local = conn({ host: 'localhost', encryption: true, verifyCertificate: false });
  assert.deepEqual(dbtSupport.toProfileOutput(local, refs), {
    type: 'exasol',
    dsn: 'localhost:8563',
    user: '{{ env_var("db-user-warehouse") }}',
    // An empty default: Studio sets no variable for an empty password.
    password: '{{ env_var("db-password-warehouse", "") }}',
    dbname: 'DB',
    schema: 'sales',
    encryption: true,
    validate_server_certificate: false,
    threads: 4,
  });
  const verified = dbtSupport.toProfileOutput(conn({ host: 'exa.example.com', encryption: true, verifyCertificate: true, port: 9000 }), refs);
  assert.equal(verified.dsn, 'exa.example.com:9000');
  assert.equal(verified.validate_server_certificate, true);
  // A pinned fingerprint goes into the dsn, as pyexasol reads it, and
  // replaces the check against certificate authorities.
  const fp = 'ab'.repeat(32);
  const pinned = dbtSupport.toProfileOutput(conn({ encryption: true, verifyCertificate: true, fingerprint: fp }), refs);
  assert.equal(pinned.dsn, `127.0.0.1/${fp.toUpperCase()}:8563`);
  assert.equal(pinned.validate_server_certificate, false);
  assert.equal(dbtSupport.toProfileOutput(conn({ encryption: true, fingerprint: 'nocertcheck' }), refs).dsn, '127.0.0.1/nocertcheck:8563');
  const plain = dbtSupport.toProfileOutput(conn({ encryption: false, fingerprint: fp }), refs);
  assert.equal(plain.encryption, false);
  assert.equal(plain.dsn, '127.0.0.1:8563');
  assert.equal(plain.validate_server_certificate, false);
  assert.doesNotMatch(JSON.stringify(dbtSupport.toProfileOutput(conn(), refs)), /secret|analyst/);
});

test('a dbt profile reads back into a connection', () => {
  assert.deepEqual(
    dbtSupport.fromProfileOutput({
      type: 'exasol',
      dsn: 'exa.example.com:8563',
      user: 'dbt',
      password: '{{ env_var("EXA_PASSWORD") }}',
      dbname: 'DB',
      schema: 'analytics',
    }),
    {
      host: 'exa.example.com',
      port: 8563,
      schema: 'analytics',
      encryption: true,
      verifyCertificate: true,
      fingerprint: '',
      username: 'dbt',
    },
  );
  const pinned = dbtSupport.fromProfileOutput({
    dsn: 'exa1..3.example.com/0A1B:9563,exa5.example.com:9563',
    user: '{{ env_var("U") }}',
    schema: 's',
    validate_server_certificate: false,
  });
  assert.equal(pinned.host, 'exa1..3.example.com');
  assert.equal(pinned.port, 9563);
  assert.equal(pinned.fingerprint, '0A1B');
  assert.equal(pinned.verifyCertificate, false);
  assert.equal(pinned.username, undefined);
  const plain = dbtSupport.fromProfileOutput({ dsn: 'h', schema: 's', encryption: false });
  assert.equal(plain.port, 8563);
  assert.equal(plain.encryption, false);
  assert.equal(plain.verifyCertificate, false);
});

test('the password reference gets an empty default, other text is left alone', () => {
  assert.equal(withEmptyDefault('{{ env_var("db-password-x") }}'), '{{ env_var("db-password-x", "") }}');
  assert.equal(withEmptyDefault("{{ env_var('db-password-x') }}"), '{{ env_var("db-password-x", "") }}');
  assert.equal(withEmptyDefault('plain'), 'plain');
  assert.equal(withEmptyDefault(undefined), undefined);
});

// ------------------------------------------------------------ Rosetta

test("JDBC URLs for Exasol's driver", () => {
  assert.equal(
    rosettaSupport.toJdbcUrl(conn({ host: 'localhost', encryption: true })),
    'jdbc:exa:localhost:8563;schema=SALES;validateservercertificate=0',
  );
  assert.equal(
    rosettaSupport.toJdbcUrl(conn({ host: 'exa.example.com', encryption: true, verifyCertificate: true, schema: 'Mixed Case' })),
    'jdbc:exa:exa.example.com:8563;schema=Mixed Case',
  );
  const fp = 'AB'.repeat(32);
  assert.equal(rosettaSupport.toJdbcUrl(conn({ encryption: true, fingerprint: fp })), `jdbc:exa:127.0.0.1/${fp}:8563;schema=SALES`);
  assert.equal(rosettaSupport.toJdbcUrl(conn({ encryption: false })), 'jdbc:exa:127.0.0.1:8563;schema=SALES;encryption=0');
  assert.doesNotMatch(rosettaSupport.toJdbcUrl(conn()), /secret|analyst/);
});

// ------------------------------------------------------------- login

test('the login sends the password RSA-encrypted, names the client and opens the schema', async () => {
  const server = await startServer((command) => {
    if (command.sqlText === 'SELECT 1 AS OK') return results(resultSet([col('OK', 'DECIMAL', { precision: 1, scale: 0 })], [[1]]));
    return results({ resultType: 'rowCount', rowCount: 0 });
  });
  try {
    assert.equal(await extension.internals.test(server.conn()), true);
    const [login] = server.state.logins;
    assert.equal(login.username, 'analyst');
    assert.notEqual(login.password, 'secret');
    assert.equal(login.decrypted, 'secret');
    assert.equal(login.clientName, 'Rosetta Studio');
    assert.match(login.driverName, /^rosetta-studio-exasol /);
    assert.equal(login.useCompression, false);
    assert.equal(login.attributes.autocommit, true);
    // A simple name is folded to upper case, as dbt-exasol writes it.
    assert.deepEqual(statements(server.state), ['OPEN SCHEMA SALES', 'SELECT 1 AS OK']);
    // The test closes its own session.
    assert.equal(server.state.commands.at(-1).command, 'disconnect');

    await extension.internals.test(server.conn({ schema: 'Mixed "Case"' }));
    assert.ok(statements(server.state).includes('OPEN SCHEMA "Mixed ""Case"""'));
  } finally {
    await server.close();
  }
});

test('a schema that does not exist yet does not stop the test (dbt creates it)', async () => {
  const server = await startServer((command) => {
    if (/^OPEN SCHEMA/.test(command.sqlText)) return fail('schema NOT_YET not found [line 1, column 13]');
    return results(resultSet([col('OK', 'DECIMAL', { precision: 1, scale: 0 })], [[1]]));
  });
  try {
    assert.equal(await extension.internals.test(server.conn({ schema: 'not_yet' })), true);
  } finally {
    await server.close();
  }
});

test("a wrong password and a closed port come back as errors in Exasol's words", async () => {
  const server = await startServer();
  try {
    await assert.rejects(extension.internals.test(server.conn({ password: 'nope' })), /authentication failed/);
    const result = await query(server.conn({ password: 'nope' }), 'SELECT 1', {});
    assert.deepEqual(result, { success: false, error: 'Connection exception - authentication failed.' });
    // A session that could not open is not kept for the next query.
    assert.equal(clients.size, 0);
  } finally {
    await server.close();
  }
  await assert.rejects(extension.internals.test(conn({ port: server.port })), /ECONNREFUSED/);
  await assert.rejects(extension.internals.test(conn({ host: '' })), /Host is required/);
});

// ------------------------------------------------------------- query

test('a result set comes back as rows: big integers, decimals, dates and repeated names as sent', async () => {
  const columns = [
    col('ID', 'DECIMAL', { precision: 19, scale: 0 }),
    col('AMOUNT', 'DECIMAL', { precision: 18, scale: 2 }),
    col('PLACED', 'DATE', { size: 4 }),
    col('AT', 'TIMESTAMP', { withLocalTimeZone: false, size: 16 }),
    col('NOTE', 'VARCHAR', { size: 50, characterSet: 'UTF8' }),
    col('NOTE', 'CHAR', { size: 1, characterSet: 'ASCII' }),
    col('RATIO', 'DOUBLE'),
    col('FLAG', 'BOOLEAN'),
    col('', 'GEOMETRY', { srid: 0 }),
  ];
  // Written by hand: an 18-digit integer comes as a JSON number, which
  // JSON.parse alone would round.
  const raw = JSON.stringify(
    results(resultSet(columns, [['ID1', '10.50', '2024-02-29', '2024-02-29 12:34:56.789000', 'a', 'b', 1.25, true, 'POINT (1 2)'], ['ID2', null, null, null, null, null, null, null, null]])),
  )
    .replace('"ID1"', '9007199254740993')
    .replace('"ID2"', '-123456789012345678');
  const server = await startServer(() => raw);
  try {
    assert.deepEqual(await query(server.conn(), 'SELECT ...', {}), {
      success: true,
      data: [
        {
          ID: '9007199254740993',
          AMOUNT: '10.50',
          PLACED: '2024-02-29',
          AT: '2024-02-29 12:34:56.789000',
          NOTE: 'a',
          NOTE_2: 'b',
          RATIO: 1.25,
          FLAG: true,
          column9: 'POINT (1 2)',
        },
        {
          ID: '-123456789012345678',
          AMOUNT: null,
          PLACED: null,
          AT: null,
          NOTE: null,
          NOTE_2: null,
          RATIO: null,
          FLAG: null,
          column9: null,
        },
      ],
      fields: [
        { name: 'ID', type: 'DECIMAL(19,0)' },
        { name: 'AMOUNT', type: 'DECIMAL(18,2)' },
        { name: 'PLACED', type: 'DATE' },
        { name: 'AT', type: 'TIMESTAMP' },
        { name: 'NOTE', type: 'VARCHAR(50) UTF8' },
        { name: 'NOTE_2', type: 'CHAR(1) ASCII' },
        { name: 'RATIO', type: 'DOUBLE' },
        { name: 'FLAG', type: 'BOOLEAN' },
        { name: 'column9', type: 'GEOMETRY(0)' },
      ],
      rowCount: 2,
    });
  } finally {
    await server.close();
  }
});

test('a large result is fetched in pieces up to the row cap, and closed on the server', async () => {
  const total = MAX_ROWS + 5000;
  const server = await startServer((command) => {
    if (command.command === 'execute') {
      return results(
        resultSet([col('N', 'DECIMAL', { precision: 9, scale: 0 })], [], {
          numRows: total,
          numRowsInMessage: 0,
          resultSetHandle: 7,
          data: [[]],
        }),
      );
    }
    if (command.command === 'fetch') {
      assert.equal(command.resultSetHandle, 7);
      assert.ok(command.numBytes > 0);
      const count = Math.min(3000, total - command.startPosition);
      const values = Array.from({ length: count }, (_, i) => command.startPosition + i + 1);
      return ok({ numRows: count, data: [values] });
    }
    return undefined;
  });
  try {
    const result = await query(server.conn(), 'SELECT N FROM big', {});
    assert.equal(result.success, true);
    assert.equal(result.rowCount, MAX_ROWS);
    assert.equal(result.data.length, MAX_ROWS);
    assert.deepEqual(result.data[0], { N: 1 });
    assert.deepEqual(result.data[MAX_ROWS - 1], { N: MAX_ROWS });
    const fetches = server.state.commands.filter((c) => c.command === 'fetch');
    // 3000 rows a piece: four pieces reach 10000, the rest is not fetched.
    assert.deepEqual(fetches.map((c) => c.startPosition), [0, 3000, 6000, 9000]);
    assert.deepEqual(server.state.commands.find((c) => c.command === 'closeResultSet').resultSetHandles, [7]);
  } finally {
    await server.close();
  }
});

test('several statements run as a batch and show the last result; a command shows its row count', async () => {
  const server = await startServer((command) => {
    if (command.command === 'executeBatch') {
      return results(
        { resultType: 'rowCount', rowCount: 0 },
        resultSet([col('A', 'DECIMAL', { precision: 1, scale: 0 })], [[1]], { resultSetHandle: 3, numRows: 1 }),
        resultSet([col('B', 'DECIMAL', { precision: 1, scale: 0 })], [[2], [3]]),
      );
    }
    if (/^INSERT/.test(command.sqlText)) return results({ resultType: 'rowCount', rowCount: 3 });
    return results({ resultType: 'rowCount', rowCount: 0 });
  });
  try {
    const several = await query(server.conn(), "CREATE TABLE t (a INT);\nSELECT 'a;b' AS \"x;y\" FROM t; -- c;\nSELECT 2;", {});
    assert.deepEqual(several.data, [{ B: 2 }, { B: 3 }]);
    const batch = server.state.commands.find((c) => c.command === 'executeBatch');
    assert.deepEqual(batch.sqlTexts, ['CREATE TABLE t (a INT)', "SELECT 'a;b' AS \"x;y\" FROM t", '-- c;\nSELECT 2']);
    // The earlier result set is closed without being read.
    assert.deepEqual(server.state.commands.find((c) => c.command === 'closeResultSet').resultSetHandles, [3]);
    assert.deepEqual(await query(server.conn(), 'INSERT INTO t VALUES (1), (2), (3);', {}), {
      success: true,
      data: [],
      fields: [],
      rowCount: 3,
    });
    assert.equal(statements(server.state).at(-1), 'INSERT INTO t VALUES (1), (2), (3)');
  } finally {
    await server.close();
  }
});

test('queries share one session per setting; the test opens its own', async () => {
  const server = await startServer(() => results(resultSet([col('OK', 'DECIMAL', { precision: 1, scale: 0 })], [[1]])));
  try {
    await query(server.conn(), 'SELECT 1', {});
    await query(server.conn({ name: 'renamed' }), 'SELECT 2', {});
    assert.equal(server.state.logins.length, 1);
    assert.equal(clients.size, 1);
    await query(server.conn({ schema: 'other' }), 'SELECT 3', {});
    assert.equal(server.state.logins.length, 2);
    assert.equal(await extension.internals.test(server.conn()), true);
    assert.equal(server.state.logins.length, 3);
    await closeAllClients();
    assert.equal(clients.size, 0);
  } finally {
    await server.close();
  }
});

test('a session the server drops is not reused', async () => {
  const server = await startServer(() => results(resultSet([col('A')], [['x']])));
  try {
    await query(server.conn(), 'SELECT 1', {});
    server.state.clients[0].socket.terminate();
    await new Promise((resolve) => setTimeout(resolve, 50));
    assert.equal(clients.size, 0);
    assert.equal((await query(server.conn(), 'SELECT 1', {})).success, true);
    assert.equal(server.state.logins.length, 2);
  } finally {
    await server.close();
  }
});

test('Stop sends abortQuery on the same session, which stays open', async () => {
  const server = await startServer(() => results(resultSet([col('ANSWER', 'DECIMAL', { precision: 2, scale: 0 })], [[42]])));
  try {
    let cancel;
    const running = query(server.conn(), 'WAIT', { onCancelable: (fn) => { cancel = fn; } });
    await new Promise((resolve) => setTimeout(resolve, 50));
    assert.equal(typeof cancel, 'function');
    await cancel();
    assert.deepEqual(await running, { success: false, error: 'Query cancelled' });
    assert.equal(server.state.commands.filter((c) => c.command === 'abortQuery').length, 1);
    assert.equal((await query(server.conn(), 'SELECT 42', {})).data[0].ANSWER, 42);
    assert.equal(server.state.logins.length, 1);
  } finally {
    await server.close();
  }
});

test("errors come back with Exasol's message", async () => {
  const server = await startServer(() => fail('object NOPE not found [line 1, column 15] (Session: 1)'));
  try {
    assert.deepEqual(await query(server.conn({ schema: '' }), 'SELECT * FROM nope', {}), {
      success: false,
      error: 'object NOPE not found [line 1, column 15] (Session: 1)',
    });
    // The session stays for the next statement.
    assert.equal(clients.size, 1);
  } finally {
    await server.close();
  }
});

// ------------------------------------------------------ extractSchema

const columnRow = (schema, table, name, position, type, extra) => [
  schema, table, 'TABLE', name, type, position, 18, null, null, true, null, ...(extra || []),
];

test('the Data tree gets tables, views, primary and foreign keys', async () => {
  const columnsColumns = [
    'COLUMN_SCHEMA', 'COLUMN_TABLE', 'COLUMN_OBJECT_TYPE', 'COLUMN_NAME', 'COLUMN_TYPE', 'COLUMN_ORDINAL_POSITION',
    'COLUMN_MAXSIZE', 'COLUMN_NUM_PREC', 'COLUMN_NUM_SCALE', 'COLUMN_IS_NULLABLE', 'COLUMN_IDENTITY',
  ].map((name) => col(name));
  const constraintColumns = [
    'CONSTRAINT_SCHEMA', 'CONSTRAINT_TABLE', 'CONSTRAINT_TYPE', 'CONSTRAINT_NAME', 'COLUMN_NAME', 'ORDINAL_POSITION',
    'REFERENCED_SCHEMA', 'REFERENCED_TABLE', 'REFERENCED_COLUMN',
  ].map((name) => col(name));
  const server = await startServer((command) => {
    if (/EXA_ALL_COLUMNS/.test(command.sqlText)) {
      const id = columnRow('SALES', 'ORDERS', 'ID', 1, 'DECIMAL(18,0)');
      id[7] = 18;
      id[8] = 0;
      id[9] = false;
      id[10] = '1';
      const amount = columnRow('SALES', 'ORDERS', 'AMOUNT', 2, 'DECIMAL(18,2)');
      amount[7] = 18;
      amount[8] = 2;
      const customer = columnRow('SALES', 'ORDERS', 'CUSTOMER_ID', 3, 'DECIMAL(18,0)');
      const view = columnRow('SALES', 'BIG_ORDERS', 'ID', 1, 'DECIMAL(18,0)');
      view[2] = 'VIEW';
      view[9] = null;
      const cid = columnRow('SALES', 'CUSTOMERS', 'ID', 1, 'DECIMAL(18,0)');
      cid[9] = false;
      const name = columnRow('SALES', 'CUSTOMERS', 'NAME', 2, 'VARCHAR(50) UTF8');
      name[6] = 50;
      return results(resultSet(columnsColumns, [view, cid, name, id, amount, customer]));
    }
    return results(
      resultSet(constraintColumns, [
        ['SALES', 'ORDERS', 'PRIMARY KEY', 'ORDERS_PK', 'ID', 1, null, null, null],
        ['SALES', 'CUSTOMERS', 'PRIMARY KEY', 'CUSTOMERS_PK', 'ID', 1, null, null, null],
        ['SALES', 'ORDERS', 'FOREIGN KEY', 'ORDERS_CUSTOMER_FK', 'CUSTOMER_ID', 1, 'SALES', 'CUSTOMERS', 'ID'],
      ]),
    );
  });
  try {
    const { tables } = await extractSchema(server.conn({ schemaFilter: "sales, Other's" }));
    assert.deepEqual(
      tables.map((table) => [table.schema, table.name, table.type, table.columns.map((c) => c.typeName)]),
      [
        ['SALES', 'BIG_ORDERS', 'VIEW', ['DECIMAL(18,0)']],
        ['SALES', 'CUSTOMERS', 'TABLE', ['DECIMAL(18,0)', 'VARCHAR(50) UTF8']],
        ['SALES', 'ORDERS', 'TABLE', ['DECIMAL(18,0)', 'DECIMAL(18,2)', 'DECIMAL(18,0)']],
      ],
    );
    const [id, amount, customer] = tables[2].columns;
    assert.equal(id.primaryKey, true);
    assert.equal(id.primaryKeySequenceId, 1);
    assert.equal(id.nullable, false);
    assert.equal(id.autoincrement, true);
    assert.equal(amount.primaryKey, false);
    assert.equal(amount.precision, 18);
    assert.equal(amount.scale, 2);
    assert.equal(amount.nullable, true);
    assert.deepEqual(customer.foreignKeys, [
      {
        name: 'ORDERS_CUSTOMER_FK',
        schema: 'SALES',
        tableName: 'ORDERS',
        columnName: 'CUSTOMER_ID',
        deleteRule: 'NO ACTION',
        primaryTableSchema: 'SALES',
        primaryTableName: 'CUSTOMERS',
        primaryColumnName: 'ID',
      },
    ]);
    assert.equal(tables[1].columns[1].columnDisplaySize, 50);
    // A view's columns have no nullability: shown as nullable.
    assert.equal(tables[0].columns[0].nullable, true);

    const [columnsSql, constraintsSql] = statements(server.state).filter((sql) => /EXA_ALL/.test(sql));
    assert.match(columnsSql, /FROM SYS\.EXA_ALL_COLUMNS/);
    assert.match(columnsSql, /EXA_ALL_VIRTUAL_SCHEMAS/);
    // The filter folds a simple name to upper case and quotes the rest.
    assert.match(columnsSql, /AND COLUMN_SCHEMA IN \('SALES', 'Other''s'\)/);
    assert.match(constraintsSql, /FROM SYS\.EXA_ALL_CONSTRAINT_COLUMNS/);
    assert.match(constraintsSql, /AND CONSTRAINT_SCHEMA IN \('SALES', 'Other''s'\)/);

    await extractSchema(server.conn());
    const unfiltered = statements(server.state).filter((sql) => /EXA_ALL_(COLUMNS|CONSTRAINT)/.test(sql)).slice(-2);
    unfiltered.forEach((sql) => assert.doesNotMatch(sql, /SCHEMA IN \('/));
  } finally {
    await server.close();
  }
});

test('the schema picker needs no schema', async () => {
  const server = await startServer(() => results(resultSet([col('SCHEMA_NAME')], [])));
  try {
    assert.deepEqual(await listSchemas(server.conn({ schema: '' })), []);
    await assert.rejects(listSchemas(conn({ username: '' })), /User is required/);
  } finally {
    await server.close();
  }
});

// ------------------------------------------------------------ helpers

test('big integers survive parsing; strings and other numbers are left alone', () => {
  assert.equal(protectBigIntegers('{"a":1}'), '{"a":1}');
  assert.equal(
    protectBigIntegers('{"x":[9007199254740993,-9007199254740993,9007199254740991,1.2345678901234567e20],"s":"1234567890123456789"}'),
    '{"x":["9007199254740993","-9007199254740993",9007199254740991,1.2345678901234567e20],"s":"1234567890123456789"}',
  );
  assert.equal(protectBigIntegers('{"s":"a\\"1234567890123456789"}'), '{"s":"a\\"1234567890123456789"}');
  assert.deepEqual(parseMessage(Buffer.from('{"v":[123456789012345678]}')), { v: ['123456789012345678'] });
});

test('statements are split outside strings, names and comments; scripts are left whole', () => {
  assert.deepEqual(splitStatements("SELECT ';' FROM t; /* ; */ SELECT \"a;b\" FROM u;\n-- only a comment;\n"), [
    "SELECT ';' FROM t",
    '/* ; */ SELECT "a;b" FROM u',
  ]);
  assert.deepEqual(splitStatements("SELECT 'it''s; fine'"), ["SELECT 'it''s; fine'"]);
  const script = 'CREATE OR REPLACE LUA SCRIPT s() AS\n  local x = 1;\n  return x;\n/';
  assert.deepEqual(statementsOf(script), ['CREATE OR REPLACE LUA SCRIPT s() AS\n  local x = 1;\n  return x;']);
  assert.deepEqual(statementsOf('CREATE SCRIPT s() AS\nreturn 1;\n'), ['CREATE SCRIPT s() AS\nreturn 1']);
  assert.deepEqual(statementsOf('-- note\nCREATE PYTHON3 SCALAR SCRIPT f(a INT) RETURNS INT AS\ndef run(ctx): return 1;\n'), [
    '-- note\nCREATE PYTHON3 SCALAR SCRIPT f(a INT) RETURNS INT AS\ndef run(ctx): return 1',
  ]);
  assert.deepEqual(statementsOf('  '), ['  ']);
});

test('helpers', () => {
  assert.deepEqual(uniqueNames([{ name: 'a' }, { name: 'a' }, { name: 'a' }, {}]), ['a', 'a_2', 'a_3', 'column4']);
  assert.equal(typeLabel({ type: 'TIMESTAMP', withLocalTimeZone: true }), 'TIMESTAMP WITH LOCAL TIME ZONE');
  assert.equal(typeLabel({ type: 'INTERVAL DAY TO SECOND', precision: 2, fraction: 3 }), 'INTERVAL DAY(2) TO SECOND(3)');
  assert.equal(typeLabel({ type: 'INTERVAL YEAR TO MONTH', precision: 2 }), 'INTERVAL YEAR(2) TO MONTH');
  assert.equal(typeLabel({ type: 'HASHTYPE', size: 16 }), 'HASHTYPE(16 BYTE)');
  assert.equal(typeLabel(undefined), 'UNKNOWN');
  assert.equal(toCell(null), null);
  assert.equal(toCell({ a: 1 }), '{"a":1}');
  assert.equal(sameTarget(conn(), conn({ host: '127.0.0.1', port: '8563', name: 'x', schema: 'SALES' })), true);
  assert.equal(sameTarget(conn(), conn({ schema: 'other' })), false);
  assert.equal(sameTarget(conn(), conn({ port: 8564 })), false);
  assert.equal(nameHint(conn()), 'sales');
  assert.equal(nameHint(conn({ schema: '' })), '127.0.0.1');
  assert.match(agentHint(), /Exasol/);
  assert.match(agentHint(), /double quotes/);
  assert.match(agentHint(), /UPPER case/);
  assert.equal(descriptor.sql.rules.folding, 'upper');
});

test("notebooks: Studio's row cap goes on the query itself, so ORDER BY holds", () => {
  const wrap = (q) => `SELECT * FROM (\n${q}\n) AS rs_result LIMIT 5`;
  assert.equal(studioPaging(wrap('SELECT a FROM t ORDER BY a DESC')), 'SELECT a FROM t ORDER BY a DESC\nLIMIT 5');
  assert.equal(studioPaging(wrap('SELECT a FROM t;  ')), 'SELECT a FROM t\nLIMIT 5');
  assert.equal(studioPaging(wrap('SELECT a FROM t -- note')), 'SELECT a FROM t -- note\nLIMIT 5');
  // A query that limits itself keeps the wrapper.
  assert.equal(studioPaging(wrap('SELECT a FROM t LIMIT 2')), wrap('SELECT a FROM t LIMIT 2'));
  // LIMIT inside a subquery, a string, a quoted name or a comment is not the query's own.
  assert.equal(
    studioPaging(wrap(`SELECT "LIMIT", 'it''s LIMIT' AS s FROM (SELECT a FROM t LIMIT 3) q /* LIMIT */`)),
    `SELECT "LIMIT", 'it''s LIMIT' AS s FROM (SELECT a FROM t LIMIT 3) q /* LIMIT */\nLIMIT 5`,
  );
  assert.equal(studioPaging('SELECT a FROM t'), 'SELECT a FROM t');
  assert.equal(studioPaging(undefined), undefined);
});
