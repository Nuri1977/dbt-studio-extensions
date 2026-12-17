const test = require('node:test');
const assert = require('node:assert/strict');
const extension = require('../main.js');

const m = extension.internals;

const local = { region: 'us-east-1', endpoint: 'http://localhost:8000', accessKeyId: 'AKIDEXAMPLE', secretAccessKey: 'secret' };

// A stand-in for fetch: `answer(operation, payload, request)` gives the JSON
// (or { status, json } / { status, text }) of each call.
const fakeFetch = (answer) => {
  const calls = [];
  m.hooks.fetch = async (url, request) => {
    const operation = request.headers['x-amz-target'].split('.').pop();
    const payload = JSON.parse(request.body);
    calls.push({ url, operation, payload, headers: request.headers, signal: request.signal });
    const result = await answer(operation, payload, request);
    const status = (result && result.status) || 200;
    const text = result && result.text !== undefined ? result.text : JSON.stringify(result && result.status ? result.json : result);
    return { ok: status < 300, status, text: async () => text };
  };
  m.described.clear();
  return calls;
};

test('no dbt: the descriptor says so; activate registers the connection and the table list', () => {
  assert.equal(m.descriptor.capabilities.dbt, false);
  let registered;
  const handlers = {};
  extension.activate({
    connections: { register: (item) => { registered = item; } },
    ipc: { handle: (name, fn) => { handlers[name] = fn; } },
    log: { info() {} },
  });
  assert.equal(registered.descriptor.type, 'dynamodb');
  assert.equal(registered.integrations, undefined);
  assert.equal(typeof handlers['dynamodb:list-tables'], 'function');
});

test('Signature V4: the signing key of the AWS documentation example', () => {
  assert.equal(
    m.signingKey('wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY', '20120215', 'us-east-1', 'iam').toString('hex'),
    'f4780e2d9f65fa895f9c67b32ce1baf0b0d8a43505a000a1a9e090d414db404d',
  );
});

test('Signature V4: the signature of the AWS documentation example request', () => {
  const signed = m.signRequest({
    method: 'GET',
    url: new URL('https://iam.amazonaws.com/?Action=ListUsers&Version=2010-05-08'),
    headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=utf-8' },
    body: '',
    region: 'us-east-1',
    service: 'iam',
    accessKeyId: 'AKIDEXAMPLE',
    secretAccessKey: 'wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY',
    now: new Date('2015-08-30T12:36:00Z'),
  });
  assert.equal(signed.signature, '5d672d79c15b13162d9279b0855cfba6789a8edb4c82c400e06b5924a6f2b5d7');
  assert.equal(
    signed.headers.Authorization,
    'AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE/20150830/us-east-1/iam/aws4_request, SignedHeaders=content-type;host;x-amz-date, Signature=5d672d79c15b13162d9279b0855cfba6789a8edb4c82c400e06b5924a6f2b5d7',
  );
});

test('a call: POST / with the target, JSON 1.0 and a dynamodb signature; the session token is signed too', async () => {
  const calls = fakeFetch(() => ({ TableNames: [] }));
  m.hooks.now = () => new Date('2026-12-17T10:15:00Z');
  await m.call({ region: 'eu-west-2', accessKeyId: 'AK', secretAccessKey: 's', sessionToken: 'tok' }, 'ListTables', { Limit: 1 });
  m.hooks.now = () => new Date();
  const [only] = calls;
  assert.equal(only.url, 'https://dynamodb.eu-west-2.amazonaws.com/');
  assert.equal(only.headers['x-amz-target'], 'DynamoDB_20120810.ListTables');
  assert.equal(only.headers['content-type'], 'application/x-amz-json-1.0');
  assert.equal(only.headers['x-amz-date'], '20261217T101500Z');
  assert.equal(only.headers['x-amz-security-token'], 'tok');
  assert.match(
    only.headers.Authorization,
    /^AWS4-HMAC-SHA256 Credential=AK\/20261217\/eu-west-2\/dynamodb\/aws4_request, SignedHeaders=content-type;host;x-amz-date;x-amz-security-token;x-amz-target, Signature=[0-9a-f]{64}$/,
  );
  assert.deepEqual(only.payload, { Limit: 1 });
});

test('endpoints: the region, China regions, DynamoDB Local; the Data tree schema label', () => {
  assert.equal(m.endpointOf({ region: 'us-west-2' }), 'https://dynamodb.us-west-2.amazonaws.com');
  assert.equal(m.endpointOf({ region: 'cn-north-1' }), 'https://dynamodb.cn-north-1.amazonaws.com.cn');
  assert.equal(m.endpointOf({ region: 'us-east-1', endpoint: 'http://localhost:8000/' }), 'http://localhost:8000');
  assert.equal(m.endpointOf({ region: 'us-east-1', endpoint: 'ddb.example.com' }), 'https://ddb.example.com');
  assert.equal(m.schemaLabel({ region: 'us-west-2' }), 'DynamoDB us-west-2');
  assert.equal(m.schemaLabel(local), 'DynamoDB localhost:8000');
});

test('validate: region, endpoint, keys and the sample size', async () => {
  await assert.rejects(m.validate({ ...local, region: '' }), /Region is required/);
  await assert.rejects(m.validate({ ...local, region: 'Virginia' }), /look like us-east-1/);
  await assert.rejects(m.validate({ ...local, endpoint: 'ftp://h' }), /http:\/\/ or https:\/\//);
  await assert.rejects(m.validate({ ...local, accessKeyId: ' ' }), /Access key ID is required/);
  await assert.rejects(m.validate({ ...local, secretAccessKey: '' }), /Secret access key is required/);
  await assert.rejects(m.validate({ ...local, sampleSize: 1000 }), /0 to 200/);
  await m.validate(local);
  await m.validate({ ...local, endpoint: '', region: 'ap-southeast-2', sampleSize: 0 });
});

test('values: AttributeValues flattened, numbers exact, sets, lists and maps as JSON text', () => {
  assert.equal(m.toCell({ S: 'JFK' }), 'JFK');
  assert.equal(m.toCell({ N: '42' }), 42);
  assert.equal(m.toCell({ N: '-3' }), -3);
  assert.equal(m.toCell({ N: '9007199254740993' }), '9007199254740993');
  assert.equal(m.toCell({ N: '12.5' }), 12.5);
  assert.equal(m.toCell({ N: '0.12345678901234567890' }), '0.12345678901234567890');
  assert.equal(m.toCell({ BOOL: true }), true);
  assert.equal(m.toCell({ NULL: true }), null);
  assert.equal(m.toCell({ B: 'AQID' }), 'AQID');
  assert.equal(m.toCell({ SS: ['a', 'b'] }), '["a","b"]');
  assert.equal(m.toCell({ NS: ['1', '2.5'] }), '[1,2.5]');
  assert.equal(m.toCell({ L: [{ S: 'x' }, { N: '1' }, { M: { k: { BOOL: false } } }] }), '["x",1,{"k":false}]');
  assert.equal(m.toCell({ M: { city: { S: 'Austin' }, gates: { L: [{ N: '7' }] } } }), '{"city":"Austin","gates":[7]}');
  assert.equal(m.toCell(undefined), null);
});

test('column types from the kinds seen; mixed when items differ', () => {
  assert.equal(m.columnType(['S', 'S']), 'string');
  assert.equal(m.columnType(['N', 'NULL']), 'number');
  assert.equal(m.columnType(['N', 'S']), 'mixed');
  assert.equal(m.columnType(['NULL']), 'null');
  assert.equal(m.columnType(['SS']), 'string set');
});

test('items as rows: leading columns first, the rest by name, missing attributes empty', () => {
  const { data, fields } = m.itemsTable(
    [
      { origin: { S: 'JFK' }, id: { N: '1' }, extra: { BOOL: true } },
      { id: { N: '2' }, origin: { S: 'ATL' }, carrier: { S: 'DL' } },
    ],
    ['id', 'nope'],
  );
  assert.deepEqual(fields.map((f) => [f.name, f.dataTypeName]), [['id', 'number'], ['carrier', 'string'], ['extra', 'boolean'], ['origin', 'string']]);
  assert.deepEqual(data, [
    { id: 1, carrier: null, extra: true, origin: 'JFK' },
    { id: 2, carrier: 'DL', extra: null, origin: 'ATL' },
  ]);
});

test('statements split at semicolons outside strings, names and comments', () => {
  assert.deepEqual(
    m.splitStatements("INSERT INTO \"t;x\" VALUE {'a': 'b;c'}; -- note; here\nSELECT * FROM t;"),
    ["INSERT INTO \"t;x\" VALUE {'a': 'b;c'}", '-- note; here\nSELECT * FROM t'],
  );
  assert.deepEqual(m.splitStatements('  ;  -- only a comment'), []);
});

test("notebook cells and Studio's LIMIT become a row cap (PartiQL has no LIMIT)", () => {
  const wrap = (sql) => `SELECT * FROM (\n${sql}\n) AS rs_result LIMIT 100`;
  assert.deepEqual(m.studioPaging(wrap('SELECT * FROM "flights";')), { sql: 'SELECT * FROM "flights"', cap: 100 });
  assert.deepEqual(m.studioPaging('SELECT * FROM flights\nLIMIT 25;'), { sql: 'SELECT * FROM flights', cap: 25 });
  assert.deepEqual(m.studioPaging(wrap('SELECT * FROM flights LIMIT 5')), { sql: 'SELECT * FROM flights', cap: 5 });
  assert.deepEqual(m.studioPaging("SELECT * FROM t WHERE note = 'LIMIT 5'"), { sql: "SELECT * FROM t WHERE note = 'LIMIT 5'", cap: null });
  assert.deepEqual(m.studioPaging("UPDATE t SET a = 1 WHERE pk = 'x'"), { sql: "UPDATE t SET a = 1 WHERE pk = 'x'", cap: null });
});

test('names Studio writes from the Data tree are put right; strings are left alone', () => {
  assert.equal(m.studioRefs('SELECT * FROM "DynamoDB us-east-1"."flights"'), 'SELECT * FROM "flights"');
  assert.equal(m.studioRefs('SELECT * FROM "DynamoDB localhost:8000"."flights (GSI by_carrier)"'), 'SELECT * FROM "flights"."by_carrier"');
  assert.equal(m.studioRefs('SELECT * FROM "orders.v2 (LSI by_day)"'), 'SELECT * FROM "orders.v2"."by_day"');
  assert.equal(m.studioRefs("SELECT * FROM t WHERE s = '\"DynamoDB x\".'"), "SELECT * FROM t WHERE s = '\"DynamoDB x\".'");
});

test('the shape of a SELECT: table, index and column list', () => {
  assert.deepEqual(m.selectShape("SELECT * FROM flights.by_carrier WHERE carrier = 'AA'"), { table: 'flights', index: 'by_carrier', columns: [] });
  assert.deepEqual(m.selectShape('SELECT "dest", origin FROM "my.table"'), { table: 'my.table', index: null, columns: ['dest', 'origin'] });
  assert.equal(m.selectShape("DELETE FROM t WHERE pk = 'x'"), null);
});

test('a query reads its pages with NextToken, puts the key first and keeps strong reads', async () => {
  const calls = fakeFetch((operation, payload) => {
    if (operation === 'DescribeTable') return { Table: { TableName: 'flights', KeySchema: [{ AttributeName: 'id', KeyType: 'HASH' }] } };
    const page = payload.NextToken ? Number(payload.NextToken) : 0;
    return { Items: [{ origin: { S: `O${page}` }, id: { N: String(page) } }], NextToken: page < 2 ? String(page + 1) : undefined };
  });
  const result = await m.query({ ...local, consistentRead: true }, 'SELECT * FROM flights');
  assert.equal(result.success, true, result.error);
  assert.deepEqual(result.data, [{ id: 0, origin: 'O0' }, { id: 1, origin: 'O1' }, { id: 2, origin: 'O2' }]);
  const statements = calls.filter((c) => c.operation === 'ExecuteStatement');
  assert.deepEqual(statements.map((c) => c.payload.NextToken), [undefined, '1', '2']);
  assert.ok(statements.every((c) => c.payload.ConsistentRead === true && c.payload.Statement === 'SELECT * FROM flights'));
});

test('the row cap stops reading pages', async () => {
  const calls = fakeFetch((operation) =>
    operation === 'DescribeTable'
      ? { Table: { KeySchema: [] } }
      : { Items: [{ id: { N: '1' } }, { id: { N: '2' } }, { id: { N: '3' } }], NextToken: 'more' },
  );
  const result = await m.query(local, 'SELECT * FROM (\nSELECT * FROM flights\n) AS rs_result LIMIT 4');
  assert.equal(result.rowCount, 4);
  assert.equal(calls.filter((c) => c.operation === 'ExecuteStatement').length, 2);
});

test('a script runs statement by statement and shows the last result', async () => {
  const calls = fakeFetch((operation, payload) =>
    /^SELECT/.test(payload.Statement || '') ? { Items: [{ n: { N: '1' } }] } : operation === 'DescribeTable' ? { Table: { KeySchema: [] } } : {},
  );
  const result = await m.query(local, "INSERT INTO t VALUE {'pk': 'a'};\nSELECT n FROM t");
  assert.deepEqual(result.data, [{ n: 1 }]);
  assert.deepEqual(
    calls.filter((c) => c.operation === 'ExecuteStatement').map((c) => c.payload.Statement),
    ["INSERT INTO t VALUE {'pk': 'a'}", 'SELECT n FROM t'],
  );
});

test('Stop aborts the request in flight and answers at once', async () => {
  let seen = null;
  fakeFetch((_operation, _payload, request) => {
    seen = request.signal;
    return new Promise((_resolve, reject) => {
      request.signal.addEventListener('abort', () => reject(Object.assign(new Error('This operation was aborted'), { name: 'AbortError' })));
    });
  });
  let cancel;
  const running = m.query(local, 'SELECT * FROM big', { onCancelable: (fn) => { cancel = fn; } });
  while (!seen) await new Promise((resolve) => setTimeout(resolve, 2));
  await cancel();
  assert.deepEqual(await running, { success: false, error: 'Query cancelled' });
  assert.equal(seen.aborted, true);
});

test('errors read plainly: unknown key, wrong secret, bad PartiQL, nothing listening, not JSON', async () => {
  const errorOf = async (answer) => {
    fakeFetch(answer);
    return (await m.query(local, 'SELECT * FROM t')).error;
  };
  assert.match(
    await errorOf(() => ({ status: 400, json: { __type: 'com.amazonaws.dynamodb.v20120810#UnrecognizedClientException', message: 'The security token included in the request is invalid.' } })),
    /^AWS does not know this access key ID/,
  );
  assert.match(await errorOf(() => ({ status: 400, json: { __type: 'com.amazon.coral.service#InvalidSignatureException', message: 'x' } })), /secret access key does not match/);
  assert.equal(
    await errorOf(() => ({ status: 400, json: { __type: 'com.amazon.coral.validate#ValidationException', message: 'Statement wasn\'t well formed' } })),
    "ValidationException: Statement wasn't well formed",
  );
  assert.match(await errorOf(() => ({ status: 502, text: '<html>bad gateway</html>' })), /did not answer as DynamoDB does \(HTTP 502\)/);
  m.hooks.fetch = async () => {
    throw Object.assign(new TypeError('fetch failed'), { cause: Object.assign(new Error('connect ECONNREFUSED 127.0.0.1:8000'), { code: 'ECONNREFUSED' }) });
  };
  assert.match((await m.query(local, 'SELECT * FROM t')).error, /^Nothing answers at http:\/\/localhost:8000\. Is DynamoDB Local running/);
});

const flightsTable = {
  TableName: 'flights',
  KeySchema: [{ AttributeName: 'id', KeyType: 'HASH' }],
  AttributeDefinitions: [
    { AttributeName: 'id', AttributeType: 'N' },
    { AttributeName: 'carrier', AttributeType: 'S' },
    { AttributeName: 'flight_date', AttributeType: 'S' },
  ],
  GlobalSecondaryIndexes: [
    {
      IndexName: 'by_carrier',
      KeySchema: [{ AttributeName: 'carrier', KeyType: 'HASH' }, { AttributeName: 'flight_date', KeyType: 'RANGE' }],
      Projection: { ProjectionType: 'INCLUDE', NonKeyAttributes: ['dest'] },
    },
  ],
};
const ordersTable = {
  TableName: 'orders',
  KeySchema: [{ AttributeName: 'customer', KeyType: 'HASH' }, { AttributeName: 'ordered', KeyType: 'RANGE' }],
  AttributeDefinitions: [
    { AttributeName: 'customer', AttributeType: 'S' },
    { AttributeName: 'ordered', AttributeType: 'S' },
    { AttributeName: 'amount', AttributeType: 'N' },
  ],
  LocalSecondaryIndexes: [
    { IndexName: 'by_amount', KeySchema: [{ AttributeName: 'customer', KeyType: 'HASH' }, { AttributeName: 'amount', KeyType: 'RANGE' }], Projection: { ProjectionType: 'KEYS_ONLY' } },
  ],
};

const schemaServer = () =>
  fakeFetch((operation, payload) => {
    if (operation === 'ListTables') {
      return payload.ExclusiveStartTableName ? { TableNames: ['orders'] } : { TableNames: ['flights'], LastEvaluatedTableName: 'flights' };
    }
    if (operation === 'DescribeTable') return { Table: payload.TableName === 'flights' ? flightsTable : ordersTable };
    if (operation === 'Scan') {
      return payload.TableName === 'flights'
        ? { Items: [{ id: { N: '1' }, carrier: { S: 'AA' }, flight_date: { S: '2026-12-01' }, dest: { S: 'LAX' }, dep_delay: { N: '12' } }] }
        : { Items: [] };
    }
    throw new Error(operation);
  });

test('the Data tree: key schema first, index keys marked, sampled attributes, GSIs and LSIs as views', async () => {
  const calls = schemaServer();
  const { tables } = await m.extractSchema(local);
  assert.deepEqual(tables.map((t) => [t.schema, t.name, t.type]), [
    ['DynamoDB localhost:8000', 'flights', 'TABLE'],
    ['DynamoDB localhost:8000', 'flights (GSI by_carrier)', 'VIEW'],
    ['DynamoDB localhost:8000', 'orders', 'TABLE'],
    ['DynamoDB localhost:8000', 'orders (LSI by_amount)', 'VIEW'],
  ]);
  assert.deepEqual(tables[0].columns.map((c) => [c.name, c.typeName, c.primaryKey]), [
    ['id', 'number · partition key', true],
    ['carrier', 'string · GSI by_carrier partition key', false],
    ['flight_date', 'string · GSI by_carrier sort key', false],
    ['dep_delay', 'number', false],
    ['dest', 'string', false],
  ]);
  assert.deepEqual(tables[1].columns.map((c) => [c.name, c.primaryKey]), [['carrier', true], ['flight_date', true], ['id', false], ['dest', false]]);
  assert.deepEqual(tables[2].columns.map((c) => c.typeName), ['string · partition key, LSI by_amount partition key', 'string · sort key', 'number · LSI by_amount sort key']);
  assert.deepEqual(tables[3].columns.map((c) => c.name), ['customer', 'amount', 'ordered']);
  assert.deepEqual(calls.filter((c) => c.operation === 'Scan').map((c) => c.payload), [{ TableName: 'flights', Limit: 20 }, { TableName: 'orders', Limit: 20 }]);
});

test('the Data tree: a table filter, and no Scan with a sample size of 0', async () => {
  const calls = schemaServer();
  const { tables } = await m.extractSchema({ ...local, tableFilter: 'orders', sampleSize: 0 });
  assert.deepEqual(tables.map((t) => t.name), ['orders', 'orders (LSI by_amount)']);
  assert.equal(calls.filter((c) => c.operation === 'Scan').length, 0);
});

test('Test Connection lists one table; the table list reads every page', async () => {
  schemaServer();
  assert.equal(await m.test(local), true);
  assert.deepEqual(await m.listTables(local), ['flights', 'orders']);
});

test('the agent hint says PartiQL and how to read an index; target and name hints', () => {
  assert.match(m.agentHint(), /PartiQL/);
  assert.match(m.agentHint(), /"table"\."index"/);
  assert.equal(m.sameTarget(local, { ...local, secretAccessKey: 'other' }), true);
  assert.equal(m.sameTarget(local, { ...local, endpoint: '' }), false);
  assert.equal(m.nameHint(local), 'dynamodb-local');
  assert.equal(m.nameHint({ region: 'eu-west-1' }), 'dynamodb-eu-west-1');
});
