// A local stand-in for Amazon Athena, for the Athena extension's live tests
// without an AWS account. It answers the Athena API calls the extension
// (and dbt-athena's connection check) make, and runs the SQL on a local
// Trino (Athena engine 3 is Trino-based), through the Trino extension's own
// client. It takes both forms of the API: JSON with an X-Amz-Target header
// (what the extension sends) and the REST form newer AWS SDKs send (what
// dbt-athena sends through boto3).
//
//   docker compose -f scripts/live/compose.yml --profile trino up -d
//   node scripts/live/athena-trino-shim.cjs        # listens on 127.0.0.1:4599
//   ATHENA_ENDPOINT=http://127.0.0.1:4599 npm run test:live -- athena
//
// What it does NOT cover, because only AWS can: whether AWS accepts the
// signature and the keys (the shim checks only that every request is signed
// in the SigV4 form), IAM permissions, S3 result files, the Glue Data
// Catalog, Athena's own SQL differences from Trino, and workgroup limits.
// The signing itself is checked against botocore's in the unit tests.
//
// Settings: ATHENA_SHIM_PORT (4599), ATHENA_SHIM_TRINO_HOST (127.0.0.1),
// ATHENA_SHIM_TRINO_PORT (8080), ATHENA_SHIM_CATALOG (memory): the Trino
// catalog that stands in for AwsDataCatalog.
const http = require('node:http');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

const trino = require(path.join(__dirname, '..', '..', 'extensions', 'trino', 'main.js')).internals;

const PORT = Number(process.env.ATHENA_SHIM_PORT) || 4599;
const CATALOG = process.env.ATHENA_SHIM_CATALOG || 'memory';
const trinoConn = (schema) => ({
  type: 'trino',
  host: process.env.ATHENA_SHIM_TRINO_HOST || '127.0.0.1',
  port: Number(process.env.ATHENA_SHIM_TRINO_PORT) || 8080,
  authType: 'none',
  username: 'athena-shim',
  catalog: CATALOG,
  schema,
});

const executions = new Map();
const SIGNED = /^AWS4-HMAC-SHA256 Credential=[^/]+\/\d{8}\/[a-z0-9-]+\/athena\/aws4_request, SignedHeaders=[a-z0-9;-]+, Signature=[0-9a-f]{64}$/;

const baseType = (type) => String(type || 'varchar').replace(/\(.*$/, '').toLowerCase();
const text = (value) => (value === null || value === undefined ? null : typeof value === 'object' ? JSON.stringify(value) : String(value));
const statementType = (sql, updateType) => {
  if (/^\s*(SHOW|DESCRIBE|EXPLAIN)\b/i.test(sql)) return 'UTILITY';
  if (!updateType || /^INSERT/i.test(updateType)) return 'DML';
  return 'DDL';
};

const start = (payload) => {
  const id = randomUUID();
  const context = payload.QueryExecutionContext || {};
  const execution = { id, sql: payload.QueryString, state: 'RUNNING', stop: null, result: null, reason: null, schema: context.Database || 'default' };
  executions.set(id, execution);
  trino
    .runStatement(trinoConn(execution.schema), payload.QueryString, {
      onCancelable: (fn) => {
        execution.stop = fn;
      },
    })
    .then((result) => {
      if (execution.state === 'CANCELLED') return;
      execution.result = result;
      execution.type = statementType(execution.sql, result.updateType);
      execution.state = 'SUCCEEDED';
    })
    .catch((error) => {
      if (execution.state === 'CANCELLED') return;
      execution.state = 'FAILED';
      execution.reason = error.message;
    });
  return { QueryExecutionId: id };
};

const results = (payload) => {
  const execution = executions.get(payload.QueryExecutionId);
  if (!execution || execution.state !== 'SUCCEEDED') throw Object.assign(new Error('Query has not yet finished'), { type: 'InvalidRequestException' });
  const columns = execution.type === 'DDL' ? [] : execution.result.columns;
  const header = execution.type === 'DML' && columns.length ? [columns.map((c) => c.name)] : [];
  const all = [...header, ...execution.result.rows.map((row) => row.map(text))];
  const from = payload.NextToken ? Number(payload.NextToken) : 0;
  const size = Math.min(Number(payload.MaxResults) || 1000, 1000);
  const page = all.slice(from, from + size);
  const answer = {
    ResultSet: {
      Rows: page.map((row) => ({ Data: row.map((value) => (value === null ? {} : { VarCharValue: value })) })),
      ResultSetMetadata: {
        ColumnInfo: columns.map((c) => ({ CatalogName: 'hive', Name: c.name, Label: c.name, Type: baseType(c.type), Nullable: 'UNKNOWN', CaseSensitive: true })),
      },
    },
  };
  if (from + size < all.length) answer.NextToken = String(from + size);
  return answer;
};

const actions = {
  StartQueryExecution: start,
  GetQueryExecution: (payload) => {
    const execution = executions.get(payload.QueryExecutionId);
    if (!execution) throw Object.assign(new Error(`QueryExecution ${payload.QueryExecutionId} was not found`), { type: 'InvalidRequestException' });
    return {
      QueryExecution: {
        QueryExecutionId: execution.id,
        Query: execution.sql,
        StatementType: execution.type || 'DML',
        Status: { State: execution.state, ...(execution.reason ? { StateChangeReason: execution.reason } : {}) },
        QueryExecutionContext: { Catalog: 'AwsDataCatalog', Database: execution.schema },
        ResultConfiguration: { OutputLocation: `s3://athena-shim/results/${execution.id}.csv` },
        Statistics: { DataScannedInBytes: 0, EngineExecutionTimeInMillis: 1 },
        WorkGroup: 'primary',
        EngineVersion: { SelectedEngineVersion: 'AUTO', EffectiveEngineVersion: 'Athena engine version 3' },
      },
    };
  },
  GetQueryResults: results,
  StopQueryExecution: (payload) => {
    const execution = executions.get(payload.QueryExecutionId);
    if (execution && execution.state === 'RUNNING') {
      execution.state = 'CANCELLED';
      if (execution.stop) execution.stop();
    }
    return {};
  },
  ListDataCatalogs: () => ({ DataCatalogsSummary: [{ CatalogName: 'AwsDataCatalog', Type: 'GLUE' }] }),
  ListDatabases: async () => {
    const answer = await trino.runStatement(trinoConn(undefined), `SHOW SCHEMAS FROM ${CATALOG}`);
    return { DatabaseList: answer.rows.map(([name]) => ({ Name: name })) };
  },
  GetWorkGroup: (payload) => ({
    WorkGroup: {
      Name: payload.WorkGroup || 'primary',
      State: 'ENABLED',
      Configuration: {
        ResultConfiguration: { OutputLocation: 's3://athena-shim/results/' },
        EnforceWorkGroupConfiguration: false,
        EngineVersion: { SelectedEngineVersion: 'AUTO', EffectiveEngineVersion: 'Athena engine version 3' },
      },
    },
  }),
};

// The REST form: method and path to the action and its payload.
const ROUTES = [
  ['POST', /^\/query-executions$/, 'StartQueryExecution', () => ({})],
  ['GET', /^\/query-executions\/([^/]+)$/, 'GetQueryExecution', (m) => ({ QueryExecutionId: m[1] })],
  ['GET', /^\/query-executions\/([^/]+)\/results$/, 'GetQueryResults', (m) => ({ QueryExecutionId: m[1] })],
  ['POST', /^\/query-executions\/([^/]+)\/stop$/, 'StopQueryExecution', (m) => ({ QueryExecutionId: m[1] })],
  ['GET', /^\/workgroups\/([^/]+)$/, 'GetWorkGroup', (m) => ({ WorkGroup: m[1] })],
  ['GET', /^\/data-catalogs$/, 'ListDataCatalogs', () => ({})],
  ['GET', /^\/data-catalogs\/([^/]+)\/databases$/, 'ListDatabases', (m) => ({ CatalogName: m[1] })],
];

const server = http.createServer((request, response) => {
  const chunks = [];
  request.on('data', (chunk) => chunks.push(chunk));
  request.on('end', async () => {
    const reply = (status, body) => {
      response.writeHead(status, { 'Content-Type': 'application/x-amz-json-1.1', 'x-amzn-RequestId': randomUUID() });
      response.end(JSON.stringify(body));
    };
    const url = new URL(request.url, 'http://shim');
    let action = String(request.headers['x-amz-target'] || '').replace('AmazonAthena.', '');
    let fromPath = {};
    if (!action) {
      const route = ROUTES.find(([method, pattern]) => method === request.method && pattern.test(url.pathname));
      if (route) {
        action = route[2];
        fromPath = { ...route[3](route[1].exec(url.pathname).map(decodeURIComponent)), ...Object.fromEntries(url.searchParams) };
      }
    }
    if (!SIGNED.test(String(request.headers.authorization || '')) || !request.headers['x-amz-date']) {
      reply(403, { __type: 'MissingAuthenticationTokenException', message: 'Missing Authentication Token' });
      return;
    }
    if (!actions[action]) {
      reply(400, { __type: 'UnknownOperationException', message: `The shim does not answer ${action || `${request.method} ${url.pathname}`}` });
      return;
    }
    try {
      reply(200, await actions[action]({ ...JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'), ...fromPath }));
    } catch (error) {
      reply(400, { __type: error.type || 'InvalidRequestException', Message: error.message });
    }
  });
});

server.listen(PORT, '127.0.0.1', () => {
  // eslint-disable-next-line no-console
  console.log(`Athena stand-in on http://127.0.0.1:${PORT}, SQL on Trino catalog "${CATALOG}"`);
});
