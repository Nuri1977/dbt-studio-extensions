// The main half against a stand-in for the Kusto REST API: what Studio is
// given, the language of a run, v1 and v2 answers, big numbers, the
// notebook row cap, sign-ins, the Data tree, Stop and errors.
const test = require('node:test');
const assert = require('node:assert/strict');

const extension = require('../main.js');
const {
  descriptor,
  validate,
  test: testConnection,
  query,
  extractSchema,
  listDatabases,
  sameTarget,
  nameHint,
  agentHint,
  messageOf,
  parseJson,
  readV2,
  languageOf,
  sqlDatabase,
  studioPaging,
  requestBody,
  clusterOf,
  databaseOf,
  timespan,
  tokenCache,
  MAX_ROWS,
  hooks,
  setTransport,
} = extension.internals;

const conn = (extra = {}) => ({
  type: 'kusto',
  name: 'local',
  clusterUrl: 'http://localhost:8080',
  database: 'demo',
  authType: 'none',
  ...extra,
});

// A v2 answer with one primary result.
const v2 = (columns, rows, completion = { HasErrors: false, Cancelled: false }) =>
  JSON.stringify([
    { FrameType: 'DataSetHeader', Version: 'v2.0' },
    { FrameType: 'DataTable', TableKind: 'QueryProperties', Columns: [], Rows: [] },
    {
      FrameType: 'DataTable',
      TableKind: 'PrimaryResult',
      TableName: 'PrimaryResult',
      Columns: columns.map(([name, type]) => ({ ColumnName: name, ColumnType: type })),
      Rows: rows,
    },
    { FrameType: 'DataSetCompletion', ...completion },
  ]);
const v1 = (columns, rows) =>
  JSON.stringify({ Tables: [{ TableName: 'Table_0', Columns: columns.map(([name, type]) => ({ ColumnName: name, ColumnType: type })), Rows: rows }] });
const error = (message, inner, status = 400) => ({
  status,
  body: JSON.stringify({ error: { code: 'General_BadRequest', message: 'Request is invalid and cannot be executed.', '@message': message, innererror: inner && { '@message': inner } } }),
});

// `answer(request)` gives { status, body } for { url, path, headers, body }.
// Every request is kept. A csl containing WAIT runs until dropped.
const server = (answer) => {
  const requests = [];
  setTransport(async (url, options, signal) => {
    const body = JSON.parse(options.body);
    const request = { url, path: new URL(url).pathname, headers: options.headers, body, signal };
    requests.push(request);
    if (body.csl.includes('WAIT')) {
      return new Promise((resolve, reject) => {
        signal.addEventListener('abort', () => reject(Object.assign(new Error('Query cancelled'), { cancelled: true })));
      });
    }
    const response = await answer(request);
    return { status: response.status || 200, body: response.body === undefined ? response : response.body };
  });
  return requests;
};

test.afterEach(() => {
  setTransport(null);
  tokenCache.clear();
});

test('activate registers the connection type and the database list, with no dbt profile', () => {
  const registered = [];
  const handlers = new Map();
  extension.activate({
    connections: { register: (d) => registered.push(d) },
    ipc: { handle: (channel, fn) => handlers.set(channel, fn) },
    log: { info: () => {} },
  });
  assert.equal(registered.length, 1);
  assert.equal(registered[0].descriptor.type, 'kusto');
  assert.equal(registered[0].descriptor.displayName, 'Azure Data Explorer (Kusto)');
  assert.equal(registered[0].descriptor.capabilities.dbt, false);
  assert.deepEqual(registered[0].descriptor.sql.rules, { quote: 'bracket', folding: 'none', limit: 'top' });
  assert.equal(registered[0].integrations, undefined);
  assert.ok(handlers.has('kusto:list-databases'));
  ['validate', 'test', 'query', 'extractSchema', 'sameTarget', 'nameHint', 'agentHint'].forEach((name) =>
    assert.equal(typeof registered[0][name], 'function', name),
  );
});

test('validate asks for the cluster URL, the database and the secret of the sign-in', async () => {
  await assert.rejects(validate(conn({ clusterUrl: '' })), /Cluster URL is required/);
  await assert.rejects(validate(conn({ clusterUrl: 'ftp://x' })), /http:\/\/ or https:\/\//);
  await assert.rejects(validate(conn({ database: '' })), /Database is required/);
  await validate(conn({ database: '', clusterUrl: 'https://help.kusto.windows.net/Samples' }));
  await assert.rejects(validate(conn({ authType: 'token', token: ' ' })), /Access token is required/);
  await assert.rejects(validate(conn({ authType: 'app', tenantId: 't', clientId: 'c' })), /Client secret is required/);
  await assert.rejects(validate(conn({ authType: 'app', clientId: 'c', password: 'p' })), /Tenant is required/);
  await assert.rejects(validate(conn({ queryTimeout: 'soon' })), /seconds/);
  await validate(conn({ authType: 'azcli', queryTimeout: '30' }));
});

test('the cluster URL keeps its scheme and host; a database in its path is read when the field is empty', () => {
  assert.equal(clusterOf(conn({ clusterUrl: 'mycluster.westeurope.kusto.windows.net/' })), 'https://mycluster.westeurope.kusto.windows.net');
  assert.equal(clusterOf(conn({ clusterUrl: ' http://localhost:28084/NetDefaultDB ' })), 'http://localhost:28084');
  assert.equal(databaseOf(conn({ database: '', clusterUrl: 'https://help.kusto.windows.net/Samples' })), 'Samples');
  assert.equal(databaseOf(conn({ database: 'demo', clusterUrl: 'https://help.kusto.windows.net/Samples' })), 'demo');
  assert.equal(databaseOf(conn({ database: '', clusterUrl: 'https://help.kusto.windows.net/' })), '');
});

test('a run is KQL, a T-SQL query (SELECT or WITH first) or a management command (a dot first)', () => {
  assert.equal(languageOf('Flights | take 10'), 'kql');
  assert.equal(languageOf('// note\n  .show tables'), 'command');
  assert.equal(languageOf('-- note\nSELECT TOP 5 * FROM Flights'), 'sql');
  assert.equal(languageOf('with x as (select 1 as a) select * from x'), 'sql');
  assert.equal(languageOf('let selected = 1;\nprint selected'), 'kql');
  assert.equal(languageOf('selection | take 1'), 'kql');
});

test('a T-SQL run goes to the one database its two-part names point to', () => {
  assert.equal(sqlDatabase('SELECT TOP 100 *\nFROM [demo].[Flights];'), 'demo');
  assert.equal(sqlDatabase('SELECT * FROM sales.Orders o JOIN sales.Lines l ON o.id = l.id'), 'sales');
  assert.equal(sqlDatabase('SELECT * FROM [my]]db].[T]'), 'my]db');
  assert.equal(sqlDatabase('SELECT * FROM dbo.Flights'), null);
  assert.equal(sqlDatabase('SELECT * FROM Flights'), null);
  assert.equal(sqlDatabase('SELECT * FROM a.T JOIN b.U ON T.x = U.x'), null);
  assert.equal(sqlDatabase('SELECT * FROM db.dbo.T'), null);
});

test('Test Connection runs print ok=1 in the database with Kusto\'s headers', async () => {
  hooks.newId = () => 'RosettaDbtStudio;fixed';
  const requests = server(() => v2([['ok', 'int']], [[1]]));
  assert.equal(await testConnection(conn({ clusterUrl: 'http://localhost:28084/' })), true);
  assert.equal(requests[0].url, 'http://localhost:28084/v2/rest/query');
  assert.equal(requests[0].body.db, 'demo');
  assert.equal(requests[0].body.csl, 'print ok=1');
  assert.equal(requests[0].headers['x-ms-client-request-id'], 'RosettaDbtStudio;fixed');
  assert.equal(requests[0].headers['x-ms-app'], 'RosettaDbtStudio');
  assert.equal(requests[0].headers.Accept, 'application/json');
  assert.equal(requests[0].headers.Authorization, undefined);
});

test('KQL rows keep Kusto\'s types; longs past 2^53 stay exact; dynamic values become JSON text', async () => {
  server(() =>
    '[{"FrameType":"DataSetHeader"},{"FrameType":"DataTable","TableKind":"PrimaryResult","Columns":[' +
      '{"ColumnName":"id","ColumnType":"long"},{"ColumnName":"amount","ColumnType":"decimal"},{"ColumnName":"at","ColumnType":"datetime"},' +
      '{"ColumnName":"took","ColumnType":"timespan"},{"ColumnName":"tags","ColumnType":"dynamic"},{"ColumnName":"ok","ColumnType":"bool"},{"ColumnName":"r","ColumnType":"real"}],' +
      '"Rows":[[9007199254740993,"12.50","2026-01-02T03:04:05.123Z","02:00:30",{"a":[1,2]},true,1.5],[1,null,null,null,null,false,-2]]},' +
      '{"FrameType":"DataSetCompletion","HasErrors":false,"Cancelled":false}]',
  );
  const result = await query(conn(), 'T | take 2', {});
  assert.equal(result.success, true, result.error);
  assert.deepEqual(result.fields.map((f) => f.type), ['long', 'decimal', 'datetime', 'timespan', 'dynamic', 'bool', 'real']);
  assert.deepEqual(result.data[0], { id: '9007199254740993', amount: '12.50', at: '2026-01-02T03:04:05.123Z', took: '02:00:30', tags: '{"a":[1,2]}', ok: true, r: 1.5 });
  assert.equal(result.data[1].id, 1);
  assert.equal(result.rowCount, 2);
  assert.equal(parseJson('{"a":12345678901234567890,"b":"9007199254740993","c":-9007199254740993}').a, '12345678901234567890');
  assert.equal(parseJson('{"c":-9007199254740993}').c, '-9007199254740993');
});

test('the last primary result is shown; repeated column names are kept apart', async () => {
  server(() =>
    JSON.stringify([
      { FrameType: 'DataTable', TableKind: 'PrimaryResult', Columns: [{ ColumnName: 'a', ColumnType: 'int' }], Rows: [[1]] },
      { FrameType: 'DataTable', TableKind: 'PrimaryResult', Columns: [{ ColumnName: 'x', ColumnType: 'long' }, { ColumnName: 'x', ColumnType: 'long' }], Rows: [[2, 3]] },
      { FrameType: 'DataSetCompletion', HasErrors: false },
    ]),
  );
  const result = await query(conn(), 'T1 | take 1; T2 | project x, x', {});
  assert.deepEqual(result.data, [{ x: 2, x_2: 3 }]);
});

test('a T-SQL run goes with query_language sql to the database of its names', async () => {
  const requests = server(() => v2([['carrier', 'string']], [['AA']]));
  const result = await query(conn({ database: 'NetDefaultDB' }), 'SELECT TOP 100 *\nFROM [demo].[Flights];', {});
  assert.equal(result.success, true, result.error);
  assert.equal(requests[0].path, '/v2/rest/query');
  assert.equal(requests[0].body.db, 'demo');
  assert.equal(requests[0].body.properties.Options.query_language, 'sql');
  await query(conn(), 'SELECT TOP 1 carrier FROM Flights', {});
  assert.equal(requests[1].body.db, 'demo');
});

test('a management command goes to /v1/rest/mgmt and its first table is shown', async () => {
  const requests = server(() =>
    JSON.stringify({
      Tables: [
        { TableName: 'Table_0', Columns: [{ ColumnName: 'TableName', DataType: 'String' }, { ColumnName: 'Rows', DataType: 'Int64' }, { ColumnName: 'At', DataType: 'DateTime' }], Rows: [['Flights', 8, '2026-12-01T00:00:00Z']] },
        { TableName: 'Table_1', Columns: [], Rows: [] },
      ],
    }),
  );
  const result = await query(conn(), '.show tables', {});
  assert.equal(result.success, true, result.error);
  assert.equal(requests[0].path, '/v1/rest/mgmt');
  assert.equal(requests[0].body.csl, '.show tables');
  assert.equal(requests[0].body.properties, undefined);
  assert.deepEqual(result.fields, [{ name: 'TableName', type: 'string' }, { name: 'Rows', type: 'long' }, { name: 'At', type: 'datetime' }]);
  assert.deepEqual(result.data, [{ TableName: 'Flights', Rows: 8, At: '2026-12-01T00:00:00Z' }]);
});

test('a notebook cell is unwrapped and capped with truncationmaxrecords; the cut is not an error', async () => {
  assert.deepEqual(studioPaging('SELECT * FROM (\nT | take 5;\n) AS rs_result LIMIT 3'), { text: 'T | take 5', cap: 3 });
  assert.deepEqual(studioPaging('T | take 5'), { text: 'T | take 5', cap: null });
  const requests = server(() =>
    v2([['n', 'long']], [[1], [2], [3], [4], { OneApiErrors: [{ error: { code: 'LimitsExceeded', '@message': 'over the limit (E_QUERY_RESULT_SET_TOO_LARGE, 0x80DA0003)' } }] }], {
      HasErrors: true,
      OneApiErrors: [{ error: { code: 'LimitsExceeded', '@message': 'over the limit (E_QUERY_RESULT_SET_TOO_LARGE, 0x80DA0003)' } }],
    }),
  );
  const result = await query(conn(), 'SELECT * FROM (\nrange n from 1 to 100 step 1\n) AS rs_result LIMIT 3', {});
  assert.equal(result.success, true, result.error);
  assert.equal(requests[0].body.csl, 'range n from 1 to 100 step 1');
  assert.equal(requests[0].body.properties.Options.truncationmaxrecords, 3);
  assert.deepEqual(result.data, [{ n: 1 }, { n: 2 }, { n: 3 }]);
});

test('every query asks for at most 10,000 rows, and a command answer is cut there too', async () => {
  const requests = server((request) =>
    request.path === '/v1/rest/mgmt' ? v1([['n', 'long']], Array.from({ length: MAX_ROWS + 5 }, (_, i) => [i])) : v2([['n', 'long']], [[1]]),
  );
  await query(conn(), 'T', {});
  assert.equal(requests[0].body.properties.Options.truncationmaxrecords, MAX_ROWS);
  const result = await query(conn(), '.show extents', {});
  assert.equal(result.rowCount, MAX_ROWS);
});

test('the query timeout becomes the servertimeout option', () => {
  assert.equal(timespan(30), '00:00:30');
  assert.equal(timespan(3725), '01:02:05');
  assert.equal(timespan(90000), '1.01:00:00');
  assert.deepEqual(requestBody(conn({ queryTimeout: 90 }), 'T', { cap: 5 }).properties.Options, { truncationmaxrecords: 5, servertimeout: '00:01:30' });
  assert.equal(requestBody(conn({ queryTimeout: '' }), '.show tables', {}).properties, undefined);
});

test('errors show Kusto\'s own words, with hints for the database and the sign-in', async () => {
  server((request) => {
    if (request.body.csl === 'bad') return error('Request is invalid: Semantic error', "Semantic error: SEM0100: 'take' operator: Failed to resolve table or column expression named 'Flightz'");
    if (request.body.csl === 'nodb') return error("Entity ID 'nosuch' of kind 'Database' was not found.");
    if (request.body.csl === 'denied') return { status: 401, body: '' };
    if (request.body.csl === 'text') return { status: 400, body: 'BadRequest_DatabaseNotExist: Request is invalid and cannot be executed.\nError details: ...' };
    if (request.body.csl === 'html') return { status: 200, body: '<html>hello</html>' };
    return v2([['a', 'int']], [], { HasErrors: true, OneApiErrors: [{ error: { code: 'Partial', '@message': 'Partial query failure: low memory' } }] });
  });
  assert.equal((await query(conn(), 'bad', {})).error, "Semantic error: SEM0100: 'take' operator: Failed to resolve table or column expression named 'Flightz'");
  assert.match((await query(conn(), 'nodb', {})).error, /was not found\. Check the database name/);
  assert.match((await query(conn(), 'denied', {})).error, /did not accept the sign-in \(401\)/);
  assert.match((await query(conn(), 'text', {})).error, /HTTP 400: BadRequest_DatabaseNotExist.*Check the database name/);
  assert.match((await query(conn(), 'html', {})).error, /did not answer with JSON/);
  assert.equal((await query(conn(), 'partial', {})).error, 'Partial query failure: low memory');
  assert.match(messageOf(Object.assign(new Error('x'), { code: 'ECONNREFUSED' }), conn()), /Nothing answers at http:\/\/localhost:8080/);
  assert.match(messageOf(new Error('Query timed out'), conn({ queryTimeout: 5 })), /5 seconds, under Advanced settings/);
  assert.match(messageOf(Object.assign(new Error('Forbidden'), { status: 403 }), conn()), /viewer role/);
});

test('Stop cancels the query on the cluster by its client request id and frees the grid', async () => {
  let n = 0;
  hooks.newId = () => `RosettaDbtStudio;id-${(n += 1)}`;
  const requests = server((request) =>
    request.body.csl.startsWith('.cancel query')
      ? v1([['RunningQueryCanceled', 'bool'], ['ClientRequestId', 'string']], [[true, 'RosettaDbtStudio;id-1']])
      : v2([['a', 'int']], [[1]]),
  );
  let cancel = null;
  const running = query(conn(), 'range x from 1 to 10000000000 step 1 | summarize sum(x) // WAIT', { onCancelable: (fn) => (cancel = fn) });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(typeof cancel, 'function');
  await cancel();
  assert.deepEqual(await running, { success: false, error: 'Query cancelled' });
  const cancelRequest = requests.find((r) => r.body.csl.startsWith('.cancel'));
  assert.equal(cancelRequest.path, '/v1/rest/mgmt');
  assert.equal(cancelRequest.body.csl, '.cancel query "RosettaDbtStudio;id-1"');
  assert.equal(requests[0].headers['x-ms-client-request-id'], 'RosettaDbtStudio;id-1');
});

test('a query the cluster reports as cancelled reads Query cancelled', async () => {
  server(() => v2([['a', 'int']], [], { HasErrors: true, Cancelled: false, OneApiErrors: [{ error: { '@type': 'Kusto.Data.Exceptions.KustoClientRequestCanceledByUserException', '@message': 'Query cancelled by the user\'s request (E_QUERY_CANCELLED)' } }] }));
  assert.deepEqual(await query(conn(), 'T', {}), { success: false, error: 'Query cancelled' });
  assert.throws(() => readV2({ error: { '@message': 'nope' } }), /nope/);
});

test('an access token is sent as a bearer token', async () => {
  const requests = server(() => v2([['ok', 'int']], [[1]]));
  await testConnection(conn({ authType: 'token', token: 'Bearer abc.def' }));
  assert.equal(requests[0].headers.Authorization, 'Bearer abc.def');
});

test('an app registration gets its token from Microsoft Entra ID once and reuses it', async () => {
  const calls = [];
  const realFetch = hooks.fetch;
  hooks.fetch = async (url, options) => {
    calls.push({ url, body: new URLSearchParams(options.body) });
    return { ok: true, status: 200, text: async () => JSON.stringify({ access_token: 'app-token', expires_in: 3600 }) };
  };
  try {
    const requests = server(() => v2([['ok', 'int']], [[1]]));
    const app = conn({ clusterUrl: 'https://c1.westeurope.kusto.windows.net', authType: 'app', tenantId: 'contoso.onmicrosoft.com', clientId: 'cid', password: 's3cret' });
    await testConnection(app);
    await testConnection(app);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, 'https://login.microsoftonline.com/contoso.onmicrosoft.com/oauth2/v2.0/token');
    assert.equal(calls[0].body.get('grant_type'), 'client_credentials');
    assert.equal(calls[0].body.get('client_id'), 'cid');
    assert.equal(calls[0].body.get('client_secret'), 's3cret');
    assert.equal(calls[0].body.get('scope'), 'https://c1.westeurope.kusto.windows.net/.default');
    assert.equal(requests[1].headers.Authorization, 'Bearer app-token');
    tokenCache.clear();
    hooks.fetch = async () => ({ ok: false, status: 400, text: async () => JSON.stringify({ error_description: 'AADSTS7000215: Invalid client secret provided.\nTrace ID: x' }) });
    await assert.rejects(testConnection(app), /did not give a token for the app registration: AADSTS7000215: Invalid client secret provided\.$/);
  } finally {
    hooks.fetch = realFetch;
  }
});

test('the Azure CLI gives the token for the cluster, and its absence is explained', async () => {
  const realExec = hooks.execFile;
  const calls = [];
  hooks.execFile = async (file, args) => {
    calls.push([file, ...args]);
    return JSON.stringify({ accessToken: 'cli-token', expires_on: Math.floor(Date.now() / 1000) + 3600 });
  };
  try {
    const requests = server(() => v2([['ok', 'int']], [[1]]));
    await testConnection(conn({ clusterUrl: 'https://c1.kusto.windows.net', authType: 'azcli', tenantId: 't1', azPath: '/opt/az/bin/az' }));
    assert.deepEqual(calls[0], ['/opt/az/bin/az', 'account', 'get-access-token', '--resource', 'https://c1.kusto.windows.net', '--output', 'json', '--tenant', 't1']);
    assert.equal(requests[0].headers.Authorization, 'Bearer cli-token');
    tokenCache.clear();
    hooks.execFile = async () => {
      throw Object.assign(new Error('spawn az ENOENT'), { code: 'ENOENT' });
    };
    await assert.rejects(testConnection(conn({ authType: 'azcli' })), /Azure CLI \(az(\.cmd)?\) was not found/);
    hooks.execFile = async () => {
      throw Object.assign(new Error('exit 1'), { code: 1, stderr: 'ERROR: Please run \'az login\' to setup account.\n' });
    };
    await assert.rejects(testConnection(conn({ authType: 'azcli' })), /gave no token: ERROR: Please run 'az login'/);
  } finally {
    hooks.execFile = realExec;
  }
});

const SCHEMA = {
  Databases: {
    demo: {
      Name: 'demo',
      Tables: { Flights: { Name: 'Flights', OrderedColumns: [{ Name: 'carrier', CslType: 'string' }, { Name: 'departs', Type: 'System.DateTime' }] } },
      MaterializedViews: { DelaysByCarrier: { Name: 'DelaysByCarrier', OrderedColumns: [{ Name: 'carrier', CslType: 'string' }, { Name: 'flights', CslType: 'long' }] } },
      ExternalTables: { Archive: { Name: 'Archive', OrderedColumns: [{ Name: 'id', CslType: 'long' }] } },
      Functions: {
        DelayedFlights: { Name: 'DelayedFlights', InputParameters: [], OutputColumns: [] },
        ByCarrier: { Name: 'ByCarrier', InputParameters: [{ Name: 'c', CslType: 'string' }], OutputColumns: [] },
        Broken: { Name: 'Broken', InputParameters: [], OutputColumns: [] },
      },
    },
    logs: { Name: 'logs', Tables: { Events: { Name: 'Events', OrderedColumns: [{ Name: 'ts', CslType: 'datetime' }] } } },
  },
};

test('the Data tree has each database as a schema, with tables, external tables, materialized views and functions', async () => {
  const requests = server((request) => {
    if (request.body.csl === '.show databases schema as json') return v1([['DatabaseSchema', 'string']], [[JSON.stringify(SCHEMA)]]);
    if (request.body.csl === "['DelayedFlights']() | getschema") {
      return v2([['ColumnName', 'string'], ['ColumnOrdinal', 'int'], ['DataType', 'string'], ['ColumnType', 'string']], [['carrier', 0, 'System.String', 'string'], ['delay_minutes', 1, 'System.Int32', 'int']]);
    }
    return error('Semantic error', 'Failed to resolve table');
  });
  const { tables } = await extractSchema(conn());
  const shape = tables.map((t) => [t.schema, t.name, t.type, t.columns.map((c) => `${c.name}:${c.typeName}`).join(',')]);
  assert.deepEqual(shape, [
    ['demo', 'Flights', 'TABLE', 'carrier:string,departs:datetime'],
    ['demo', 'Archive', 'EXTERNAL TABLE', 'id:long'],
    ['demo', 'DelaysByCarrier', 'VIEW', 'carrier:string,flights:long'],
    ['demo', 'DelayedFlights', 'VIEW', 'carrier:string,delay_minutes:int'],
    ['demo', 'Broken', 'VIEW', ''],
    ['logs', 'Events', 'TABLE', 'ts:datetime'],
  ]);
  assert.equal(tables[0].columns[0].ordinalPosition, 1);
  assert.equal(tables[0].columns[0].primaryKey, false);
  const getschema = requests.find((r) => r.body.csl.includes('getschema'));
  assert.equal(getschema.body.db, 'demo');
});

test('the Data tree falls back to one schema command a database when the cluster refuses the bulk one', async () => {
  const requests = server((request) => {
    if (request.body.csl === '.show databases schema as json') return error('Forbidden: not a cluster viewer', null, 403);
    if (request.body.csl === '.show databases') return v1([['DatabaseName', 'string']], [['logs'], ['demo']]);
    if (request.body.csl === ".show database ['logs'] schema as json") return v1([['DatabaseSchema', 'string']], [[JSON.stringify({ Databases: { logs: SCHEMA.Databases.logs } })]]);
    return error('Forbidden', null, 403);
  });
  const { tables } = await extractSchema(conn());
  assert.deepEqual(tables.map((t) => `${t.schema}.${t.name}`), ['logs.Events']);
  assert.ok(requests.some((r) => r.body.csl === ".show database ['demo'] schema as json"));
});

test('the database picker lists the databases the user can see, sorted', async () => {
  const requests = server(() => v1([['DatabaseName', 'string'], ['PrettyName', 'string']], [['demo', null], ['NetDefaultDB', null], ['demo', null]]));
  assert.deepEqual(await listDatabases(conn({ database: '' })), ['demo', 'NetDefaultDB']);
  assert.equal(requests[0].body.db, 'NetDefaultDB');
  await assert.rejects(listDatabases(conn({ clusterUrl: '' })), /Cluster URL is required/);
  setTransport(async () => {
    throw Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' });
  });
  await assert.rejects(listDatabases(conn()), /Nothing answers/);
});

test('same target, name hint and the agent hint', () => {
  assert.equal(sameTarget(conn({ clusterUrl: 'HTTP://localhost:8080/' }), conn({ database: 'DEMO' })), true);
  assert.equal(sameTarget(conn(), conn({ database: 'other' })), false);
  assert.equal(nameHint(conn({ clusterUrl: 'https://mycluster.westeurope.kusto.windows.net' })), 'mycluster-demo');
  const hint = agentHint();
  assert.match(hint, /KQL/);
  assert.match(hint, /database\("name"\)\.Table/);
  assert.match(hint, /\.show tables/);
  assert.equal(descriptor.lineageDialect, 'generic');
});
