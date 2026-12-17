// Main-process half of the Apache Solr extension: how Studio reaches a Solr
// server (SolrCloud or a standalone server, self-managed or the Docker
// image).
//
// Everything goes over Solr's HTTP API with Node's own http and https
// modules, so the extension has no driver to bundle and installs as it is.
// A statement in the SQL Editor is one of
//   - Solr SQL (Parallel SQL, Apache Calcite): POST /solr/<collection>/sql
//     with the statement as `stmt`; the answer is a result set of tuples.
//     Needs SolrCloud and, on Solr 9, the sql module (SOLR_MODULES=sql).
//   - a request in the form `GET /<collection>/select?q=...` (a method line,
//     then an optional JSON body, as for the JSON Request API's /query):
//     reads run anywhere; only adding to a collection's documents and schema,
//     and creating or deleting one collection by name, change anything (see
//     checkRequest).
//
// A saved connection looks like:
//   { type: 'solr', name, host, port, basePath, ssl, trustServerCertificate,
//     authType, username, password, collection }
//
// authType is one of:
//   none     no sign-in
//   basic    user name and password (the Basic Authentication plugin)
//
// `collection` is optional: the collection a SQL statement is sent to when
// its FROM names none that the extension can find.
//
// There is no maintained dbt adapter for Solr, so the extension offers no
// dbt profile.

const http = require('node:http');
const https = require('node:https');
const net = require('node:net');

const DEFAULT_PORT = 8983;
const DEFAULT_BASE_PATH = '/solr';
const CONNECT_TIMEOUT_MS = 30000;
// The most rows a result shows. A SQL SELECT without LIMIT is sent with
// LIMIT 10000, so Solr does not stream a whole collection.
const MAX_ROWS = 10000;
const USER_AGENT = 'rosetta-dbt-studio-solr/0.1.0';
const AUTH_TYPES = ['none', 'basic'];

// The same facts are given to `api.connections.register` in renderer.js.
const descriptor = {
  type: 'solr',
  displayName: 'Apache Solr',
  aliases: ['solr', 'solrcloud', 'apache-solr'],
  // No maintained dbt adapter exists for Solr.
  capabilities: { dbt: false },
  // Solr SQL (Calcite): `backtick` quoted names, names are not case
  // sensitive.
  sql: { rules: { quote: 'backtick', folding: 'none', limit: 'limit' } },
  lineageDialect: 'generic',
};

const trimmed = (value) => (value == null ? '' : String(value).trim());
const isSecure = (conn) => conn.ssl === true;
const hostOf = (conn) => trimmed(conn.host).replace(/^https?:\/\//i, '').replace(/\/.*$/, '');
const portOf = (conn) => Number(conn.port) || DEFAULT_PORT;
const authOf = (conn) => (AUTH_TYPES.includes(conn.authType) ? conn.authType : 'none');
// The path Solr answers under: /solr unless it sits behind a proxy elsewhere.
const basePathOf = (conn) => {
  const path = trimmed(conn.basePath);
  if (!path) return DEFAULT_BASE_PATH;
  const clean = `/${path.replace(/^\/+/, '').replace(/\/+$/, '')}`;
  return clean === '/' ? '' : clean;
};

// ------------------------------------------------------------- Rosetta

// Solr's JDBC driver (org.apache.solr.client.solrj.io.sql.DriverImpl, in
// solr-solrj) connects through ZooKeeper: jdbc:solr://<zkHost>?collection=x.
// The embedded ZooKeeper of `solr -c` listens on the Solr port + 1000. The
// URL is only given when a default collection is set.
const rosettaSupport = {
  toJdbcUrl: (conn) => {
    const collection = trimmed(conn.collection);
    if (!collection) return '';
    const zk = `${hostOf(conn)}:${portOf(conn) + 1000}`;
    return `jdbc:solr://${zk}?collection=${encodeURIComponent(collection)}`;
  },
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

const authHeader = (conn) => {
  if (authOf(conn) === 'basic') return `Basic ${Buffer.from(`${conn.username || ''}:${conn.password || ''}`).toString('base64')}`;
  return null;
};

// `path` is relative to the base path (/solr): '/flights/select?q=*:*'.
const requestOptions = (conn, method, path, extraHeaders = {}) => {
  const secure = isSecure(conn);
  const headers = { 'User-Agent': USER_AGENT, Accept: 'application/json', ...extraHeaders };
  const auth = authHeader(conn);
  if (auth) headers.Authorization = auth;
  const options = {
    protocol: secure ? 'https:' : 'http:',
    hostname: hostOf(conn),
    port: portOf(conn),
    path: `${basePathOf(conn)}${path}`,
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

// Adds wt=json to a path, unless it asks for a format itself.
const withJson = (path) => (/[?&]wt=/.test(path) ? path : `${path}${path.includes('?') ? '&' : '?'}wt=json`);
// JSON.parse, except that whole numbers too big for a JavaScript number
// (Solr longs past 2^53, such as _version_) come back as their text,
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


// ------------------------------------------------------------- errors

// The useful part of a Java message: without the class names Solr puts in
// front ("java.io.IOException: ") and the "Error from server at <url>: " of
// a request it passed on.
const cleanJava = (text) => {
  let out = String(text || '').trim();
  let before = null;
  while (before !== out) {
    before = out;
    out = out
      .replace(/^(?:[a-z][\w]*\.)+[A-Z][\w$]*(?:Exception|Error):\s*/, '')
      .replace(/^Error from server at \S+:\s+/, '')
      .trim();
  }
  return out;
};

// A SQL error from the result set's EXCEPTION tuple, without the repeated
// statement: "Failed to execute sqlQuery '<sql>' against JDBC connection
// '...'.\nCaused by: Error while executing SQL "<sql>": <what went wrong>".
const sqlErrorText = (text, statement) => {
  let out = String(text || '');
  const caused = out.lastIndexOf('Caused by: ');
  if (caused >= 0) out = out.slice(caused + 'Caused by: '.length);
  const lead = `Error while executing SQL "${statement}": `;
  if (statement !== undefined && out.startsWith(lead)) out = out.slice(lead.length);
  else out = out.replace(/^Error while executing SQL "[\s\S]*?":\s/, '');
  // Calcite lists every token it could have taken; the first line says enough.
  out = out.replace(/\.?\s*Was expecting one of:?[\s\S]*$/, '.').replace(/\.\.$/, '.');
  return cleanJava(out);
};

// The words Solr gave for an error: { error: { msg, code, metadata } }.
const solrErrorText = (json) => {
  const error = json && json.error;
  if (!error) return '';
  if (typeof error === 'string') return error;
  return cleanJava(error.msg || (error.trace && String(error.trace).split('\n')[0]) || `Solr error ${error.code || ''}`.trim());
};

const checkStatus = (response, json) => {
  if (response.status === 401) {
    throw Object.assign(new Error('The sign-in was not accepted (check the user and password)'), { auth: true });
  }
  if (response.status === 403) {
    const text = solrErrorText(json);
    throw Object.assign(new Error(`The user may not do this${text ? `: ${text}` : ' (Solr answered 403 Forbidden)'}`), { status: 403 });
  }
  if (response.status >= 400 || (json && json.error)) {
    const text = solrErrorText(json);
    if (text) throw Object.assign(new Error(text), { status: response.status });
    const raw = json && json.raw ? `: ${json.raw.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 300)}` : '';
    throw Object.assign(new Error(`Solr answered HTTP ${response.status}${raw}`), { status: response.status });
  }
};

// One request, answered as parsed JSON.
const call = async (conn, method, path, { body, contentType = 'application/json', signal } = {}) => {
  const headers = {};
  if (body !== undefined) {
    headers['Content-Type'] = contentType;
    headers['Content-Length'] = Buffer.byteLength(body);
  }
  const response = await send(requestOptions(conn, method, withJson(path), headers), body, signal);
  const json = parseBody(response);
  checkStatus(response, json);
  return json;
};

// ------------------------------------------------------------- results

// A value for the grid: whole numbers that fit stay numbers, bigger ones
// (sent as text by parseJson) stay text, dates stay the text Solr sent,
// multi-valued fields and objects become JSON text.
const toCell = (value) => {
  if (value === null || value === undefined) return null;
  if (typeof value === 'object') return JSON.stringify(value);
  return value;
};

// A type label for a value, when the schema does not name the field.
const jsType = (value) => {
  if (value === null || value === undefined) return '';
  if (typeof value === 'number') return Number.isInteger(value) ? 'long' : 'double';
  if (typeof value === 'boolean') return 'boolean';
  if (Array.isArray(value)) return 'array';
  if (typeof value === 'object') return 'object';
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/.test(value)) return 'date';
  return 'string';
};

// Rows given as objects: the columns are every key, in order of appearance.
// `types` names the type of a column the schema knows.
const objectTable = (objects, { leading = [], types = {} } = {}) => {
  const names = [...leading];
  const seen = new Map();
  objects.forEach((object) => {
    Object.entries(object).forEach(([key, value]) => {
      if (!names.includes(key)) names.push(key);
      if (!seen.get(key) && value !== null && value !== undefined) seen.set(key, jsType(value));
    });
  });
  return {
    fields: names.map((name) => ({ name, type: types[name] || seen.get(name) || '' })),
    data: objects.map((object) => Object.fromEntries(names.map((name) => [name, toCell(object[name])]))),
  };
};

// The tuples of a result set (SQL, /export, /stream), without the EOF tuple.
// An EXCEPTION tuple is an error.
const tuplesOf = (json, statement) => {
  const docs = (json && json['result-set'] && Array.isArray(json['result-set'].docs) && json['result-set'].docs) || [];
  const failed = docs.find((doc) => doc && doc.EXCEPTION !== undefined);
  if (failed) throw Object.assign(new Error(sqlErrorText(failed.EXCEPTION, statement)), { solrSql: true });
  // SELECT * also answers _query_, Solr SQL's Lucene pass-through, which is
  // never a field of the documents.
  return docs
    .filter((doc) => doc && !(doc.EOF === true && Object.keys(doc).every((key) => key === 'EOF' || key === 'RESPONSE_TIME')))
    .map((doc) => {
      if (!('_query_' in doc)) return doc;
      const { _query_: _skip, ...rest } = doc;
      return rest;
    });
};

// A JSON Facet API answer: one bucket facet becomes a row per bucket (val,
// count and the metrics or sub-facet counts under it); otherwise one row of
// every metric.
const facetsTable = (facets) => {
  const entries = Object.entries(facets).filter(([key]) => key !== 'count');
  const bucketed = entries.filter(([, value]) => value && Array.isArray(value.buckets));
  if (bucketed.length === 1) {
    const [name, facet] = bucketed[0];
    return objectTable(
      facet.buckets.map((bucket) => {
        const row = { [name]: bucket.val, count: bucket.count };
        Object.entries(bucket).forEach(([key, value]) => {
          if (key === 'val' || key === 'count') return;
          row[key] = value && typeof value === 'object' && 'count' in value && !Array.isArray(value.buckets) ? value.count : value;
        });
        return row;
      }),
    );
  }
  return objectTable([Object.fromEntries([['count', facets.count], ...entries])]);
};

// facet.field counts, sent as [value, count, value, count, ...].
const facetFieldsTable = (facetFields) => {
  const rows = [];
  Object.entries(facetFields).forEach(([field, list]) => {
    if (Array.isArray(list)) {
      for (let i = 0; i + 1 < list.length; i += 2) rows.push({ field, value: list[i], count: list[i + 1] });
    } else if (list && typeof list === 'object') {
      Object.entries(list).forEach(([value, count]) => rows.push({ field, value, count }));
    }
  });
  return objectTable(rows, { types: { field: 'string', count: 'long' } });
};

// Any answer of a request as a grid.
// `order` lists the fields asked for (fl), which Solr does not keep in
// order across shards; those that came back lead.
const answerTable = (json, types = {}, order = []) => {
  if (json && json['result-set']) return objectTable(tuplesOf(json), { types });
  const docs = json && json.response && Array.isArray(json.response.docs) ? json.response.docs : null;
  if (docs && docs.length) {
    const leading = order.filter((name) => docs.some((doc) => name in doc));
    return objectTable(docs, { types, leading });
  }
  if (json && json.facets && typeof json.facets === 'object') return facetsTable(json.facets);
  if (json && json.facet_counts && json.facet_counts.facet_fields && Object.keys(json.facet_counts.facet_fields).length) {
    return facetFieldsTable(json.facet_counts.facet_fields);
  }
  if (json && json.grouped && typeof json.grouped === 'object') {
    const rows = [];
    Object.entries(json.grouped).forEach(([field, grouping]) => {
      (grouping.groups || []).forEach((group) => {
        ((group.doclist && group.doclist.docs) || []).forEach((doc) => rows.push({ [field]: group.groupValue, ...doc }));
      });
      if (grouping.doclist) (grouping.doclist.docs || []).forEach((doc) => rows.push(doc));
    });
    return objectTable(rows, { types });
  }
  if (json && json.stats && json.stats.stats_fields) {
    return objectTable(Object.entries(json.stats.stats_fields).map(([field, stats]) => ({ field, ...(stats || {}) })));
  }
  if (json && json.doc !== undefined) return objectTable(json.doc ? [json.doc] : [], { types });
  if (docs) return objectTable([], { types });
  if (json && json.terms && typeof json.terms === 'object') return facetFieldsTable(json.terms);
  // Lists: schema fields, collections, aliases.
  for (const key of ['fields', 'dynamicFields', 'fieldTypes', 'copyFields']) {
    if (json && Array.isArray(json[key])) return objectTable(json[key]);
  }
  if (json && Array.isArray(json.collections)) return objectTable(json.collections.map((name) => ({ collection: name })));
  if (json && json.aliases && typeof json.aliases === 'object' && !Array.isArray(json.aliases)) {
    return objectTable(Object.entries(json.aliases).map(([alias, collections]) => ({ alias, collections })));
  }
  if (json && json.raw !== undefined) return objectTable([{ response: json.raw }]);
  const { responseHeader, ...rest } = json || {};
  return objectTable([Object.keys(rest).length ? rest : { status: responseHeader ? responseHeader.status : null }]);
};
// ----------------------------------------------------- the SQL statements

// The statements of a run: Solr SQL takes one per request.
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


// ------------------------------------------------ requests (/select etc.)

// The path is the rest of the line, so a query string may hold spaces
// (q=title:big data, sort=price desc); they are sent encoded.
const METHOD_LINE = /^\s*(GET|POST)\s+(\/\S.*?)\s*$/i;
const COMMENT_LINE = /^\s*(#|\/\/)/;

// Is the text a request (its first line that is not blank or a comment is
// GET or POST and a path)?
function isRequest(text) {
  const first = String(text || '')
    .split('\n')
    .find((line) => line.trim() && !COMMENT_LINE.test(line));
  return Boolean(first && METHOD_LINE.test(first));
}

// The path as Solr's base path sees it: /solr/flights/select -> /flights/select.
const relativePath = (path, basePath = DEFAULT_BASE_PATH) => {
  let out = (path.startsWith('/') ? path : `/${path}`).replace(/[^\x21-\x7e]/g, (c) => encodeURIComponent(c));
  if (basePath && (out === basePath || out.startsWith(`${basePath}/`) || out.startsWith(`${basePath}?`))) out = out.slice(basePath.length) || '/';
  return out;
};

// The requests of a run, each { method, path, body }. A body is JSON.
function parseRequests(text, basePath) {
  const requests = [];
  let current = null;
  const finish = () => {
    if (!current) return;
    const raw = current.lines.filter((line) => !COMMENT_LINE.test(line)).join('\n').trim();
    const request = { method: current.method, path: relativePath(current.path, basePath), body: undefined };
    if (raw) {
      try {
        JSON.parse(raw);
      } catch (error) {
        throw new Error(`The body of ${current.method} ${current.path} is not JSON: ${error.message}`);
      }
      // Sent as written, so big numbers keep their digits.
      request.body = raw;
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
        throw new Error('A request starts with a method line, such as GET /my-collection/select?q=*:*');
      }
    });
  finish();
  return requests;
}

// Request handlers of a collection that only read.
const READ_HANDLERS = new Set([
  'select', 'query', 'get', 'export', 'terms', 'sql', 'tvrh', 'spell', 'suggest', 'browse',
  'admin/luke', 'admin/ping', 'admin/system', 'admin/mbeans', 'admin/segments',
]);
const READ_COLLECTION_ACTIONS = new Set(['LIST', 'LISTALIASES', 'CLUSTERSTATUS', 'COLSTATUS', 'OVERSEERSTATUS']);

const refusal = (method, path) =>
  new Error(
    `${method} ${path} is not run from Studio. It runs searches and other reads (select, query, get, export, terms, sql, ` +
      'the schema, luke, ping, the collection list), and the common writes: documents through /update and fields through ' +
      '/schema on one collection named in full, and creating or deleting one collection by name. Use the Solr Admin UI or curl for the rest.',
  );

// One collection named in full: no list, no wildcard, no dot name.
const namedCollection = (method, path, name) => {
  if (!name || /[,*?\s]/.test(name) || name.startsWith('.') || name.startsWith('-')) {
    throw new Error(`${method} ${path} changes "${name || ''}": Studio runs writes only on one collection named in full (no list, wildcard or dot name).`);
  }
};

// Throws when a request is not one that Studio runs.
function checkRequest(method, path) {
  const [bare, query = ''] = path.split('?');
  const segments = bare.replace(/^\/+/, '').replace(/\/+$/, '').split('/').filter(Boolean).map((s) => decodeURIComponent(s));
  const params = new URLSearchParams(query);
  if (!segments.length) throw refusal(method, path);
  if (segments[0] === 'admin') {
    const area = segments[1] || '';
    if (area === 'collections') {
      const action = String(params.get('action') || '').toUpperCase();
      if (READ_COLLECTION_ACTIONS.has(action)) return;
      if (action === 'CREATE' || action === 'DELETE') {
        namedCollection(method, path, params.get('name'));
        return;
      }
      throw refusal(method, path);
    }
    if (area === 'cores') {
      const action = String(params.get('action') || 'STATUS').toUpperCase();
      if (action === 'STATUS') return;
      throw refusal(method, path);
    }
    if (['info', 'metrics'].includes(area) && method === 'GET') return;
    throw refusal(method, path);
  }
  const collection = segments[0];
  const handler = segments.slice(1).join('/');
  if (READ_HANDLERS.has(handler)) return;
  if ((handler === 'schema' || handler.startsWith('schema/') || handler === 'config' || handler.startsWith('config/')) && method === 'GET') return;
  if (method === 'POST' && (handler === 'schema' || ['update', 'update/json', 'update/json/docs'].includes(handler))) {
    namedCollection(method, path, collection);
    return;
  }
  throw refusal(method, path);
}

// ------------------------------------------------------------ Solr SQL

// The first collection a statement reads FROM (strings and comments left
// out), as written, or null.
const fromCollection = (sql) => {
  const bare = String(sql || '')
    .replace(/--[^\n]*/g, ' ')
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/'(?:[^']|'')*'/g, "''");
  const match = /\bFROM\s+(?:`([^`]+)`|([A-Za-z0-9_][A-Za-z0-9_.-]*))/i.exec(bare);
  return match ? match[1] || match[2] : null;
};

// ------------------------------------------------- Studio's notebook row cap
// Studio's notebooks cap a cell with a wrapper:
//   SELECT * FROM (\n<query>\n) AS rs_result LIMIT <n>
// Solr SQL runs the subquery but drops its ORDER BY (seen on 9.11), and the
// wrapper means nothing to a request, so the cell is unwrapped: a SELECT
// without LIMIT gets `LIMIT n`, and anything else is cut to n rows as it is
// read.

const ROW_CAP_WRAPPER = /^SELECT \* FROM \(\n([\s\S]*)\n\) AS rs_result LIMIT (\d+)$/;

// { sql, cap }: the statement to run, and the most rows to show.
function studioPaging(sql) {
  if (typeof sql !== 'string') return { sql, cap: null };
  const wrapped = ROW_CAP_WRAPPER.exec(sql);
  if (!wrapped) return { sql, cap: null };
  return { sql: wrapped[1].replace(/[\s;]+$/, ''), cap: Number(wrapped[2]) };
}

// A SELECT without LIMIT (or FETCH) gets one, so Solr does not stream a
// whole collection; the new line keeps a trailing comment from swallowing it.
const withLimit = (statement, cap) => {
  const words = topLevelWords(statement);
  if (words[0] === 'SELECT' && !words.includes('LIMIT') && !words.includes('FETCH')) return `${statement}\nLIMIT ${cap}`;
  return statement;
};

// ---------------------------------------------------------- running them

// Field types of a collection's schema, by lower-case name (Solr SQL names
// are not case sensitive). Empty when the schema cannot be read.
const fieldTypes = async (conn, collection, signal) => {
  try {
    const json = await call(conn, 'GET', `/${encodeURIComponent(collection)}/schema/fields`, { signal });
    return new Map((json.fields || []).map((field) => [String(field.name).toLowerCase(), field.multiValued ? `${field.type}[]` : field.type]));
  } catch {
    return new Map();
  }
};

const firstCollection = async (conn) => {
  const names = await listCollections(conn, { aliases: false });
  return names[0] || null;
};

// One SQL statement through the collection's /sql handler.
const runSql = async (conn, statement, { signal, cap } = {}) => {
  const target = trimmed(conn.collection) || fromCollection(statement) || (await firstCollection(conn));
  if (!target) throw new Error('Solr SQL needs a collection: this server has none yet.');
  const text = withLimit(statement, Math.min(cap || MAX_ROWS, MAX_ROWS));
  let json;
  try {
    json = await call(conn, 'POST', `/${encodeURIComponent(target)}/sql`, {
      body: new URLSearchParams({ stmt: text }).toString(),
      contentType: 'application/x-www-form-urlencoded',
      signal,
    });
  } catch (error) {
    if (error && error.status === 404) throw new Error(`There is no collection ${target} to send the statement to.`);
    throw error;
  }
  const tuples = tuplesOf(json, text);
  const known = tuples.length ? await fieldTypes(conn, target, signal) : new Map();
  const types = {};
  if (tuples.length) Object.keys(tuples[0]).forEach((name) => {
    if (known.has(name.toLowerCase())) types[name] = known.get(name.toLowerCase());
  });
  return objectTable(tuples.slice(0, MAX_ROWS), { types });
};

// The plain field names a request asks for, in order: fl in the query
// string, or "fields" in a JSON body.
const requestedFields = (request) => {
  const listed = [];
  const params = new URLSearchParams(request.path.split('?')[1] || '');
  params.getAll('fl').forEach((value) => listed.push(...value.split(/[,\s]+/)));
  if (request.body) {
    try {
      const body = JSON.parse(request.body);
      const fields = body && body.fields;
      if (Array.isArray(fields)) listed.push(...fields.map(String));
      else if (typeof fields === 'string') listed.push(...fields.split(/[,\s]+/));
    } catch {
      // checked by parseRequests
    }
  }
  return listed.filter((name) => /^[A-Za-z_][\w.-]*$/.test(name));
};

const runRequest = async (conn, request, { signal }) => {
  checkRequest(request.method, request.path);
  const json = await call(conn, request.method, request.path, { body: request.body, signal });
  // An /update with a failed document answers an error (handled by call);
  // a result set may carry an EXCEPTION tuple.
  return answerTable(json, {}, requestedFields(request));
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

// Errors in words a user can act on. `conn`, when given, tells a server
// that wants a sign-in from a wrong one.
const messageOf = (error, conn) => {
  if (!error) return 'Unknown error';
  if (error.auth && conn && authOf(conn) === 'none') {
    return 'This Solr asks for a sign-in: choose "User name and password" (the Basic Authentication plugin)';
  }
  if (error.code === 'ECONNREFUSED') {
    return `Nothing answers at ${error.address || 'the host'}:${error.port || ''}. Is Solr running on this port?`;
  }
  if (error.code === 'ENOTFOUND') return `The host ${error.hostname || error.address || ''} was not found`;
  if (error.code === 'ETIMEDOUT') return `Could not reach ${error.address || 'the host'}:${error.port || ''} within 30 seconds`;
  if (/wrong version number/i.test(error.message || '')) {
    return 'The server does not answer HTTPS on this port. Is "Use HTTPS" set to match the server?';
  }
  if (error.code === 'ECONNRESET' || error.code === 'EPROTO' || error.code === 'HPE_INVALID_CONSTANT') {
    return `${String(error.message || error.code).trim().replace(/[.:]+$/, '')}. Is "Use HTTPS" set to match the server?`;
  }
  if (/self[- ]signed|unable to verify|certificate/i.test(error.message || '')) {
    return `${error.message}. For a server with its own certificate, tick "Trust the server certificate".`;
  }
  if (/Error loading class 'solr\.SQLHandler'/i.test(error.message || '')) {
    return 'Solr SQL is not switched on: on Solr 9 start Solr with the sql module (SOLR_MODULES=sql, or -Dsolr.modules=sql). Requests such as GET /<collection>/select?q=*:* still work.';
  }
  if (/sql.*(only|not) .*(solrcloud|cloud mode)|requires solrcloud/i.test(error.message || '')) {
    return `${error.message}. Solr SQL needs SolrCloud; on a standalone server use requests such as GET /<core>/select?q=*:*.`;
  }
  return error.message || String(error);
};

// The server's facts: { mode: 'solrcloud' | 'std', version }. Throws when
// the base path does not answer as Solr.
const serverInfo = async (conn) => {
  let json;
  try {
    json = await call(conn, 'GET', '/admin/info/system');
  } catch (error) {
    if (error && error.status === 404) {
      throw new Error(`Nothing answers as Solr at ${basePathOf(conn) || '/'}/admin/info/system (HTTP 404). Is the base path right?`);
    }
    throw error;
  }
  const version = json && json.lucene && json.lucene['solr-spec-version'];
  if (!version) throw new Error(`This server does not answer as Solr at ${basePathOf(conn) || '/'}/admin/info/system`);
  return { mode: json.mode === 'solrcloud' ? 'solrcloud' : 'std', version: String(version) };
};

// The test asks /admin/info/system that the server is Solr, then (in
// SolrCloud, with a collection to send it to) runs SELECT 1 through Solr
// SQL. A server without the sql module still passes: its requests work.
const test = async (conn) => {
  await validate(conn);
  try {
    const { mode } = await serverInfo(conn);
    if (mode !== 'solrcloud') return true;
    const target = trimmed(conn.collection) || (await firstCollection(conn));
    if (!target) return true;
    try {
      const { data } = await runSql({ ...conn, collection: target }, 'SELECT 1 AS ok');
      return Boolean(data[0] && Number(data[0].ok) === 1);
    } catch (error) {
      if (/SQLHandler/.test(error.message || '')) return true;
      throw error;
    }
  } catch (error) {
    throw new Error(messageOf(error, conn));
  }
};

// Stop drops the request (the grid is free at once). Solr has no way to
// stop a SQL statement, and its task cancel API did not find running
// /select queries in our tests (9.11), so the server finishes the work.
const query = async (conn, studioSql, ctx) => {
  const paged = studioPaging(studioSql);
  const text = String(paged.sql || '');
  const controller = new AbortController();
  let cancelled = false;
  if (ctx && ctx.onCancelable) {
    ctx.onCancelable(async () => {
      cancelled = true;
      controller.abort();
    });
  }
  try {
    let table = null;
    if (isRequest(text)) {
      const requests = parseRequests(text, basePathOf(conn));
      for (const request of requests) {
        if (cancelled) break;
        table = await runRequest(conn, request, { signal: controller.signal });
      }
    } else {
      const statements = splitStatements(text);
      if (!statements.length) return { success: true, data: [], fields: [], rowCount: 0 };
      for (const statement of statements) {
        if (cancelled) break;
        table = await runSql(conn, statement, { signal: controller.signal, cap: paged.cap });
      }
    }
    if (cancelled) return { success: false, error: 'Query cancelled' };
    if (!table) return { success: true, data: [], fields: [], rowCount: 0 };
    const cap = Math.min(paged.cap || MAX_ROWS, MAX_ROWS);
    if (table.data.length > cap) table.data = table.data.slice(0, cap);
    return { success: true, data: table.data, fields: table.fields, rowCount: table.data.length };
  } catch (error) {
    if (cancelled || (error && error.cancelled)) return { success: false, error: 'Query cancelled' };
    return { success: false, error: messageOf(error, conn) };
  }
};

// ------------------------------------------------------------ Data tree

// Solr's own fields (_version_, _root_, _nest_path_, _text_) are left out.
const isShown = (name) => Boolean(name) && !/^_.*_$/.test(String(name));

// The collections (SolrCloud) or cores (standalone), and in SolrCloud the
// aliases too, sorted.
async function listCollections(conn, { aliases = true } = {}) {
  const { mode } = await serverInfo(conn);
  if (mode !== 'solrcloud') {
    const json = await call(conn, 'GET', '/admin/cores?action=STATUS&indexInfo=false');
    return Object.keys(json.status || {}).sort();
  }
  const listed = await call(conn, 'GET', '/admin/collections?action=LIST');
  const names = [...(listed.collections || [])];
  if (aliases) {
    const found = await call(conn, 'GET', '/admin/collections?action=LISTALIASES').catch(() => ({}));
    names.push(...Object.keys(found.aliases || {}));
  }
  return Array.from(new Set(names)).sort();
}

const toStudioColumns = (fields, uniqueKey) =>
  fields.map((field, index) => ({
    name: field.name,
    typeName: field.multiValued ? `${field.type}[]` : String(field.type || ''),
    ordinalPosition: index + 1,
    primaryKeySequenceId: field.name === uniqueKey ? 1 : 0,
    columnDisplaySize: 0,
    scale: 0,
    precision: 0,
    columnProperties: [],
    autoincrement: false,
    primaryKey: field.name === uniqueKey,
    nullable: field.name !== uniqueKey && field.required !== true,
    foreignKeys: [],
  }));

// A collection's columns: the schema's fields, then the fields made from a
// dynamic field pattern that the index holds (from luke).
const collectionColumns = async (conn, name) => {
  const json = await call(conn, 'GET', `/${encodeURIComponent(name)}/schema`);
  const schema = json.schema || {};
  const fields = (schema.fields || []).filter((field) => isShown(field.name));
  const luke = await call(conn, 'GET', `/${encodeURIComponent(name)}/admin/luke?numTerms=0`).catch(() => ({}));
  Object.entries(luke.fields || {}).forEach(([field, info]) => {
    if (isShown(field) && info && info.dynamicBase && !fields.some((f) => f.name === field)) {
      fields.push({ name: field, type: info.type, multiValued: String(info.schema || '').charAt(5) === 'M' });
    }
  });
  return toStudioColumns(fields, schema.uniqueKey);
};

// Collections as tables, aliases as views (with the fields of the first
// collection behind them), under "collections" (SolrCloud) or "cores".
const extractSchema = async (conn) => {
  try {
    const { mode } = await serverInfo(conn);
    const schema = mode === 'solrcloud' ? 'collections' : 'cores';
    const tables = [];
    let aliasMap = {};
    let names;
    if (mode === 'solrcloud') {
      names = (await call(conn, 'GET', '/admin/collections?action=LIST')).collections || [];
      aliasMap = (await call(conn, 'GET', '/admin/collections?action=LISTALIASES').catch(() => ({}))).aliases || {};
    } else {
      names = Object.keys((await call(conn, 'GET', '/admin/cores?action=STATUS&indexInfo=false')).status || {});
    }
    const columnsOf = {};
    for (const name of [...names].sort()) {
      try {
        columnsOf[name] = await collectionColumns(conn, name);
      } catch {
        columnsOf[name] = [];
      }
      tables.push({ name, type: 'TABLE', schema, columns: columnsOf[name] });
    }
    Object.entries(aliasMap)
      .sort(([a], [b]) => a.localeCompare(b))
      .forEach(([alias, target]) => {
        const first = String(target || '').split(',')[0];
        tables.push({ name: alias, type: 'VIEW', schema, columns: columnsOf[first] || [] });
      });
    return { tables };
  } catch (error) {
    throw new Error(messageOf(error, conn));
  }
};

const sameTarget = (a, b) =>
  hostOf(a).toLowerCase() === hostOf(b).toLowerCase() &&
  portOf(a) === portOf(b) &&
  isSecure(a) === isSecure(b) &&
  basePathOf(a) === basePathOf(b);

const nameHint = (conn) => trimmed(conn.collection) || hostOf(conn).split('.')[0] || conn.name;

const agentHint = () =>
  '\n\n## Dialect Specifics\nYou are connected to Apache Solr through Solr SQL (Parallel SQL on Apache Calcite). ' +
  'Collections are the tables; name a collection alone (SELECT carrier FROM flights). Quote names with `backticks`; ' +
  '"double quotes" do not work. Names are not case sensitive. ' +
  'Always add LIMIT n to a SELECT: SELECT * needs a LIMIT, and a SELECT without LIMIT reads with the /export handler, ' +
  'which needs docValues on every field it returns. ' +
  'Supported: WHERE with =, <>, <, >, BETWEEN, IN, LIKE, AND, OR, NOT; GROUP BY with COUNT(*), COUNT(DISTINCT x), SUM, AVG, MIN, MAX; ' +
  'HAVING; ORDER BY; LIMIT and OFFSET. Joins and subqueries are limited; use one collection per query. ' +
  'Full-text and Lucene query syntax: WHERE field = \'(term1 OR term2)\' or WHERE _query_ = \'field:[10 TO *]\'; ' +
  'score is a column only with a LIMIT. Multi-valued fields come back as arrays. ' +
  'The editor also takes a request: GET /<collection>/select?q=*:*&fl=id,name&rows=20 (or POST /<collection>/query with a JSON body ' +
  '{"query": "*:*", "filter": "x:1", "limit": 20, "facet": {...}}); documents, facets and result sets come back as rows. ' +
  'Prefer SQL for reading data; use requests for faceting, highlighting and the Lucene query syntax.';

exports.activate = (api) => {
  // From here on Studio can save, test and query Solr connections and show
  // their collections. There is no maintained dbt adapter, so there is no
  // dbt profile. Removed again when the extension is disabled.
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
  // The form's collection list. It answers { ok: true, items } or
  // { ok: false, error }.
  api.ipc.handle('solr:list-collections', async (_event, conn) => {
    try {
      await validate(conn || {});
      return { ok: true, items: await listCollections(conn || {}) };
    } catch (error) {
      return { ok: false, error: messageOf(error, conn || {}) };
    }
  });
  api.log.info('Apache Solr connections are available');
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
  listCollections,
  sameTarget,
  nameHint,
  agentHint,
  messageOf,
  sqlErrorText,
  cleanJava,
  parseJson,
  answerTable,
  splitStatements,
  studioPaging,
  withLimit,
  fromCollection,
  isRequest,
  parseRequests,
  checkRequest,
  requestedFields,
  requestOptions,
  basePathOf,
  MAX_ROWS,
  setTransport: (fake) => {
    transport = fake;
  },
};
