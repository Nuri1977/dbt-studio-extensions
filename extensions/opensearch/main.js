// Main-process half of the OpenSearch extension: how Studio reaches an
// OpenSearch cluster (self-managed, the Docker image, or a managed service
// that signs in with a user name and password).
//
// Everything goes over OpenSearch's REST API with Node's own http and https
// modules, so the extension has no driver to bundle and installs as it is.
// A statement in the SQL Editor is one of
//   - OpenSearch SQL: POST /_plugins/_sql?format=jdbc (the SQL plugin),
//   - PPL, the Piped Processing Language: POST /_plugins/_ppl, for a
//     statement that starts with `source=` (or `search source=`),
//   - EXPLAIN before either: the plugin's _explain answer as one row,
//   - a request in the form of the Dev Tools console of OpenSearch
//     Dashboards: a method line such as `GET /orders/_search`, then an
//     optional JSON body. Reads run anywhere; only the common index and
//     document writes run (see checkRequest), never a DELETE on a wildcard,
//     a list or _all.
//
// A saved connection looks like:
//   { type: 'opensearch', name, host, port, ssl, trustServerCertificate,
//     authType, username, password }
//
// authType is one of:
//   none     no sign-in (a node with the security plugin switched off)
//   basic    user name and password (Authorization: Basic), as the
//            security plugin's internal users and fine-grained access
//            control take it
//
// There is no maintained dbt adapter for OpenSearch, so the extension
// offers no dbt profile.

const http = require('node:http');
const https = require('node:https');
const net = require('node:net');
const { randomUUID } = require('node:crypto');

const DEFAULT_PORT = 9200;
const CONNECT_TIMEOUT_MS = 30000;
// The most rows a result shows. The SQL and PPL plugins answer at most
// plugins.query.size_limit rows (10,000 by default) to a query anyway.
const MAX_ROWS = 10000;
const USER_AGENT = 'rosetta-dbt-studio-opensearch/0.1.0';
const AUTH_TYPES = ['none', 'basic'];
const OPAQUE_HEADER = 'X-Opaque-Id';
const SQL_PATH = '/_plugins/_sql';
const PPL_PATH = '/_plugins/_ppl';

// The same facts are given to `api.connections.register` in renderer.js.
const descriptor = {
  type: 'opensearch',
  displayName: 'OpenSearch',
  aliases: ['opensearch-service', 'amazon-opensearch', 'aos'],
  // No maintained dbt adapter exists for OpenSearch.
  capabilities: { dbt: false },
  // OpenSearch SQL: `backtick` or "double" quoted names (backticks are what
  // the plugin documents), names keep their case.
  sql: { rules: { quote: 'backtick', folding: 'none', limit: 'limit' } },
  lineageDialect: 'generic',
};

const trimmed = (value) => (value == null ? '' : String(value).trim());
const isSecure = (conn) => conn.ssl === true;
const hostOf = (conn) => trimmed(conn.host).replace(/^https?:\/\//i, '').replace(/\/+$/, '');
const portOf = (conn) => Number(conn.port) || DEFAULT_PORT;
const authOf = (conn) => (AUTH_TYPES.includes(conn.authType) ? conn.authType : 'none');

// ------------------------------------------------------------- Rosetta

// The OpenSearch JDBC driver (org.opensearch.jdbc.Driver, Maven
// org.opensearch.driver:opensearch-sql-jdbc). Its URL is
// jdbc:opensearch://[https://]host:port. The user name and password are not
// in the URL: Studio writes them to main.conf as `${db-user-<name>}` and
// `${db-password-<name>}`. The driver goes through the same SQL plugin.
const rosettaSupport = {
  toJdbcUrl: (conn) => `jdbc:opensearch://${isSecure(conn) ? 'https://' : ''}${hostOf(conn)}:${portOf(conn)}`,
};

// --------------------------------------------------------- the transport

// One HTTP request. Replaced in the tests.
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
    // Only reaching the server has a time limit; a query may run as long as
    // it needs (Stop ends it).
    const timer = setTimeout(() => {
      if (!connected) request.destroy(Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' }));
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
    request.on('error', (error) => {
      if (!error.address) Object.assign(error, { address: options.hostname, port: options.port });
      reject(error);
    });
    request.on('close', () => {
      clearTimeout(timer);
      if (signal) signal.removeEventListener('abort', onAbort);
    });
    request.end(body);
  });

let transport = null;
const send = (options, body, signal) => (transport || realTransport)(options, body, signal);

// Kept by the tests to stand in for request ids.
const hooks = { newId: () => `rosetta-studio-${randomUUID()}` };

const authHeader = (conn) => {
  if (authOf(conn) === 'basic') return `Basic ${Buffer.from(`${conn.username || ''}:${conn.password || ''}`).toString('base64')}`;
  return null;
};

const requestOptions = (conn, method, path, extraHeaders = {}) => {
  const secure = isSecure(conn);
  const headers = { 'User-Agent': USER_AGENT, Accept: 'application/json', ...extraHeaders };
  const auth = authHeader(conn);
  if (auth) headers.Authorization = auth;
  const options = {
    protocol: secure ? 'https:' : 'http:',
    hostname: hostOf(conn),
    port: portOf(conn),
    path,
    method,
    headers,
  };
  if (secure) {
    options.rejectUnauthorized = conn.trustServerCertificate !== true;
    // SNI takes a host name, never an IP address.
    if (!net.isIP(options.hostname)) options.servername = options.hostname;
  }
  return options;
};

// JSON.parse, except that whole numbers too big for a JavaScript number
// (OpenSearch longs past 2^53, unsigned_long) come back as their text,
// so no digit is lost.
const parseJson = (text) => {
  let out = '';
  let i = 0;
  let last = 0;
  while (i < text.length) {
    const c = text[i];
    if (c === '"') {
      i += 1;
      while (i < text.length && text[i] !== '"') i += text[i] === '\\' ? 2 : 1;
      i += 1;
    } else if (c === '-' || (c >= '0' && c <= '9')) {
      let j = i + 1;
      while (j < text.length && /[0-9.eE+-]/.test(text[j])) j += 1;
      const token = text.slice(i, j);
      if (/^-?\d{16,}$/.test(token) && !Number.isSafeInteger(Number(token))) {
        out += `${text.slice(last, i)}"${token}"`;
        last = j;
      }
      i = j;
    } else {
      i += 1;
    }
  }
  return JSON.parse(out + text.slice(last));
};

const parseBody = (response) => {
  const text = String(response.body || '').trim();
  if (!text) return {};
  try {
    return parseJson(text);
  } catch {
    return { raw: text };
  }
};


// The words OpenSearch gave for an error. The REST API answers
// { error: { type, reason, root_cause, failed_shards } }: the shard's reason
// when every shard failed, else the root cause or the error itself. The SQL
// and PPL plugins answer { error: { type, reason, details } }, where the
// reason is often general ("Invalid SQL query") and the details say what is
// wrong.
const PLUGIN_TAIL = /\s*For more details, please send request for Json format[\s\S]*$/;
const ENGINE_PREFIX = /^Error occurred in OpenSearch engine:\s*/i;
const reasonOf = (error) => {
  if (!error || typeof error !== 'object') return String(error || '');
  if (typeof error.details === 'string' && error.details.trim()) {
    const details = error.details.replace(PLUGIN_TAIL, '').trim();
    const reason = String(error.reason || '').replace(ENGINE_PREFIX, '').trim();
    // A specific reason (no such index [x]) says it best; a general one
    // (Invalid SQL query, all shards failed) needs the details.
    if (reason && !/^(invalid (sql )?query|all shards failed|there was internal problem at backend)$/i.test(reason)) return reason;
    return reason && !/^all shards failed|^there was internal/i.test(reason) ? `${reason}: ${details}` : details;
  }
  const shard = Array.isArray(error.failed_shards) && error.failed_shards[0] && error.failed_shards[0].reason;
  if (error.type === 'search_phase_execution_exception' && shard) return reasonOf(shard);
  if (error.caused_by && /all shards failed|^$/i.test(error.reason || '')) return reasonOf(error.caused_by);
  const root = Array.isArray(error.root_cause) && error.root_cause[0];
  return String(error.reason || (root && root.reason) || error.type || 'OpenSearch error');
};

// Is a cancelled task anywhere in this error? The REST API says
// task_cancelled_exception; the SQL and PPL plugins pass on the Java name.
const isCancelled = (error) => /task_cancelled_exception|TaskCancelledException/.test(JSON.stringify(error || {}));

const checkStatus = (response, json) => {
  if (response.status === 401) {
    throw Object.assign(new Error('The sign-in was not accepted (check the user and password)'), { auth: true });
  }
  if (response.status >= 400 || (json && json.error && typeof json.error === 'object')) {
    if (json && json.error) {
      if (isCancelled(json.error)) throw Object.assign(new Error('Query cancelled'), { cancelled: true });
      const text = typeof json.error === 'string' ? json.error : reasonOf(json.error);
      throw Object.assign(new Error(text), { osType: json.error.type, status: response.status });
    }
    const raw = json && json.raw ? `: ${json.raw.slice(0, 300)}` : '';
    throw Object.assign(new Error(`OpenSearch answered HTTP ${response.status}${raw}`), { status: response.status });
  }
};

// One request, answered as parsed JSON.
const call = async (conn, method, path, { body, contentType = 'application/json', signal, opaqueId } = {}) => {
  const headers = {};
  if (body !== undefined) {
    headers['Content-Type'] = contentType;
    // Node sends a GET or DELETE body without a length unless told it.
    headers['Content-Length'] = Buffer.byteLength(body);
  }
  if (opaqueId) headers[OPAQUE_HEADER] = opaqueId;
  const response = await send(requestOptions(conn, method, path, headers), body, signal);
  const json = parseBody(response);
  checkStatus(response, json);
  return json;
};

// ------------------------------------------------------------- results

// A value for the grid: whole numbers that fit stay numbers, bigger ones
// (sent as text by parseJson) stay text, dates stay the text OpenSearch
// sent, objects and arrays become JSON text.
const toCell = (value) => {
  if (value === null || value === undefined) return null;
  if (typeof value === 'object') return JSON.stringify(value);
  return value;
};

// A type label for a value of a Dev Tools answer.
const jsType = (value) => {
  if (value === null || value === undefined) return '';
  if (typeof value === 'number') return Number.isInteger(value) ? 'long' : 'double';
  if (typeof value === 'boolean') return 'boolean';
  if (typeof value === 'object') return 'object';
  return 'keyword';
};

// Column names for a row object: SQL allows repeated ones (SELECT 1, 1).
const uniqueNames = (columns) => {
  const seen = new Map();
  return columns.map((column, index) => {
    const base = column && column.name ? column.name : `column${index + 1}`;
    const count = seen.get(base) || 0;
    seen.set(base, count + 1);
    return count === 0 ? base : `${base}_${count + 1}`;
  });
};

// Rows given as arrays, with typed columns (SQL, PPL).
const columnarTable = (columns, rows) => {
  const names = uniqueNames(columns);
  return {
    fields: names.map((name, index) => ({ name, type: String(columns[index].type || '') })),
    data: rows.map((row) => Object.fromEntries(names.map((name, index) => [name, toCell(row[index])]))),
  };
};

// Rows given as objects: the columns are every key, in order of appearance.
const objectTable = (objects, leading = []) => {
  const names = [...leading];
  const types = new Map();
  objects.forEach((object) => {
    Object.entries(object).forEach(([key, value]) => {
      if (!names.includes(key)) names.push(key);
      if (!types.get(key) && value !== null && value !== undefined) types.set(key, jsType(value));
    });
  });
  return {
    fields: names.map((name) => ({ name, type: types.get(name) || '' })),
    data: objects.map((object) => Object.fromEntries(names.map((name) => [name, toCell(object[name])]))),
  };
};

const withType = (table, types) => ({
  ...table,
  fields: table.fields.map((field) => (types[field.name] ? { ...field, type: types[field.name] } : field)),
});

// Search hits: _id, _index and _score, then the top-level fields of
// _source (or of `fields`, when the search asked for those instead).
const hitsTable = (hits) =>
  withType(objectTable(
    hits.map((hit) => ({
      _id: hit._id,
      _index: hit._index,
      _score: hit._score === undefined ? null : hit._score,
      ...(hit._source && typeof hit._source === 'object' ? hit._source : hit.fields || {}),
    })),
    ['_id', '_index', '_score'],
  ), { _id: 'keyword', _index: 'keyword', _score: 'float' });

// A metric's value, as OpenSearch gives it.
const metricValue = (agg) => {
  if (!agg || typeof agg !== 'object') return agg;
  if ('value_as_string' in agg) return agg.value_as_string;
  if ('value' in agg) return agg.value;
  return agg;
};

// Aggregations: one bucket aggregation becomes a row per bucket (key,
// doc_count and the metrics under it); otherwise one row of every metric.
const aggregationsTable = (aggregations) => {
  const entries = Object.entries(aggregations);
  if (entries.length === 1 && entries[0][1] && entries[0][1].buckets) {
    const [name, agg] = entries[0];
    const buckets = Array.isArray(agg.buckets)
      ? agg.buckets
      : Object.entries(agg.buckets).map(([key, bucket]) => ({ key, ...bucket }));
    return objectTable(
      buckets.map((bucket) => {
        const row = { [name]: bucket.key_as_string !== undefined ? bucket.key_as_string : bucket.key, doc_count: bucket.doc_count };
        Object.entries(bucket).forEach(([key, value]) => {
          if (!['key', 'key_as_string', 'doc_count'].includes(key)) row[key] = metricValue(value);
        });
        return row;
      }),
    );
  }
  return objectTable([Object.fromEntries(entries.map(([name, agg]) => [name, metricValue(agg)]))]);
};

// Any answer of a Dev Tools request as a grid.
const answerTable = (json) => {
  if (Array.isArray(json)) {
    return objectTable(json.map((item) => (item && typeof item === 'object' && !Array.isArray(item) ? item : { value: item })));
  }
  if (json && Array.isArray(json.columns) && (Array.isArray(json.rows) || Array.isArray(json.values))) {
    return columnarTable(json.columns, json.rows || json.values);
  }
  if (json && json.hits && Array.isArray(json.hits.hits)) {
    if (!json.hits.hits.length && json.aggregations) return aggregationsTable(json.aggregations);
    return hitsTable(json.hits.hits);
  }
  if (json && json.response && json.response.hits && Array.isArray(json.response.hits.hits)) {
    // An async search.
    return answerTable(json.response);
  }
  if (json && json.raw !== undefined) return objectTable([{ response: json.raw }]);
  return objectTable([json || {}]);
};

// ----------------------------------------------------- the SQL statements

// The statements of a run: OpenSearch SQL and PPL take one per request.
// Strings, quoted names and comments are not split.
function splitStatements(sql) {
  const statements = [];
  let start = 0;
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
      while (j < sql.length && /[A-Za-z0-9_@]/.test(sql[j])) j += 1;
      if (depth === 0) words.push(sql.slice(i, j).toUpperCase());
      i = j;
    } else {
      i += 1;
    }
  }
  return words;
}

// ------------------------------- Dev Tools requests (OpenSearch Dashboards)

const METHOD_LINE = /^\s*(GET|POST|PUT|DELETE|HEAD)\s+(\S+)\s*$/i;
const COMMENT_LINE = /^\s*(#|\/\/)/;

// Is the text a request in the Dev Tools form (its first line that is not
// blank or a comment is a method and a path)?
function isDevToolsRequest(text) {
  const first = String(text || '')
    .split('\n')
    .find((line) => line.trim() && !COMMENT_LINE.test(line));
  return Boolean(first && METHOD_LINE.test(first));
}

const isNdjsonPath = (path) => /(^|\/)_(bulk|msearch)(\/|$|\?)/.test(path);

// The requests of a Dev Tools run, each { method, path, body, ndjson }. A
// body is JSON (or, for _bulk and _msearch, one JSON document a line).
function parseRequests(text) {
  const requests = [];
  let current = null;
  const finish = () => {
    if (!current) return;
    const lines = current.lines.filter((line) => !COMMENT_LINE.test(line));
    const raw = lines.join('\n').trim();
    let path = current.path.startsWith('/') ? current.path : `/${current.path}`;
    const request = { method: current.method, path, body: undefined, ndjson: isNdjsonPath(path) };
    if (raw) {
      if (request.ndjson) {
        const docs = raw.split('\n').filter((line) => line.trim());
        docs.forEach((line, index) => {
          try {
            JSON.parse(line);
          } catch (error) {
            throw new Error(`Line ${index + 1} of the ${current.method} ${current.path} body is not JSON: ${error.message}`);
          }
        });
        request.body = `${docs.map((line) => line.trim()).join('\n')}\n`;
      } else {
        try {
          JSON.parse(raw);
        } catch (error) {
          throw new Error(`The body of ${current.method} ${current.path} is not JSON: ${error.message}`);
        }
        // Sent as written, so big numbers keep their digits.
        request.body = raw;
      }
    }
    // The _cat APIs answer text unless asked for JSON.
    if (/^\/_cat(\/|$|\?)/.test(path) && !/[?&]format=/.test(path)) {
      path += path.includes('?') ? '&format=json' : '?format=json';
      request.path = path;
    }
    requests.push(request);
    current = null;
  };
  String(text || '')
    .split('\n')
    .forEach((line) => {
      const method = METHOD_LINE.exec(line);
      if (method) {
        finish();
        current = { method: method[1].toUpperCase(), path: method[2], lines: [] };
      } else if (current) {
        current.lines.push(line);
      } else if (line.trim() && !COMMENT_LINE.test(line)) {
        throw new Error('A Dev Tools request starts with a method line, such as GET /my-index/_search');
      }
    });
  finish();
  return requests;
}

// Endpoints a POST only reads from (searches, counts, SQL, analysis).
const READ_POSTS = new Set([
  '_search', '_msearch', '_count', '_sql', '_query', '_field_caps', '_validate', '_explain', '_mget',
  '_termvectors', '_mtermvectors', '_async_search', '_pit', '_analyze', '_eql', '_rank_eval',
  '_search_shards', '_terms_enum', '_knn_search', '_refresh', '_render',
]);

// OpenSearch plugin endpoints that only read: SQL and PPL (and their
// explain), and the async search plugin.
const READ_PLUGIN_POSTS = [
  /^_plugins\/_(sql|ppl)(\/_explain|\/close)?$/,
  /^_plugins\/_asynchronous_search$/,
];

const refusal = (method, path) =>
  new Error(
    `${method} ${path} is not run from Studio. It runs searches and other reads, and the common writes: ` +
      'create an index or add to its mapping, index, update and delete documents, _bulk, _update_by_query, ' +
      '_delete_by_query, aliases, and delete one index by its full name. Use Dev Tools in OpenSearch Dashboards, or curl, for the rest.',
  );

// Throws when a request is not one that Studio runs. Reads (GET, HEAD and
// the POSTs above) run anywhere. Writes run only on one named index: no
// wildcard, list, _all or dot (system or hidden) index.
function checkRequest(method, path) {
  const bare = path.split('?')[0].replace(/^\/+/, '').replace(/\/+$/, '');
  const segments = bare ? bare.split('/') : [];
  const target = segments[0] && !segments[0].startsWith('_') ? decodeURIComponent(segments[0]) : null;
  const rest = target === null ? segments : segments.slice(1);
  const endpoint = rest[0] || '';
  if (method === 'GET' || method === 'HEAD') return;
  if (method === 'POST' && READ_POSTS.has(endpoint)) return;
  if (method === 'POST' && target === null && READ_PLUGIN_POSTS.some((pattern) => pattern.test(bare))) return;
  if (method === 'DELETE' && (endpoint === '_pit' || endpoint === '_async_search') && target === null) return;

  const namedTarget = () => {
    if (target === null) return false;
    if (/[*?,]/.test(target) || target === '_all' || target.startsWith('.') || target.startsWith('-')) {
      throw new Error(
        `${method} ${path} changes data on "${target}": Studio runs writes only on one index named in full ` +
          '(no wildcard, list, _all or dot index).',
      );
    }
    return true;
  };
  const writes = {
    PUT: () =>
      (namedTarget() &&
        (rest.length === 0 ||
          (endpoint === '_mapping' && rest.length === 1) ||
          (endpoint === '_doc' && rest.length === 2) ||
          (endpoint === '_create' && rest.length === 2) ||
          (endpoint === '_alias' && rest.length === 2) ||
          (endpoint === '_bulk' && rest.length === 1))) ||
      (target === null && endpoint === '_bulk' && rest.length === 1),
    POST: () =>
      (target === null && ['_bulk', '_aliases'].includes(endpoint) && rest.length === 1) ||
      (namedTarget() &&
        ((endpoint === '_doc' && rest.length <= 2) ||
          (endpoint === '_create' && rest.length === 2) ||
          (endpoint === '_update' && rest.length === 2) ||
          (endpoint === '_mapping' && rest.length === 1) ||
          (['_bulk', '_update_by_query', '_delete_by_query'].includes(endpoint) && rest.length === 1))),
    DELETE: () => namedTarget() && (rest.length === 0 || (endpoint === '_doc' && rest.length === 2) || (endpoint === '_alias' && rest.length === 2)),
  };
  if (!(writes[method] && writes[method]())) throw refusal(method, path);
}


// ------------------------------------------------------ SQL, PPL, EXPLAIN

// The text without -- and /* */ comments outside strings and quoted names.
// PPL takes no comments, so they are taken out before a PPL statement is
// sent (and before its language is decided).
function stripComments(text) {
  let out = '';
  let i = 0;
  while (i < text.length) {
    const c = text[i];
    if (c === '-' && text[i + 1] === '-') {
      const end = text.indexOf('\n', i);
      i = end < 0 ? text.length : end;
    } else if (c === '/' && text[i + 1] === '*') {
      const end = text.indexOf('*/', i + 2);
      i = end < 0 ? text.length : end + 2;
      out += ' ';
    } else if (c === "'" || c === '"' || c === '`') {
      let j = i + 1;
      while (j < text.length) {
        if (text[j] === '\\') {
          j += 2;
          continue;
        }
        if (text[j] === c) {
          if (text[j + 1] === c) {
            j += 2;
            continue;
          }
          break;
        }
        j += 1;
      }
      out += text.slice(i, j + 1);
      i = j + 1;
    } else {
      out += c;
      i += 1;
    }
  }
  return out.trim();
}

// PPL starts with `source=` (or `search source=`); `describe <index>` and
// `show datasources` are PPL commands too. Everything else is SQL
// (DESCRIBE TABLES LIKE ... is SQL).
const PPL_START = /^(search\s+)?source\s*=|^describe\s+(?!tables\b)\S|^show\s+datasources\b/i;
const isPpl = (text) => PPL_START.test(stripComments(text));

// { language: 'sql' | 'ppl', explain, text }: how a statement is sent.
function classify(statement) {
  const bare = stripComments(statement);
  const explained = /^explain\s+([\s\S]+)$/i.exec(bare);
  const body = explained ? explained[1].trim() : bare;
  const language = PPL_START.test(body) ? 'ppl' : 'sql';
  return {
    language,
    explain: Boolean(explained),
    // SQL keeps its comments (the plugin takes them); PPL does not.
    text: language === 'ppl' || explained ? body : statement.trim(),
  };
}

// ------------------------------------------------- Studio's notebook row cap
// Studio's notebooks cap a cell with a wrapper:
//   SELECT * FROM (\n<query>\n) AS rs_result LIMIT <n>
// OpenSearch SQL takes such a subquery only for simple SELECTs, PPL not at
// all, and the wrapper means nothing to a Dev Tools request, so the cell is
// unwrapped: a SELECT without LIMIT gets `LIMIT n`, PPL gets `| head n`,
// and anything else is cut to n rows as it is read.

const ROW_CAP_WRAPPER = /^SELECT \* FROM \(\n([\s\S]*)\n\) AS rs_result LIMIT (\d+)$/;

// { sql, cap }: the statement to run, and the most rows to show.
function studioPaging(sql) {
  if (typeof sql !== 'string') return { sql, cap: null };
  const wrapped = ROW_CAP_WRAPPER.exec(sql);
  if (!wrapped) return { sql, cap: null };
  const body = wrapped[1].replace(/[\s;]+$/, '');
  const cap = Number(wrapped[2]);
  if (isDevToolsRequest(body)) return { sql: body, cap };
  const statement = classify(body);
  if (statement.explain) return { sql: body, cap };
  if (statement.language === 'ppl') {
    // describe and show datasources take no head.
    if (/^(search\s+)?source\s*=/i.test(statement.text)) return { sql: `${statement.text.replace(/[\s;]+$/, '')}\n| head ${cap}`, cap };
    return { sql: statement.text, cap };
  }
  const words = topLevelWords(body);
  if (words[0] === 'SELECT' && !words.includes('LIMIT')) {
    // A trailing line comment would swallow the LIMIT, hence the new line.
    return { sql: `${body}\nLIMIT ${cap}`, cap };
  }
  return { sql: body, cap };
}

// ---------------------------------------------------------- running them

// Cancels the running tasks that carry our X-Opaque-Id (GET /_tasks, then
// POST /_tasks/<id>/_cancel). The SQL and PPL plugins pass the header on to
// the searches they run, so this ends a SQL or PPL query too. Needs the
// cluster monitor and manage privileges; without them, the request is
// still dropped and the grid freed.
const cancelTasks = async (conn, opaqueId) => {
  try {
    const json = await call(conn, 'GET', '/_tasks?detailed=true&group_by=none');
    const tasks = (Array.isArray(json.tasks) ? json.tasks : []).filter(
      (task) => task.headers && task.headers[OPAQUE_HEADER] === opaqueId && !task.parent_task_id,
    );
    await Promise.all(
      tasks.map((task) =>
        call(conn, 'POST', `/_tasks/${encodeURIComponent(`${task.node}:${task.id}`)}/_cancel`).catch(() => {}),
      ),
    );
    return tasks.length;
  } catch {
    // The statement may already have finished, or the user may not see tasks.
    return 0;
  }
};

// The plugin's columns: a column given an alias (COUNT(*) AS n) shows the
// alias.
const pluginColumns = (schema) =>
  (Array.isArray(schema) ? schema : []).map((column) => ({ name: column.alias || column.name, type: column.type }));

// One SQL or PPL statement, answered as { columns, rows } (format=jdbc).
const runPlugin = async (conn, language, text, { signal, opaqueId } = {}) => {
  const json = await call(conn, 'POST', `${language === 'ppl' ? PPL_PATH : SQL_PATH}?format=jdbc`, {
    body: JSON.stringify({ query: text }),
    signal,
    opaqueId,
  });
  const rows = Array.isArray(json.datarows) ? json.datarows : [];
  return { columns: pluginColumns(json.schema), rows: rows.slice(0, MAX_ROWS), truncated: rows.length > MAX_ROWS };
};

// EXPLAIN <sql> or EXPLAIN source=...: the plugin's query plan as one row.
const runExplain = async (conn, language, text, { signal, opaqueId } = {}) => {
  const json = await call(conn, 'POST', `${language === 'ppl' ? PPL_PATH : SQL_PATH}/_explain`, {
    body: JSON.stringify({ query: text }),
    signal,
    opaqueId,
  });
  return {
    fields: [{ name: 'plan', type: 'json' }],
    data: [{ plan: JSON.stringify(json.raw !== undefined ? json.raw : json, null, 2) }],
  };
};

const runStatement = async (conn, statement, options) => {
  const { language, explain, text } = classify(statement);
  if (explain) return runExplain(conn, language, text, options);
  const { columns, rows } = await runPlugin(conn, language, text, options);
  return columnarTable(columns, rows);
};

const runRequest = async (conn, request, { signal, opaqueId }) => {
  checkRequest(request.method, request.path);
  const json = await call(conn, request.method, request.path, {
    body: request.body,
    contentType: request.ndjson ? 'application/x-ndjson' : 'application/json',
    signal,
    opaqueId,
  });
  // _bulk answers 200 with errors: true when some actions failed.
  if (json && json.errors === true && Array.isArray(json.items)) {
    const failed = json.items.map((item) => Object.values(item)[0]).find((item) => item && item.error);
    const count = json.items.filter((item) => Object.values(item)[0] && Object.values(item)[0].error).length;
    throw new Error(`${count} of ${json.items.length} bulk actions failed: ${failed ? reasonOf(failed.error) : 'see the response'}`);
  }
  return json;
};

// ----------------------------------------------------- what Studio calls

const validate = async (conn) => {
  if (!hostOf(conn)) throw new Error('Host is required');
  if (conn.port !== undefined && conn.port !== '' && conn.port !== null) {
    const port = Number(conn.port);
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      throw new Error('Port must be a number between 1 and 65535');
    }
  }
  if (authOf(conn) === 'basic' && !trimmed(conn.username)) throw new Error('User is required');
};

// Errors in words a user can act on.
const messageOf = (error) => {
  if (!error) return 'Unknown error';
  if (error.code === 'ECONNREFUSED') {
    return `Nothing answers at ${error.address || 'the host'}:${error.port || ''}. Is OpenSearch running on this port?`;
  }
  if (error.code === 'ENOTFOUND') return `The host ${error.hostname || error.address || ''} was not found`;
  if (error.code === 'ETIMEDOUT') return `Could not reach ${error.address || 'the host'}:${error.port || ''} within 30 seconds`;
  if (error.code === 'ECONNRESET' || error.code === 'EPROTO' || error.code === 'HPE_INVALID_CONSTANT') {
    return `${error.message}. Is "Use HTTPS" set to match the server? OpenSearch with the security plugin on (as it installs by default) uses HTTPS.`;
  }
  if (/self[- ]signed|unable to verify|certificate/i.test(error.message || '')) {
    return `${error.message}. For a server with its own certificate (such as the demo certificate of a default install), tick "Trust the server certificate".`;
  }
  if (/no handler found for uri \[\/_plugins\/_(sql|ppl)/i.test(error.message || '')) {
    return `${error.message}. This server has no SQL plugin (the opensearch-min distribution leaves it out); Dev Tools requests still work.`;
  }
  if (/no permissions for \[cluster:admin\/opensearch\/(ppl|sql)/i.test(error.message || '')) {
    return `${error.message}. The user needs the SQL and PPL permissions of the security plugin (for example the sql_full_access role).`;
  }
  return error.message || String(error);
};

// GET / names the distribution: an Elasticsearch server is told apart from
// OpenSearch here, as its SQL lives elsewhere.
const serverInfo = async (conn) => {
  const json = await call(conn, 'GET', '/');
  const version = (json && json.version) || {};
  if (version.distribution !== 'opensearch') {
    if (json && (json.tagline === 'You Know, for Search' || version.build_flavor)) {
      throw new Error(`This server is Elasticsearch${version.number ? ` ${version.number}` : ''}, not OpenSearch. Use the Elasticsearch connection for it.`);
    }
  }
  return { clusterName: String((json && json.cluster_name) || 'opensearch'), version: String(version.number || '') };
};

// The test asks GET / that the server is OpenSearch, then runs SELECT 1
// through the SQL plugin with the connection's settings.
const test = async (conn) => {
  await validate(conn);
  try {
    await serverInfo(conn);
    const { rows } = await runPlugin(conn, 'sql', 'SELECT 1 AS ok');
    return Boolean(rows[0] && Number(rows[0][0]) === 1);
  } catch (error) {
    throw new Error(messageOf(error));
  }
};

const query = async (conn, studioSql, ctx) => {
  const paged = studioPaging(studioSql);
  const text = String(paged.sql || '');
  const controller = new AbortController();
  const opaqueId = hooks.newId();
  let cancelled = false;
  if (ctx && ctx.onCancelable) {
    // Stop cancels the running task (found by our X-Opaque-Id), then drops
    // the request, so the grid is free at once.
    ctx.onCancelable(async () => {
      cancelled = true;
      await cancelTasks(conn, opaqueId);
      controller.abort();
    });
  }
  try {
    let table = null;
    if (isDevToolsRequest(text)) {
      const requests = parseRequests(text);
      for (const request of requests) {
        if (cancelled) break;
        table = answerTable(await runRequest(conn, request, { signal: controller.signal, opaqueId }));
      }
    } else {
      const statements = splitStatements(text);
      if (!statements.length) return { success: true, data: [], fields: [], rowCount: 0 };
      for (const statement of statements) {
        if (cancelled) break;
        table = await runStatement(conn, statement, { signal: controller.signal, opaqueId });
      }
    }
    if (cancelled) return { success: false, error: 'Query cancelled' };
    if (!table) return { success: true, data: [], fields: [], rowCount: 0 };
    const cap = Math.min(paged.cap || MAX_ROWS, MAX_ROWS);
    if (table.data.length > cap) table.data = table.data.slice(0, cap);
    return { success: true, data: table.data, fields: table.fields, rowCount: table.data.length };
  } catch (error) {
    if (cancelled || (error && error.cancelled)) return { success: false, error: 'Query cancelled' };
    return { success: false, error: messageOf(error) };
  }
};
// ------------------------------------------------------------ Data tree

// Dot names are system and hidden indices; top_queries-* (query insights)
// and security-auditlog-* (the security plugin) are the plugins' own.
const isShown = (name) =>
  Boolean(name) && !String(name).startsWith('.') && !/^(top_queries-|security-auditlog-)/.test(String(name));

// A mapping's fields as columns, with dot paths: leaf fields and nested
// fields. Plain object fields only lead to their children. Multi-fields
// (name.keyword) are left out: OpenSearch SQL cannot name them, and sorts,
// groups and filters on the text field use its keyword sub-field by itself.
const mappingColumns = (mappings) => {
  const columns = [];
  const add = (name, type) => {
    if (!columns.some((column) => column.name === name)) columns.push({ name, type });
  };
  const walk = (properties, prefix) => {
    Object.entries(properties || {}).forEach(([key, spec]) => {
      const name = prefix ? `${prefix}.${key}` : key;
      const type = (spec && spec.type) || 'object';
      if (type !== 'object') add(name, type);
      if (spec && spec.properties) walk(spec.properties, name);
    });
  };
  walk(mappings && mappings.properties, '');
  return columns;
};

// Columns of several indices together (an alias, a data stream): every
// field, with the type of the first index that has it.
const mergeColumns = (lists) => {
  const merged = [];
  lists.forEach((list) => list.forEach((column) => {
    if (!merged.some((m) => m.name === column.name)) merged.push(column);
  }));
  return merged;
};

const toStudioColumns = (columns) =>
  columns.map((column, index) => ({
    name: column.name,
    typeName: column.type,
    ordinalPosition: index + 1,
    primaryKeySequenceId: 0,
    columnDisplaySize: 0,
    scale: 0,
    precision: 0,
    columnProperties: [],
    autoincrement: false,
    primaryKey: false,
    nullable: true,
    foreignKeys: [],
  }));

const encodeList = (names) => names.map((name) => encodeURIComponent(name)).join(',');


// Indices as tables; aliases and data streams as views, under the cluster's
// name as the schema. Names that start with a dot (system and hidden
// indices) are left out. OpenSearch has no primary or foreign keys.
const extractSchema = async (conn) => {
  try {
    const resolved = await call(conn, 'GET', '/_resolve/index/*?expand_wildcards=open');
    const indices = (resolved.indices || []).filter((index) => isShown(index.name) && !index.data_stream);
    const aliases = (resolved.aliases || []).filter((alias) => isShown(alias.name));
    const streams = (resolved.data_streams || []).filter((stream) => isShown(stream.name));
    const { clusterName: schema } = await serverInfo(conn).catch(() => ({ clusterName: 'opensearch' }));
    const mappings = {};
    const fetchMappings = async (names) => {
      // A few at a time, so the URL stays short.
      for (let i = 0; i < names.length; i += 50) {
        const json = await call(conn, 'GET', `/${encodeList(names.slice(i, i + 50))}/_mapping?expand_wildcards=open,hidden`);
        Object.entries(json).forEach(([index, value]) => {
          mappings[index] = mappingColumns(value && value.mappings);
        });
      }
    };
    await fetchMappings([
      ...indices.map((index) => index.name),
      ...aliases.map((alias) => alias.name),
      ...streams.map((stream) => stream.name),
    ]);
    const tables = indices.map((index) => ({
      name: index.name,
      type: 'TABLE',
      schema,
      columns: toStudioColumns(mappings[index.name] || []),
    }));
    aliases.forEach((alias) =>
      tables.push({
        name: alias.name,
        type: 'VIEW',
        schema,
        columns: toStudioColumns(mergeColumns((alias.indices || []).map((index) => mappings[index] || []))),
      }),
    );
    streams.forEach((stream) =>
      tables.push({
        name: stream.name,
        type: 'VIEW',
        schema,
        columns: toStudioColumns(mergeColumns((stream.backing_indices || []).map((index) => mappings[index] || []))),
      }),
    );
    return { tables };
  } catch (error) {
    throw new Error(messageOf(error));
  }
};

// The indices, aliases and data streams of the cluster, for the form's
// picker (dot names left out).
const listIndices = async (conn) => {
  await validate(conn);
  try {
    const resolved = await call(conn, 'GET', '/_resolve/index/*?expand_wildcards=open');
    const names = [
      ...(resolved.indices || []).filter((index) => !index.data_stream).map((index) => index.name),
      ...(resolved.aliases || []).map((alias) => alias.name),
      ...(resolved.data_streams || []).map((stream) => stream.name),
    ];
    return Array.from(new Set(names.filter(isShown))).sort();
  } catch (error) {
    throw new Error(messageOf(error));
  }
};

const sameTarget = (a, b) =>
  hostOf(a).toLowerCase() === hostOf(b).toLowerCase() && portOf(a) === portOf(b) && isSecure(a) === isSecure(b);

const nameHint = (conn) => hostOf(conn).split('.')[0] || conn.name;

const agentHint = () =>
  '\n\n## Dialect Specifics\nYou are connected to OpenSearch through its SQL plugin (OpenSearch SQL) and its PPL plugin. ' +
  'Indices and aliases are the tables; address them by name alone, never with a catalog or cluster prefix. ' +
  'Quote names with `backticks` when they contain dashes, dots or start with a digit (SELECT * FROM `logs-2026.01`); ' +
  '"double quotes" make a string, not a name. A backticked pattern such as `logs-*` reads several indices. Names keep their case. ' +
  'Nested object fields use dot paths (user.name). Never write a .keyword sub-field: SQL cannot name it, and ORDER BY, GROUP BY and = on a text field use its keyword sub-field by themselves. ' +
  'Limit rows with LIMIT n (LIMIT n OFFSET m works too); a query answers at most 10,000 rows. ' +
  'Joins are limited (two indices, legacy engine); prefer one index per query. ' +
  'Full-text search: WHERE MATCH(field, \'words\'), MATCH_PHRASE, MULTI_MATCH, QUERY_STRING([fields], \'syntax\'), and SCORE(). ' +
  'Dates: NOW(), CURDATE(), DATE_FORMAT, DATE_ADD, DATEDIFF, DAYOFWEEK; strings use single quotes; cast with CAST(x AS type). ' +
  'SHOW TABLES LIKE \'%\' and DESCRIBE TABLES LIKE \'index\' describe the cluster. ' +
  'A statement that starts with source= is PPL, the Piped Processing Language: ' +
  'source=flights | where dep_delay > 15 | stats count() by carrier | sort - `count()` | head 10. ' +
  'PPL commands: where, fields, stats ... by, eval, sort (- for descending), head, dedup, rename, top, rare, parse. ' +
  'EXPLAIN before a SQL or PPL statement shows its plan. ' +
  'The editor also takes a Dev Tools request: a method line such as GET /my-index/_search, ' +
  'then a JSON body ({"query": {"match": {"title": "word"}}, "size": 20}); hits come back as rows (_id, _index, _score, then the _source fields). ' +
  'Prefer SQL for reading data; use PPL for pipelines and the Dev Tools form for aggregations, the query DSL and the REST API.';

exports.activate = (api) => {
  // From here on Studio can save, test and query OpenSearch connections,
  // show their indices and give the Rosetta CLI a JDBC URL. There is no
  // maintained dbt adapter, so there is no dbt profile. Removed again when
  // the extension is disabled.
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
      'rosetta.rosetta-cli': rosettaSupport,
    },
  });
  // The form's index list. It answers { ok: true, items } or
  // { ok: false, error }.
  api.ipc.handle('opensearch:list-indices', async (_event, conn) => {
    try {
      return { ok: true, items: await listIndices(conn || {}) };
    } catch (error) {
      return { ok: false, error: (error && error.message) || String(error) };
    }
  });
  api.log.info('OpenSearch connections are available');
};

exports.deactivate = () => {};

// For the extension's own tests.
exports.internals = {
  descriptor,
  rosettaSupport,
  validate,
  test,
  query,
  extractSchema,
  listIndices,
  sameTarget,
  nameHint,
  agentHint,
  messageOf,
  reasonOf,
  parseJson,
  toCell,
  uniqueNames,
  answerTable,
  mappingColumns,
  splitStatements,
  stripComments,
  classify,
  isPpl,
  studioPaging,
  isDevToolsRequest,
  parseRequests,
  checkRequest,
  requestOptions,
  cancelTasks,
  MAX_ROWS,
  hooks,
  setTransport: (fake) => {
    transport = fake;
  },
};
