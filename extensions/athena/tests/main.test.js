// The main half against a stand-in for the Athena API: what Studio is
// given, request signing, the dbt profile, the JDBC URL, results, Stop and
// errors.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const extension = require('../main.js');
const {
  descriptor,
  dbtSupport,
  rosettaSupport,
  validate,
  test: testConnection,
  query,
  extractSchema,
  listCatalogs,
  listDatabases,
  sameTarget,
  nameHint,
  agentHint,
  credentialsOf,
  sign,
  toCell,
  uniqueNames,
  studioPaging,
  setTransport,
  setClock,
  setSleep,
  setHome,
} = extension.internals;

// The Athena API as a list of executions. `run(sql, request)` gives
// { columns: [[name, type]], rows: [[...text]], type } or { error }.
const athena = (run) => {
  const calls = [];
  const executions = new Map();
  let next = 0;
  setTransport(async (options, body, signal) => {
    const action = options.headers['X-Amz-Target'].replace('AmazonAthena.', '');
    const payload = JSON.parse(body.toString('utf8'));
    calls.push({ action, payload, options });
    const ok = (value) => ({ status: 200, headers: {}, body: JSON.stringify(value) });
    if (action === 'StartQueryExecution') {
      const id = `q${(next += 1)}`;
      executions.set(id, { sql: payload.QueryString, polls: 0, result: payload.QueryString === 'WAIT' ? null : run(payload.QueryString, payload) });
      return ok({ QueryExecutionId: id });
    }
    if (action === 'GetQueryExecution') {
      const execution = executions.get(payload.QueryExecutionId);
      execution.polls += 1;
      let state = execution.polls < 2 ? 'RUNNING' : 'SUCCEEDED';
      if (execution.stopped) state = 'CANCELLED';
      else if (!execution.result) state = 'RUNNING';
      else if (execution.result.error && execution.polls >= 2) state = 'FAILED';
      return ok({
        QueryExecution: {
          QueryExecutionId: payload.QueryExecutionId,
          StatementType: (execution.result && execution.result.type) || 'DML',
          Status: { State: state, StateChangeReason: execution.result && execution.result.error },
        },
      });
    }
    if (action === 'GetQueryResults') {
      const { result } = executions.get(payload.QueryExecutionId);
      const header = (result.type || 'DML') === 'DML' ? [result.columns.map(([name]) => name)] : [];
      const all = [...header, ...result.rows];
      const start = payload.NextToken ? Number(payload.NextToken) : 0;
      const page = all.slice(start, start + (result.pageSize || payload.MaxResults));
      const end = start + page.length;
      return ok({
        ResultSet: {
          Rows: page.map((row) => ({ Data: row.map((value) => (value === null ? {} : { VarCharValue: value })) })),
          ResultSetMetadata: { ColumnInfo: result.columns.map(([Name, Type]) => ({ Name, Label: Name, Type })) },
        },
        ...(end < all.length ? { NextToken: String(end) } : {}),
      });
    }
    if (action === 'StopQueryExecution') {
      executions.get(payload.QueryExecutionId).stopped = true;
      return ok({});
    }
    if (action === 'ListDataCatalogs') return ok({ DataCatalogsSummary: [{ CatalogName: 'AwsDataCatalog' }, { CatalogName: 'lake' }] });
    if (action === 'ListDatabases') {
      return payload.NextToken
        ? ok({ DatabaseList: [{ Name: 'sales' }] })
        : ok({ DatabaseList: [{ Name: 'default' }, { Name: 'information_schema' }], NextToken: 'p2' });
    }
    return { status: 400, headers: {}, body: JSON.stringify({ __type: 'InvalidRequestException', Message: `unknown ${action}` }) };
  });
  return calls;
};

const conn = (extra = {}) => ({
  type: 'athena',
  name: 'local',
  region: 'eu-central-1',
  workgroup: 'primary',
  outputLocation: 's3://results/athena/',
  catalog: 'AwsDataCatalog',
  database: 'sales',
  authType: 'keys',
  username: 'AKIDEXAMPLE',
  password: 'wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY',
  ...extra,
});
const refs = { env: (field) => `{{ env_var("db-${field}-local") }}` };

test.beforeEach(() => setSleep(async () => {}));
test.afterEach(() => {
  setTransport(null);
  setClock(null);
  setSleep(null);
  setHome(null);
});

test('the descriptor names the type, dialect and quoting', () => {
  assert.equal(descriptor.type, 'athena');
  assert.equal(descriptor.displayName, 'Amazon Athena');
  assert.equal(descriptor.sql.rules.quote, 'double');
  assert.equal(descriptor.lineageDialect, 'athena');
});

test('activate registers the connection type, the integrations and the pickers', async () => {
  const registered = [];
  const handlers = {};
  extension.activate({
    connections: { register: (item) => registered.push(item) },
    ipc: { handle: (channel, fn) => { handlers[channel] = fn; } },
    log: { info: () => {} },
  });
  const [item] = registered;
  ['validate', 'test', 'query', 'extractSchema', 'sameTarget', 'nameHint', 'agentHint', 'dispose'].forEach((name) =>
    assert.equal(typeof item[name], 'function', name),
  );
  assert.equal(item.integrations['rosetta.dbt'], dbtSupport);
  assert.equal(item.integrations['rosetta.rosetta-cli'], rosettaSupport);
  const calls = athena(() => ({ columns: [], rows: [] }));
  assert.deepEqual(await handlers['athena:list-catalogs'](null, conn()), { ok: true, items: ['AwsDataCatalog', 'lake'] });
  assert.deepEqual(await handlers['athena:list-databases'](null, conn()), { ok: true, items: ['default', 'sales'] });
  assert.equal(calls.find((c) => c.action === 'ListDatabases').payload.CatalogName, 'AwsDataCatalog');
  assert.deepEqual(await handlers['athena:list-databases'](null, { region: '' }), { ok: false, error: 'Region is required' });
});

test('requests are signed exactly as the AWS SDK signs them (botocore 1.45 reference)', () => {
  const body = '{"QueryString":"SELECT 1"}';
  const base = {
    method: 'POST',
    url: 'https://athena.eu-central-1.amazonaws.com/',
    headers: { 'Content-Type': 'application/x-amz-json-1.1', 'X-Amz-Target': 'AmazonAthena.StartQueryExecution' },
    body,
    region: 'eu-central-1',
    service: 'athena',
    now: new Date('2026-12-15T20:09:33Z'),
  };
  const keys = { accessKeyId: 'AKIDEXAMPLE', secretAccessKey: 'wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY', sessionToken: '' };
  const plain = sign({ ...base, credentials: keys });
  assert.equal(plain['X-Amz-Date'], '20261215T200933Z');
  assert.equal(
    plain.Authorization,
    'AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE/20261215/eu-central-1/athena/aws4_request, SignedHeaders=content-type;host;x-amz-date;x-amz-target, Signature=abbc7833d6d98fb0077f9fd59440804974d0d4a14141706cd69e2e0e07f33fea',
  );
  const withToken = sign({ ...base, credentials: { ...keys, sessionToken: 'TOKEN123' } });
  assert.equal(withToken['X-Amz-Security-Token'], 'TOKEN123');
  assert.match(withToken.Authorization, /SignedHeaders=content-type;host;x-amz-date;x-amz-security-token;x-amz-target, Signature=c14ffb8f64078f99ef9a88694763e7f81e6b18aa615a312c5393cb53d3cca4fc$/);
});

test('a call goes to the regional endpoint, signed, with the Athena target', async () => {
  setClock(() => new Date('2026-12-15T20:09:33Z'));
  const calls = athena(() => ({ columns: [['ok', 'integer']], rows: [['1']] }));
  assert.equal(await testConnection(conn()), true);
  const start = calls[0];
  assert.equal(start.action, 'StartQueryExecution');
  assert.equal(start.options.hostname, 'athena.eu-central-1.amazonaws.com');
  assert.equal(start.options.protocol, 'https:');
  assert.match(start.options.headers.Authorization, /^AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE\/20261215\/eu-central-1\/athena\/aws4_request/);
  assert.deepEqual(start.payload.QueryExecutionContext, { Catalog: 'AwsDataCatalog', Database: 'sales' });
  assert.equal(start.payload.WorkGroup, 'primary');
  assert.deepEqual(start.payload.ResultConfiguration, { OutputLocation: 's3://results/athena/' });
  assert.ok(start.payload.ClientRequestToken);
  const local = athena(() => ({ columns: [['ok', 'integer']], rows: [['1']] }));
  await testConnection(conn({ endpoint: 'http://127.0.0.1:4599', outputLocation: '' }));
  assert.equal(local[0].options.hostname, '127.0.0.1');
  assert.equal(local[0].options.port, 4599);
  assert.equal(local[0].payload.ResultConfiguration, undefined);
});

test('results drop the header row, keep types and read every page', async () => {
  athena(() => ({
    columns: [['id', 'bigint'], ['name', 'varchar'], ['amount', 'decimal'], ['ok', 'boolean'], ['score', 'double'], ['id', 'integer']],
    rows: [
      ['9007199254740993', 'ada', '12.50', 'true', '1.5', '1'],
      ['2', null, '7.25', 'false', 'NaN', '2'],
      ['3', 'linus', '1.00', 'true', '2', '3'],
    ],
    pageSize: 2,
  }));
  const result = await query(conn(), 'SELECT * FROM t');
  assert.equal(result.success, true);
  assert.equal(result.rowCount, 3);
  assert.deepEqual(result.fields.map((f) => f.name), ['id', 'name', 'amount', 'ok', 'score', 'id_2']);
  assert.deepEqual(result.data[0], { id: '9007199254740993', name: 'ada', amount: '12.50', ok: true, score: 1.5, id_2: 1 });
  assert.equal(result.data[1].name, null);
  assert.equal(result.data[1].id, 2);
  assert.ok(Number.isNaN(result.data[1].score));
});

test('a statement without a header row (SHOW, DDL) keeps its first row', async () => {
  athena(() => ({ type: 'UTILITY', columns: [['tab_name', 'string']], rows: [['orders'], ['tab_name']] }));
  const result = await query(conn(), 'SHOW TABLES');
  assert.deepEqual(result.data, [{ tab_name: 'orders' }, { tab_name: 'tab_name' }]);
});

test('a run of statements runs each in turn and shows the last', async () => {
  const calls = athena((sql) => (sql.startsWith('SELECT') ? { columns: [['n', 'integer']], rows: [['2']] } : { type: 'DDL', columns: [], rows: [] }));
  const result = await query(conn(), 'CREATE TABLE t AS SELECT 2 AS n; SELECT n FROM t;');
  assert.deepEqual(calls.filter((c) => c.action === 'StartQueryExecution').map((c) => c.payload.QueryString), ['CREATE TABLE t AS SELECT 2 AS n', 'SELECT n FROM t']);
  assert.deepEqual(result.data, [{ n: 2 }]);
});

test("Studio's notebook wrapper is turned into a LIMIT", async () => {
  const calls = athena(() => ({ columns: [['n', 'integer']], rows: [['1']] }));
  await query(conn(), 'SELECT * FROM (\nSELECT n FROM t ORDER BY n\n) AS rs_result LIMIT 500');
  assert.equal(calls[0].payload.QueryString, 'SELECT n FROM t ORDER BY n\nLIMIT 500');
  assert.equal(typeof studioPaging, 'function');
});

test('a failed query shows the reason Athena gives', async () => {
  athena(() => ({ error: "TABLE_NOT_FOUND: line 1:15: Table 'awsdatacatalog.sales.nope' does not exist", columns: [], rows: [] }));
  assert.deepEqual(await query(conn(), 'SELECT * FROM nope'), {
    success: false,
    error: "TABLE_NOT_FOUND: line 1:15: Table 'awsdatacatalog.sales.nope' does not exist",
  });
});

test('AWS errors are put in words', async () => {
  setTransport(async () => ({
    status: 400,
    headers: {},
    body: JSON.stringify({ __type: 'UnrecognizedClientException', message: 'The security token included in the request is invalid.' }),
  }));
  await assert.rejects(testConnection(conn()), /AWS did not accept the access key: The security token included in the request is invalid/);
  setTransport(async () => ({
    status: 400,
    headers: {},
    body: JSON.stringify({ __type: 'com.amazon#InvalidRequestException', Message: 'No output location provided. An output location is required either through the Workgroup result configuration setting or as an API input.' }),
  }));
  const result = await query(conn({ outputLocation: '' }), 'SELECT 1');
  assert.match(result.error, /Set the query result location/);
});

test('Stop asks Athena to stop the query', async () => {
  setSleep((ms) => new Promise((resolve) => setTimeout(resolve, Math.min(ms, 10))));
  const calls = athena(() => ({ columns: [], rows: [] }));
  let stop = null;
  const running = query(conn(), 'WAIT', { onCancelable: (fn) => { stop = fn; } });
  await new Promise((resolve) => setTimeout(resolve, 50));
  await stop();
  assert.deepEqual(await running, { success: false, error: 'Query cancelled' });
  assert.deepEqual(calls.find((c) => c.action === 'StopQueryExecution').payload, { QueryExecutionId: 'q1' });
});

test('the Data tree reads the database from information_schema', async () => {
  const calls = athena(() => ({
    columns: [['table_schema', 'varchar'], ['table_name', 'varchar'], ['table_type', 'varchar'], ['column_name', 'varchar'], ['ordinal_position', 'bigint'], ['data_type', 'varchar'], ['is_nullable', 'varchar']],
    rows: [
      ['sales', 'orders', 'BASE TABLE', 'id', '1', 'bigint', 'YES'],
      ['sales', 'orders', 'BASE TABLE', 'amount', '2', 'decimal(10,2)', 'YES'],
      ['sales', 'v_orders', 'VIEW', 'id', '1', 'bigint', 'YES'],
    ],
  }));
  const { tables } = await extractSchema(conn());
  assert.match(calls[0].payload.QueryString, /WHERE c\.table_schema = 'sales'/);
  assert.deepEqual(tables.map((t) => [t.name, t.type]), [['orders', 'TABLE'], ['v_orders', 'VIEW']]);
  assert.equal(tables[0].columns[1].precision, 10);
  assert.equal(tables[0].columns[1].scale, 2);
  assert.equal(tables[0].columns[0].primaryKey, false);
});

test('validate checks the region, the S3 location, the key and the endpoint', async () => {
  await assert.rejects(validate(conn({ region: '' })), /Region is required/);
  await assert.rejects(validate(conn({ region: 'Frankfurt' })), /code such as us-east-1/);
  await assert.rejects(validate(conn({ outputLocation: 'results/' })), /S3 path/);
  await assert.rejects(validate(conn({ username: '' })), /Access key ID is required/);
  await assert.rejects(validate(conn({ endpoint: 'localhost:4599' })), /endpoint is a URL/);
  await validate(conn({ authType: 'profile', username: '' }));
  await validate(conn({ region: 'us-gov-west-1' }));
});

test('credentials come from the form, a profile or the environment', () => {
  assert.equal(credentialsOf(conn()).accessKeyId, 'AKIDEXAMPLE');
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'athena-home-'));
  fs.mkdirSync(path.join(home, '.aws'));
  fs.writeFileSync(path.join(home, '.aws', 'credentials'), '[default]\naws_access_key_id = AKIA1\naws_secret_access_key = s1\n\n[work]\naws_access_key_id=AKIA2\naws_secret_access_key=s2\naws_session_token=t2 ; comment\n');
  setHome(() => home);
  assert.deepEqual(credentialsOf(conn({ authType: 'profile', profile: 'work' })), { accessKeyId: 'AKIA2', secretAccessKey: 's2', sessionToken: 't2' });
  assert.equal(credentialsOf(conn({ authType: 'profile', profile: '' })).accessKeyId, 'AKIA1');
  assert.throws(() => credentialsOf(conn({ authType: 'profile', profile: 'sso' })), /has no access keys/);
  const saved = { ...process.env };
  process.env.AWS_ACCESS_KEY_ID = 'AKIA3';
  process.env.AWS_SECRET_ACCESS_KEY = 's3';
  delete process.env.AWS_SESSION_TOKEN;
  assert.deepEqual(credentialsOf(conn({ authType: 'environment' })), { accessKeyId: 'AKIA3', secretAccessKey: 's3', sessionToken: '' });
  delete process.env.AWS_ACCESS_KEY_ID;
  assert.throws(() => credentialsOf(conn({ authType: 'environment' })), /not set in the environment/);
  Object.assign(process.env, saved);
  fs.rmSync(home, { recursive: true });
});

test('the dbt profile follows dbt-athena-community', () => {
  assert.deepEqual(dbtSupport.toProfileOutput(conn(), refs), {
    type: 'athena',
    region_name: 'eu-central-1',
    database: 'awsdatacatalog',
    schema: 'sales',
    work_group: 'primary',
    threads: 4,
    s3_staging_dir: 's3://results/athena/',
    aws_access_key_id: '{{ env_var("db-user-local") }}',
    aws_secret_access_key: '{{ env_var("db-password-local") }}',
  });
  assert.equal(dbtSupport.adapterPackage, 'dbt-athena-community');
  const profile = dbtSupport.toProfileOutput(conn({ authType: 'profile', profile: 'work', endpoint: 'http://127.0.0.1:4599' }), refs);
  assert.equal(profile.aws_profile_name, 'work');
  assert.equal(profile.aws_access_key_id, undefined);
  assert.equal(profile.endpoint_url, 'http://127.0.0.1:4599');
  assert.equal(dbtSupport.toProfileOutput(conn({ authType: 'environment' }), refs).aws_secret_access_key, undefined);
});

test('an imported profile becomes a connection', () => {
  assert.deepEqual(
    dbtSupport.fromProfileOutput({ region_name: 'us-east-1', database: 'awsdatacatalog', schema: 'marts', s3_staging_dir: 's3://b/', work_group: 'wg', aws_profile_name: 'work' }),
    { region: 'us-east-1', workgroup: 'wg', catalog: 'AwsDataCatalog', database: 'marts', outputLocation: 's3://b/', authType: 'profile', profile: 'work' },
  );
  assert.equal(dbtSupport.fromProfileOutput({ region_name: 'r', aws_access_key_id: '{{ env_var("K") }}' }).username, undefined);
  assert.equal(dbtSupport.fromProfileOutput({ region_name: 'r' }).authType, 'environment');
});

test('the JDBC URL is for the Athena JDBC driver 3', () => {
  assert.equal(
    rosettaSupport.toJdbcUrl(conn()),
    'jdbc:athena://Region=eu-central-1;WorkGroup=primary;Catalog=AwsDataCatalog;Database=sales;OutputLocation=s3://results/athena/',
  );
  assert.match(rosettaSupport.toJdbcUrl(conn({ authType: 'profile', profile: 'work' })), /;CredentialsProvider=ProfileCredentials;ProfileName=work$/);
  assert.match(rosettaSupport.toJdbcUrl(conn({ authType: 'environment', outputLocation: '' })), /Database=sales;CredentialsProvider=DefaultChain$/);
});

test('helpers and hints', () => {
  assert.equal(toCell(undefined, 'integer'), null);
  assert.equal(toCell('12', 'smallint'), 12);
  assert.equal(toCell('x', 'varchar'), 'x');
  assert.deepEqual(uniqueNames([{ Name: 'a' }, { Name: 'a' }, {}]), ['a', 'a_2', 'column3']);
  assert.equal(sameTarget(conn(), conn({ username: 'other' })), true);
  assert.equal(sameTarget(conn(), conn({ database: 'other' })), false);
  assert.equal(nameHint(conn()), 'sales');
  assert.equal(nameHint(conn({ database: '' })), 'athena-eu-central-1');
  assert.match(agentHint(), /data scanned/);
  assert.equal(typeof listCatalogs, 'function');
  assert.equal(typeof listDatabases, 'function');
});
