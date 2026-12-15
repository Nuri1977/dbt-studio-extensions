// Main-process half of the Amazon Athena extension: how Studio reaches
// Athena. Athena has no wire protocol of its own: a query is started with
// the Athena API (StartQueryExecution), Studio waits for it to finish and
// reads its results (GetQueryResults). Athena writes the results to S3, in
// the workgroup's output location or the one on the form.
//
// Requests are signed with AWS Signature Version 4 using Node's own crypto
// and https modules, so the extension has no dependencies (no AWS SDK).
//
// A saved connection looks like:
//   { type: 'athena', name, region, workgroup, outputLocation, catalog,
//     database, authType: 'keys' | 'profile' | 'environment',
//     username (access key ID), password (secret access key), profile,
//     endpoint }

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const https = require('node:https');
const crypto = require('node:crypto');

const DEFAULT_REGION = 'us-east-1';
const DEFAULT_WORKGROUP = 'primary';
const DEFAULT_CATALOG = 'AwsDataCatalog';
const DEFAULT_DATABASE = 'default';
const SYSTEM_SCHEMAS = ['information_schema'];
const CONNECT_TIMEOUT_MS = 30000;
const PAGE_SIZE = 1000;
const USER_AGENT = 'rosetta-dbt-studio-athena/0.1.0';

// The same facts are given to `api.connections.register` in renderer.js.
const descriptor = {
  type: 'athena',
  displayName: 'Amazon Athena',
  aliases: ['aws-athena', 'awsathena'],
  capabilities: { dbt: true },
  sql: { rules: { quote: 'double', folding: 'lower', limit: 'limit' } },
  lineageDialect: 'athena',
};

const trimmed = (value) => (value == null ? '' : String(value).trim());
const regionOf = (conn) => trimmed(conn.region) || DEFAULT_REGION;
const workgroupOf = (conn) => trimmed(conn.workgroup) || DEFAULT_WORKGROUP;
const catalogOf = (conn) => trimmed(conn.catalog) || DEFAULT_CATALOG;
const databaseOf = (conn) => trimmed(conn.database) || DEFAULT_DATABASE;
const outputOf = (conn) => trimmed(conn.outputLocation);
const authOf = (conn) => (['keys', 'profile', 'environment'].includes(conn.authType) ? conn.authType : 'keys');
const endpointOf = (conn) => trimmed(conn.endpoint) || `https://athena.${regionOf(conn)}.amazonaws.com`;
const isTemplated = (value) => typeof value === 'string' && value.includes('{{');

// ------------------------------------------------------------------ dbt

// The adapter `dbt-athena-community` (type `athena`), maintained by dbt
// Labs. It needs the S3 location for query results (s3_staging_dir) unless
// the workgroup sets one. dbt's `database` is the data catalog (lower case,
// as dbt-athena expects) and its `schema` the Glue database.
const dbtSupport = {
  adapterType: 'athena',
  adapterPackage: 'dbt-athena-community',
  toProfileOutput: (conn, refs) => {
    const output = {
      type: 'athena',
      region_name: regionOf(conn),
      database: catalogOf(conn).toLowerCase(),
      schema: databaseOf(conn),
      work_group: workgroupOf(conn),
      threads: 4,
    };
    if (outputOf(conn)) output.s3_staging_dir = outputOf(conn);
    if (authOf(conn) === 'keys') {
      output.aws_access_key_id = refs.env('user');
      output.aws_secret_access_key = refs.env('password');
    } else if (authOf(conn) === 'profile' && trimmed(conn.profile)) {
      output.aws_profile_name = trimmed(conn.profile);
    }
    if (trimmed(conn.endpoint)) output.endpoint_url = trimmed(conn.endpoint);
    return output;
  },
  // For a dbt project that is cloned or imported: the connection settings
  // of its profiles.yml. Secrets are asked for.
  fromProfileOutput: (output) => {
    const result = {
      region: output.region_name || DEFAULT_REGION,
      workgroup: output.work_group || DEFAULT_WORKGROUP,
      catalog: !output.database || String(output.database).toLowerCase() === 'awsdatacatalog' ? DEFAULT_CATALOG : output.database,
      database: output.schema || DEFAULT_DATABASE,
      outputLocation: output.s3_staging_dir || '',
    };
    if (output.endpoint_url) result.endpoint = output.endpoint_url;
    if (output.aws_profile_name) {
      result.authType = 'profile';
      result.profile = output.aws_profile_name;
    } else if (output.aws_access_key_id) {
      result.authType = 'keys';
      if (!isTemplated(output.aws_access_key_id)) result.username = output.aws_access_key_id;
    } else {
      result.authType = 'environment';
    }
    return result;
  },
};

// ------------------------------------------------------------- Rosetta

// The Athena JDBC driver, version 3 (com.amazon.athena.jdbc.AthenaDriver).
// With access keys, User and Password are its aliases for AccessKeyId and
// SecretAccessKey (Studio writes them to main.conf as `${db-user-<name>}`
// and `${db-password-<name>}`).
const rosettaSupport = {
  toJdbcUrl: (conn) => {
    const parts = [
      `Region=${regionOf(conn)}`,
      `WorkGroup=${workgroupOf(conn)}`,
      `Catalog=${catalogOf(conn)}`,
      `Database=${databaseOf(conn)}`,
    ];
    if (outputOf(conn)) parts.push(`OutputLocation=${outputOf(conn)}`);
    if (authOf(conn) === 'profile') parts.push('CredentialsProvider=ProfileCredentials', `ProfileName=${trimmed(conn.profile) || 'default'}`);
    if (authOf(conn) === 'environment') parts.push('CredentialsProvider=DefaultChain');
    if (trimmed(conn.endpoint)) parts.push(`EndpointOverride=${trimmed(conn.endpoint)}`);
    return `jdbc:athena://${parts.join(';')}`;
  },
};

// ---------------------------------------------------------- credentials

// A very small reader for ~/.aws/credentials and ~/.aws/config: static keys
// only (no SSO, no assumed roles).
const readIni = (file) => {
  let text = '';
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch {
    return {};
  }
  const sections = {};
  let current = null;
  text.split(/\r?\n/).forEach((line) => {
    const stripped = line.replace(/[#;].*$/, '').trim();
    if (!stripped) return;
    const header = /^\[(.+)\]$/.exec(stripped);
    if (header) {
      current = header[1].trim().replace(/^profile\s+/, '');
      sections[current] = sections[current] || {};
      return;
    }
    const pair = /^([^=]+)=(.*)$/.exec(stripped);
    if (pair && current) sections[current][pair[1].trim().toLowerCase()] = pair[2].trim();
  });
  return sections;
};

let homeDir = () => os.homedir();

const credentialsOf = (conn) => {
  const kind = authOf(conn);
  if (kind === 'keys') {
    return { accessKeyId: trimmed(conn.username), secretAccessKey: String(conn.password || ''), sessionToken: '' };
  }
  if (kind === 'environment') {
    const env = process.env;
    if (env.AWS_ACCESS_KEY_ID && env.AWS_SECRET_ACCESS_KEY) {
      return { accessKeyId: env.AWS_ACCESS_KEY_ID, secretAccessKey: env.AWS_SECRET_ACCESS_KEY, sessionToken: env.AWS_SESSION_TOKEN || '' };
    }
    throw new Error('AWS_ACCESS_KEY_ID and AWS_SECRET_ACCESS_KEY are not set in the environment Studio started in');
  }
  const name = trimmed(conn.profile) || process.env.AWS_PROFILE || 'default';
  const dir = path.join(homeDir(), '.aws');
  const profile = { ...(readIni(path.join(dir, 'config'))[name] || {}), ...(readIni(path.join(dir, 'credentials'))[name] || {}) };
  if (!profile.aws_access_key_id || !profile.aws_secret_access_key) {
    throw new Error(`The AWS profile "${name}" has no access keys in ~/.aws/credentials (SSO and role profiles are not supported yet)`);
  }
  return {
    accessKeyId: profile.aws_access_key_id,
    secretAccessKey: profile.aws_secret_access_key,
    sessionToken: profile.aws_session_token || '',
  };
};

// ------------------------------------------------------ Signature V4

const sha256 = (data) => crypto.createHash('sha256').update(data).digest('hex');
const hmac = (key, data) => crypto.createHmac('sha256', key).update(data).digest();

// Signs one request: gives the headers to send. `now` is a Date.
const sign = ({ method, url, headers, body, credentials, region, service, now }) => {
  const target = new URL(url);
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
  const day = amzDate.slice(0, 8);
  const all = { ...headers, host: target.host, 'x-amz-date': amzDate };
  if (credentials.sessionToken) all['x-amz-security-token'] = credentials.sessionToken;
  const names = Object.keys(all)
    .map((name) => name.toLowerCase())
    .sort();
  const lower = Object.fromEntries(Object.entries(all).map(([key, value]) => [key.toLowerCase(), String(value).trim().replace(/\s+/g, ' ')]));
  const canonicalHeaders = names.map((name) => `${name}:${lower[name]}\n`).join('');
  const signedHeaders = names.join(';');
  const query = [...target.searchParams.entries()]
    .map(([key, value]) => [encodeURIComponent(key), encodeURIComponent(value)])
    .sort((a, b) => (a[0] === b[0] ? (a[1] < b[1] ? -1 : 1) : a[0] < b[0] ? -1 : 1))
    .map(([key, value]) => `${key}=${value}`)
    .join('&');
  const canonicalRequest = [method, target.pathname || '/', query, canonicalHeaders, signedHeaders, sha256(body || '')].join('\n');
  const scope = `${day}/${region}/${service}/aws4_request`;
  const stringToSign = ['AWS4-HMAC-SHA256', amzDate, scope, sha256(canonicalRequest)].join('\n');
  const key = hmac(hmac(hmac(hmac(`AWS4${credentials.secretAccessKey}`, day), region), service), 'aws4_request');
  const signature = crypto.createHmac('sha256', key).update(stringToSign).digest('hex');
  const signed = { ...headers, 'X-Amz-Date': amzDate };
  if (credentials.sessionToken) signed['X-Amz-Security-Token'] = credentials.sessionToken;
  signed.Authorization = `AWS4-HMAC-SHA256 Credential=${credentials.accessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;
  return signed;
};

// ------------------------------------------------------------ the API

// Set by the tests: what sends one HTTP request. (options, body, signal)
// gives { status, headers, body }.
let transport = null;
let clock = () => new Date();
let sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const realTransport = (options, body, signal) =>
  new Promise((resolve, reject) => {
    const client = options.protocol === 'https:' ? https : http;
    let connected = false;
    const request = client.request(options, (response) => {
      const chunks = [];
      response.on('data', (chunk) => chunks.push(chunk));
      response.on('end', () =>
        resolve({ status: response.statusCode, headers: response.headers, body: Buffer.concat(chunks).toString('utf8') }),
      );
      response.on('error', reject);
    });
    // Only reaching the server has a time limit; a long query may run as
    // long as it needs (Stop ends it).
    const timer = setTimeout(() => {
      if (!connected) request.destroy(new Error(`Could not reach ${options.hostname}:${options.port} within 30 seconds`));
    }, CONNECT_TIMEOUT_MS);
    request.on('socket', (socket) => {
      const ready = () => {
        connected = true;
      };
      if (socket.connecting) socket.once(options.protocol === 'https:' ? 'secureConnect' : 'connect', ready);
      else ready();
    });
    const onAbort = () => request.destroy(Object.assign(new Error('Query cancelled'), { cancelled: true }));
    if (signal) {
      if (signal.aborted) onAbort();
      else signal.addEventListener('abort', onAbort, { once: true });
    }
    request.on('error', reject);
    request.on('close', () => {
      clearTimeout(timer);
      if (signal) signal.removeEventListener('abort', onAbort);
    });
    request.end(body);
  });

const send = (options, body, signal) => (transport || realTransport)(options, body, signal);

// One Athena API call (AmazonAthena.<action>) with a JSON payload.
const call = async (conn, action, payload, signal) => {
  const url = endpointOf(conn);
  const body = JSON.stringify(payload || {});
  const headers = sign({
    method: 'POST',
    url,
    headers: { 'Content-Type': 'application/x-amz-json-1.1', 'X-Amz-Target': `AmazonAthena.${action}` },
    body,
    credentials: credentialsOf(conn),
    region: regionOf(conn),
    service: 'athena',
    now: clock(),
  });
  const target = new URL(url);
  const options = {
    protocol: target.protocol,
    hostname: target.hostname,
    port: Number(target.port) || (target.protocol === 'https:' ? 443 : 80),
    path: target.pathname || '/',
    method: 'POST',
    headers: { ...headers, 'User-Agent': USER_AGENT },
  };
  const answer = await send(options, Buffer.from(body, 'utf8'), signal);
  let parsed = {};
  try {
    parsed = answer.body ? JSON.parse(answer.body) : {};
  } catch {
    parsed = { message: answer.body };
  }
  if (answer.status < 200 || answer.status >= 300) {
    const type = String(parsed.__type || '').split('#').pop();
    const message = parsed.message || parsed.Message || `Athena answered HTTP ${answer.status}`;
    throw Object.assign(new Error(type && !/Exception$/.test(message) ? `${message} (${type})` : message), { awsType: type, status: answer.status });
  }
  return parsed;
};

// ------------------------------------------------------------- values

const INTEGER_TYPES = ['tinyint', 'smallint', 'integer', 'int'];
const FLOAT_TYPES = ['float', 'double', 'real'];

// Athena gives every value as text; numbers that fit are made numbers.
const toCell = (text, type) => {
  if (text === undefined || text === null) return null;
  const kind = String(type || '').toLowerCase();
  if (INTEGER_TYPES.includes(kind)) return Number(text);
  if (kind === 'bigint') {
    const number = Number(text);
    return Number.isSafeInteger(number) ? number : text;
  }
  if (FLOAT_TYPES.includes(kind)) {
    const number = Number(text);
    return Number.isNaN(number) && text !== 'NaN' ? text : number;
  }
  if (kind === 'boolean') return text === 'true';
  return text;
};

const uniqueNames = (columns) => {
  const seen = new Map();
  return columns.map((column, index) => {
    const base = column && column.Name ? column.Name : `column${index + 1}`;
    const count = seen.get(base) || 0;
    seen.set(base, count + 1);
    return count === 0 ? base : `${base}_${count + 1}`;
  });
};

// ---------------------------------------------------------- queries

// Starts one statement, waits for it, and reads every page of its result.
// Gives { columns, rows, statementType }.
const runStatement = async (conn, sql, { signal, onStarted, maxRows } = {}) => {
  const request = {
    QueryString: sql,
    ClientRequestToken: crypto.randomUUID(),
    QueryExecutionContext: { Catalog: catalogOf(conn), Database: databaseOf(conn) },
    WorkGroup: workgroupOf(conn),
  };
  if (outputOf(conn)) request.ResultConfiguration = { OutputLocation: outputOf(conn) };
  const { QueryExecutionId: id } = await call(conn, 'StartQueryExecution', request, signal);
  if (onStarted) onStarted(id);
  let wait = 100;
  let execution = null;
  for (;;) {
    if (signal && signal.aborted) throw Object.assign(new Error('Query cancelled'), { cancelled: true });
    // eslint-disable-next-line no-await-in-loop
    ({ QueryExecution: execution } = await call(conn, 'GetQueryExecution', { QueryExecutionId: id }, signal));
    const state = execution && execution.Status && execution.Status.State;
    if (state === 'SUCCEEDED') break;
    if (state === 'CANCELLED') throw Object.assign(new Error('Query cancelled'), { cancelled: true });
    if (state === 'FAILED') {
      const reason = (execution.Status.StateChangeReason || 'The query failed').trim();
      throw new Error(reason);
    }
    // eslint-disable-next-line no-await-in-loop
    await sleep(wait);
    wait = Math.min(wait * 2, 1000);
  }
  const statementType = execution.StatementType || '';
  let columns = null;
  const rows = [];
  let token;
  let first = true;
  do {
    const page = { QueryExecutionId: id, MaxResults: PAGE_SIZE };
    if (token) page.NextToken = token;
    // eslint-disable-next-line no-await-in-loop
    const answer = await call(conn, 'GetQueryResults', page, signal);
    const set = answer.ResultSet || {};
    if (!columns) columns = ((set.ResultSetMetadata || {}).ColumnInfo || []).map((info) => ({ Name: info.Label || info.Name, Type: info.Type }));
    let data = (set.Rows || []).map((row) => (row.Data || []).map((cell) => (cell && 'VarCharValue' in cell ? cell.VarCharValue : null)));
    // A SELECT's first row repeats the column names.
    if (first && statementType === 'DML' && data.length && data[0].every((value, index) => columns[index] && value === columns[index].Name)) {
      data = data.slice(1);
    }
    first = false;
    rows.push(...data.map((row) => row.map((value, index) => toCell(value, columns[index] && columns[index].Type))));
    token = answer.NextToken;
  } while (token && (!maxRows || rows.length < maxRows));
  return { id, columns: columns || [], rows, statementType };
};

// Splits a run into statements at the semicolons outside strings, quoted
// names and comments. An empty piece (a trailing semicolon) is dropped.
function splitStatements(sql) {
  const statements = [];
  let start = 0;
  let i = 0;
  while (i < sql.length) {
    const c = sql[i];
    if (c === '-' && sql[i + 1] === '-') {
      const end = sql.indexOf('\n', i);
      i = end < 0 ? sql.length : end;
    } else if (c === '#' && (sql[i + 1] === ' ' || sql[i + 1] === '!')) {
      const end = sql.indexOf('\n', i);
      i = end < 0 ? sql.length : end;
    } else if (c === '/' && sql[i + 1] === '*') {
      const end = sql.indexOf('*/', i + 2);
      i = end < 0 ? sql.length : end + 2;
    } else if (c === "'" || c === '"' || c === '`') {
      let j = i + 1;
      while (j < sql.length) {
        if (sql[j] === '\\') {
          j += 2;
          continue;
        }
        if (sql[j] === c) {
          if (sql[j + 1] === c) {
            j += 2;
            continue;
          }
          break;
        }
        j += 1;
      }
      i = j + 1;
    } else if (c === ';') {
      statements.push(sql.slice(start, i));
      start = i + 1;
      i += 1;
    } else {
      i += 1;
    }
  }
  statements.push(sql.slice(start));
  return statements.map((s) => s.trim()).filter((s) => s && !/^(--[^\n]*\n?|\/\*[\s\S]*?\*\/|\s)*$/.test(s));
}

// ----------------------------------------------------- what Studio calls

const REGION = /^[a-z]{2}(-[a-z]+)+-\d+$/;

const validate = async (conn) => {
  if (!trimmed(conn.region)) throw new Error('Region is required');
  if (!REGION.test(trimmed(conn.region))) throw new Error('The region is a code such as us-east-1 or eu-central-1');
  if (outputOf(conn) && !/^s3:\/\/[^/]+/.test(outputOf(conn))) {
    throw new Error('The query result location is an S3 path such as s3://my-bucket/athena-results/');
  }
  if (authOf(conn) === 'keys' && !trimmed(conn.username)) throw new Error('Access key ID is required');
  if (trimmed(conn.endpoint) && !/^https?:\/\/[^/]+/.test(trimmed(conn.endpoint))) {
    throw new Error('The endpoint is a URL such as https://athena.us-east-1.amazonaws.com');
  }
};

// AWS's error names in words a user can act on.
const friendly = (error, conn) => {
  const code = error && error.code;
  const type = error && error.awsType;
  if (code === 'ECONNREFUSED' || code === 'ENOTFOUND') return `Athena could not be reached at ${endpointOf(conn)} (${code})`;
  if (type === 'UnrecognizedClientException' || type === 'InvalidSignatureException') {
    return `AWS did not accept the access key: ${error.message}`;
  }
  if (type === 'AccessDeniedException') return `AWS refused: ${error.message}`;
  if (/output location/i.test((error && error.message) || '')) {
    return `${error.message}. Set the query result location (an S3 path), or use a workgroup that has one.`;
  }
  return (error && error.message) || String(error);
};

const test = async (conn) => {
  await validate(conn);
  try {
    const answer = await runStatement(conn, 'SELECT 1 AS ok');
    return answer.rows.length === 1 && Number(answer.rows[0][0]) === 1;
  } catch (error) {
    throw new Error(friendly(error, conn));
  }
};

const query = async (conn, studioSql, ctx) => {
  const statements = splitStatements(studioPaging(String(studioSql || '')));
  if (!statements.length) return { success: true, data: [], fields: [], rowCount: 0 };
  const controller = new AbortController();
  let running = null;
  let cancelled = false;
  if (ctx && ctx.onCancelable) {
    // Stop asks Athena to stop the running query, then stops waiting.
    ctx.onCancelable(async () => {
      cancelled = true;
      if (running) {
        try {
          await call(conn, 'StopQueryExecution', { QueryExecutionId: running });
        } catch {
          // It may have finished already.
        }
      }
      controller.abort();
    });
  }
  try {
    let answer = null;
    for (const statement of statements) {
      if (cancelled) throw Object.assign(new Error('Query cancelled'), { cancelled: true });
      // eslint-disable-next-line no-await-in-loop
      answer = await runStatement(conn, statement, {
        signal: controller.signal,
        onStarted: (id) => {
          running = id;
        },
      });
    }
    running = null;
    const names = uniqueNames(answer.columns);
    if (!names.length) return { success: true, data: [], fields: [], rowCount: 0 };
    const data = answer.rows.map((row) => Object.fromEntries(names.map((name, index) => [name, row[index] === undefined ? null : row[index]])));
    return {
      success: true,
      data,
      fields: names.map((name, index) => ({ name, type: -1, dataTypeName: answer.columns[index].Type })),
      rowCount: data.length,
    };
  } catch (error) {
    if (cancelled || (error && error.cancelled)) return { success: false, error: 'Query cancelled' };
    return { success: false, error: friendly(error, conn) };
  }
};

const sqlString = (value) => `'${String(value).replace(/'/g, "''")}'`;

// The tables and views of the connection's database (a Glue database),
// from information_schema. Athena has no primary or foreign keys.
const extractSchema = async (conn) => {
  try {
    const answer = await runStatement(
      conn,
      `SELECT c.table_schema, c.table_name, t.table_type, c.column_name, c.ordinal_position, c.data_type, c.is_nullable
         FROM information_schema.columns AS c
         JOIN information_schema.tables AS t
           ON t.table_schema = c.table_schema AND t.table_name = c.table_name
        WHERE c.table_schema = ${sqlString(databaseOf(conn))}
        ORDER BY c.table_name, c.ordinal_position`,
    );
    const tables = new Map();
    answer.rows.forEach(([schema, table, kind, name, position, type, nullable]) => {
      const key = `${schema}.${table}`;
      if (!tables.has(key)) tables.set(key, { name: table, type: /VIEW/i.test(kind || '') ? 'VIEW' : 'TABLE', schema, columns: [] });
      const typeText = String(type || '');
      const decimal = /^decimal\((\d+),\s*(\d+)\)/i.exec(typeText);
      tables.get(key).columns.push({
        name,
        typeName: typeText,
        ordinalPosition: Number(position),
        primaryKeySequenceId: 0,
        columnDisplaySize: 0,
        scale: decimal ? Number(decimal[2]) : 0,
        precision: decimal ? Number(decimal[1]) : 0,
        columnProperties: [],
        autoincrement: false,
        primaryKey: false,
        nullable: nullable !== 'NO',
        foreignKeys: [],
      });
    });
    return { tables: Array.from(tables.values()) };
  } catch (error) {
    throw new Error(friendly(error, conn));
  }
};

// Pages through a List* call.
const listAll = async (conn, action, payload, key, pick) => {
  const items = [];
  let token;
  do {
    // eslint-disable-next-line no-await-in-loop
    const answer = await call(conn, action, token ? { ...payload, NextToken: token } : payload);
    (answer[key] || []).forEach((item) => items.push(pick(item)));
    token = answer.NextToken;
  } while (token);
  return items;
};

// The data catalogs and the databases of the connection's catalog, for the
// form's pickers.
const listCatalogs = async (conn) => {
  await validate(conn);
  try {
    return await listAll(conn, 'ListDataCatalogs', {}, 'DataCatalogsSummary', (item) => item.CatalogName);
  } catch (error) {
    throw new Error(friendly(error, conn));
  }
};

const listDatabases = async (conn) => {
  await validate(conn);
  try {
    const names = await listAll(conn, 'ListDatabases', { CatalogName: catalogOf(conn) }, 'DatabaseList', (item) => item.Name);
    return names.filter((name) => !SYSTEM_SCHEMAS.includes(name));
  } catch (error) {
    throw new Error(friendly(error, conn));
  }
};

const sameTarget = (a, b) =>
  regionOf(a) === regionOf(b) &&
  trimmed(a.endpoint) === trimmed(b.endpoint) &&
  catalogOf(a) === catalogOf(b) &&
  databaseOf(a) === databaseOf(b) &&
  workgroupOf(a) === workgroupOf(b);

const nameHint = (conn) => (conn.database && conn.database !== DEFAULT_DATABASE ? conn.database : `athena-${regionOf(conn)}`) || conn.name;

const agentHint = () =>
  '\n\n## Dialect Specifics\nYou are connected to Amazon Athena (Trino-based SQL engine, version 3) over data in S3 described by the AWS Glue Data Catalog. ' +
  'Write Trino SQL: double-quoted identifiers, lower-case names, LIMIT n (OFFSET m before LIMIT). ' +
  'Athena bills by data scanned: select only the columns you need and filter on partition columns. ' +
  'There are no primary or foreign keys, no UPDATE/DELETE except on Iceberg tables, and one statement runs at a time. ' +
  'Tables are created with CREATE TABLE AS (CTAS, WITH (format = \'PARQUET\', external_location = ...)) or as external tables (Hive DDL). ' +
  'Useful functions: date_trunc, date_add, from_iso8601_timestamp, json_extract_scalar, UNNEST, approx_distinct, regexp_extract.';

exports.activate = (api) => {
  // From here on Studio can save, test and query Athena connections, show
  // their tables, write dbt profiles and give the Rosetta CLI a JDBC URL.
  // Removed again when the extension is disabled.
  api.connections.register({
    descriptor,
    validate,
    test,
    query,
    extractSchema,
    sameTarget,
    nameHint,
    agentHint,
    dispose: () => {},
    integrations: {
      'rosetta.dbt': dbtSupport,
      'rosetta.rosetta-cli': rosettaSupport,
    },
  });
  // The form's pickers. They answer { ok: true, items } or { ok: false, error }.
  const picker = (fn) => async (_event, conn) => {
    try {
      return { ok: true, items: await fn(conn || {}) };
    } catch (error) {
      return { ok: false, error: (error && error.message) || String(error) };
    }
  };
  api.ipc.handle('athena:list-catalogs', picker(listCatalogs));
  api.ipc.handle('athena:list-databases', picker(listDatabases));
  api.log.info('Amazon Athena connections are available');
};

exports.deactivate = () => {};

// ------------------------------------------------- Studio's notebook row cap
// Studio's notebooks cap a SELECT with a wrapper:
//   SELECT * FROM (\n<query>\n) AS rs_result LIMIT <n>
// A derived table does not promise the order of an ORDER BY inside it, so
// the cap is put on the query itself instead. A query that already limits
// its rows is left wrapped.

// The words of `sql` outside parentheses, strings and comments, upper case.
function topLevelWords(sql) {
  const words = [];
  let depth = 0;
  let i = 0;
  while (i < sql.length) {
    const c = sql[i];
    if (c === '-' && sql[i + 1] === '-') {
      const end = sql.indexOf('\n', i);
      i = end < 0 ? sql.length : end;
    } else if (c === '/' && sql[i + 1] === '*') {
      const end = sql.indexOf('*/', i + 2);
      i = end < 0 ? sql.length : end + 2;
    } else if (c === "'" || c === '"' || c === '`') {
      let j = i + 1;
      while (j < sql.length) {
        if (sql[j] === '\\') {
          j += 2;
          continue;
        }
        if (sql[j] === c) {
          if (sql[j + 1] === c) {
            j += 2;
            continue;
          }
          break;
        }
        j += 1;
      }
      i = j + 1;
    } else if (c === '(') {
      depth += 1;
      i += 1;
    } else if (c === ')') {
      depth -= 1;
      i += 1;
    } else if (/[A-Za-z_]/.test(c)) {
      let j = i;
      while (j < sql.length && /[A-Za-z0-9_$]/.test(sql[j])) j += 1;
      if (depth === 0) words.push(sql.slice(i, j).toUpperCase());
      i = j;
    } else {
      i += 1;
    }
  }
  return words;
}

const ROW_CAP_WRAPPER = /^SELECT \* FROM \(\n([\s\S]*)\n\) AS rs_result LIMIT (\d+)$/;

function studioPaging(sql) {
  if (typeof sql !== 'string') return sql;
  const cap = ROW_CAP_WRAPPER.exec(sql);
  if (!cap) return sql;
  const body = cap[1].replace(/[\s;]+$/, '');
  const n = cap[2];
  const words = topLevelWords(body);
  if (['LIMIT', 'OFFSET', 'FETCH'].some((word) => words.includes(word))) return sql;
  // A trailing line comment would swallow the LIMIT, hence the new line.
  return `${body}\nLIMIT ${n}`;
}

// For the extension's own tests.
exports.internals = {
  descriptor,
  dbtSupport,
  rosettaSupport,
  validate,
  test,
  query,
  extractSchema,
  listCatalogs,
  listDatabases,
  sameTarget,
  nameHint,
  agentHint,
  runStatement,
  credentialsOf,
  readIni,
  sign,
  toCell,
  uniqueNames,
  splitStatements,
  studioPaging,
  setTransport: (fake) => {
    transport = fake;
  },
  setClock: (fake) => {
    clock = fake || (() => new Date());
  },
  setSleep: (fake) => {
    sleep = fake || ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  },
  setHome: (fake) => {
    homeDir = fake || (() => os.homedir());
  },
};
