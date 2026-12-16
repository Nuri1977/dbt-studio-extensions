// Main-process half of the MongoDB extension: how Studio reaches MongoDB
// (a self-hosted server or replica set, or MongoDB Atlas with a
// mongodb+srv:// connection string).
//
// Queries are mongosh-style commands (db.orders.find({...}).limit(10),
// db.orders.aggregate([...]), ...) or a JSON command document
// ({ "listCollections": 1 }), read by shell.js without evaluating any code,
// and run with the official MongoDB Node.js driver (mongodb), bundled in
// vendor/mongodb.js so the extension installs without npm install.
//
// A saved connection looks like:
//   { type: 'mongodb', name, connectionString, host, port, authType,
//     username, password, authSource, database, ssl, trustServerCertificate,
//     directConnection, databaseFilter }
//
// With a connection string, it names the servers and options, and host and
// port are not used; the user name and password still come from the form
// (the form takes them out of a pasted string, so the password is never
// saved inside it). authType is one of:
//   none       no sign-in
//   password   user name and password (SCRAM), checked against authSource
//
// There is no dbt adapter for MongoDB, and the Rosetta CLI has no MongoDB
// support, so the extension offers neither: connections, the SQL editor,
// notebooks and the Data tree.

const crypto = require('node:crypto');
const driver = require('./vendor/mongodb.js');
const { parseScript, ShellSyntaxError } = require('./shell.js');

const { MongoClient, ObjectId, Long, Int32, Double, Decimal128, Timestamp, Binary, MinKey, MaxKey, BSONRegExp, BSONSymbol, Code, DBRef } =
  driver;

const AUTH_TYPES = ['none', 'password'];
const DEFAULT_PORT = 27017;
const DEFAULT_AUTH_SOURCE = 'admin';
const MAX_ROWS = 10000;
const SAMPLE_SIZE = 100;
const CONNECT_TIMEOUT_MS = 10000;
const APP_NAME = 'rosetta-dbt-studio';
// Databases MongoDB keeps for itself; not shown in the Data tree or the
// database picker.
const SYSTEM_DATABASES = ['admin', 'config', 'local'];

// The same facts are given to `api.connections.register` in renderer.js.
const descriptor = {
  type: 'mongodb',
  displayName: 'MongoDB',
  aliases: ['mongo', 'atlas', 'mongodb-atlas'],
  // No dbt adapter exists for MongoDB.
  capabilities: { dbt: false },
  // Collection and field names are case sensitive and quoted as strings in
  // commands; a row cap is a limit.
  sql: { rules: { quote: 'double', folding: 'none', limit: 'limit' } },
};

const trimmed = (value) => (value == null ? '' : String(value).trim());
const authOf = (conn) => (AUTH_TYPES.includes(conn.authType) ? conn.authType : 'none');
const portOf = (conn) => Number(conn.port) || DEFAULT_PORT;
const uriOf = (conn) => trimmed(conn.connectionString);
const databaseOf = (conn) => trimmed(conn.database);
const authSourceOf = (conn) => trimmed(conn.authSource);
const hostsOf = (conn) =>
  trimmed(conn.host)
    .split(/[,\s]+/)
    .map((part) => part.trim())
    .filter(Boolean);
const databaseFilterOf = (conn) =>
  trimmed(conn.databaseFilter)
    .split(/[,\n]/)
    .map((part) => part.trim())
    .filter(Boolean);

// The servers of a connection string, for messages and lists.
const uriHosts = (uri) => {
  const match = /^mongodb(?:\+srv)?:\/\/(?:[^@/]*@)?([^/?]*)/i.exec(uri);
  return match ? match[1] : uri;
};
// The default database named in a connection string's path, if any.
const uriDatabase = (uri) => {
  const match = /^mongodb(?:\+srv)?:\/\/[^/?]*\/([^?]*)/i.exec(uri);
  return match && match[1] ? decodeURIComponent(match[1]) : '';
};
const uriHasLogin = (uri) => /^mongodb(?:\+srv)?:\/\/[^@/?]+@/i.test(uri);

const targetText = (conn) => {
  const uri = uriOf(conn);
  if (uri) return uriHosts(uri);
  return hostsOf(conn)
    .map((host) => (/:\d+$/.test(host) || host.startsWith('[') ? host : `${host}:${portOf(conn)}`))
    .join(', ');
};

// ------------------------------------------------------------ the client

// The connection string the driver gets, and its options.
const clientConfig = (conn) => {
  let uri = uriOf(conn);
  if (!uri) {
    const hosts = hostsOf(conn).map((host) => (/:\d+$/.test(host) || /\]:\d+$/.test(host) ? host : `${host}:${portOf(conn)}`));
    uri = `mongodb://${hosts.join(',')}/`;
  }
  const options = {
    appName: APP_NAME,
    serverSelectionTimeoutMS: CONNECT_TIMEOUT_MS,
    connectTimeoutMS: CONNECT_TIMEOUT_MS,
    // int64 values come back as Long, so they stay exact.
    promoteLongs: false,
  };
  if (authOf(conn) === 'password') {
    options.auth = { username: trimmed(conn.username), password: conn.password == null ? '' : String(conn.password) };
    if (authSourceOf(conn)) options.authSource = authSourceOf(conn);
    else if (!/[?&]authSource=/i.test(uri)) options.authSource = DEFAULT_AUTH_SOURCE;
  }
  if (conn.ssl) options.tls = true;
  if (conn.ssl && conn.trustServerCertificate) options.tlsAllowInvalidCertificates = true;
  if (conn.directConnection && !/^mongodb\+srv:/i.test(uri)) options.directConnection = true;
  return { uri, options };
};

// Kept by tests to stand in for the driver.
const hooks = {
  makeClient: (uri, options) => new MongoClient(uri, options),
};

// One driver client (with its pool of connections) per target and login,
// for this Studio session.
const clients = new Map();
const clientKey = (conn) =>
  JSON.stringify([
    uriOf(conn),
    hostsOf(conn).map((host) => host.toLowerCase()),
    portOf(conn),
    authOf(conn),
    trimmed(conn.username),
    conn.password || '',
    authSourceOf(conn),
    Boolean(conn.ssl),
    Boolean(conn.trustServerCertificate),
    Boolean(conn.directConnection),
  ]);

const clientFor = async (conn, fresh) => {
  const key = clientKey(conn);
  if (!fresh && clients.has(key)) return clients.get(key);
  const { uri, options } = clientConfig(conn);
  const client = hooks.makeClient(uri, options);
  try {
    await client.connect();
  } catch (error) {
    client.close().catch(() => {});
    throw error;
  }
  if (!fresh) clients.set(key, client);
  return client;
};

const closeAll = async () => {
  const all = Array.from(clients.values());
  clients.clear();
  await Promise.all(all.map((client) => client.close().catch(() => {})));
};

const cancelledError = () => Object.assign(new Error('Query cancelled'), { cancelled: true });

// --------------------------------------------------------------- values

const isPlainObject = (value) => {
  if (value === null || typeof value !== 'object') return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
};

// A BSON value as plain JSON-able data: ObjectId as its hex text, dates as
// ISO text, int64 and decimal as exact text, binary as base64 (UUIDs as
// UUID text), regular expressions as /pattern/flags.
const plain = (value) => {
  if (value === null || value === undefined) return null;
  if (typeof value === 'bigint') return value.toString();
  if (typeof value === 'number') return Number.isFinite(value) ? value : String(value);
  if (typeof value !== 'object') return value;
  if (value instanceof ObjectId) return value.toHexString();
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? String(value) : value.toISOString();
  // A Timestamp is a kind of Long, so it is looked at first.
  if (value instanceof Timestamp) return `Timestamp(${value.t}, ${value.i})`;
  if (value instanceof Long || value instanceof Decimal128) return value.toString();
  if (value instanceof Int32 || value instanceof Double) return value.valueOf();
  if (value instanceof Binary) {
    if (value.sub_type === Binary.SUBTYPE_UUID && value.position === 16) {
      try {
        return value.toUUID().toHexString();
      } catch {
        // fall through
      }
    }
    return value.toString('base64');
  }
  if (value instanceof BSONRegExp) return `/${value.pattern}/${value.options}`;
  if (value instanceof RegExp) return String(value);
  if (value instanceof MinKey) return 'MinKey';
  if (value instanceof MaxKey) return 'MaxKey';
  if (BSONSymbol && value instanceof BSONSymbol) return value.valueOf();
  if (Code && value instanceof Code) return value.code;
  if (DBRef && value instanceof DBRef) return { $ref: value.collection, $id: plain(value.oid), ...(value.db ? { $db: value.db } : {}) };
  if (Buffer.isBuffer(value)) return value.toString('base64');
  if (Array.isArray(value)) return value.map(plain);
  if (value instanceof Map) return Object.fromEntries(Array.from(value.entries()).map(([k, v]) => [String(k), plain(v)]));
  return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, plain(v)]));
};

// A value as the result grid shows it: nested documents and arrays as JSON
// text.
const toCell = (value) => {
  const result = plain(value);
  return result !== null && typeof result === 'object' ? JSON.stringify(result) : result;
};

// The BSON type name of a value read from MongoDB, as $type spells it.
const bsonType = (value) => {
  if (value === null || value === undefined) return 'null';
  if (typeof value === 'string') return 'string';
  if (typeof value === 'boolean') return 'bool';
  if (typeof value === 'number') return Number.isInteger(value) && Math.abs(value) <= 2147483647 ? 'int' : 'double';
  if (value instanceof Timestamp) return 'timestamp';
  if (typeof value === 'bigint' || value instanceof Long) return 'long';
  if (value instanceof Int32) return 'int';
  if (value instanceof Double) return 'double';
  if (value instanceof Decimal128) return 'decimal';
  if (value instanceof ObjectId) return 'objectId';
  if (value instanceof Date) return 'date';
  if (value instanceof Binary) return 'binData';
  if (value instanceof BSONRegExp || value instanceof RegExp) return 'regex';
  if (value instanceof MinKey) return 'minKey';
  if (value instanceof MaxKey) return 'maxKey';
  if (Array.isArray(value)) return 'array';
  return 'object';
};

// The most common type of a column, nulls aside.
const commonType = (counts) => {
  const entries = Object.entries(counts).filter(([type]) => type !== 'null' && type !== 'missing' && type !== 'undefined');
  if (!entries.length) return counts.null ? 'null' : 'unknown';
  entries.sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  return entries[0][0];
};

// Documents as grid rows: top-level fields as columns, _id first, then in
// the order they first appear.
const toTable = (docs) => {
  const names = [];
  const seen = new Set();
  const counts = new Map();
  docs.forEach((doc) => {
    const source = isPlainObject(doc) || (doc && typeof doc === 'object' && !Array.isArray(doc) && bsonType(doc) === 'object') ? doc : { value: doc };
    Object.keys(source).forEach((key) => {
      if (!seen.has(key)) {
        seen.add(key);
        if (key === '_id') names.unshift(key);
        else names.push(key);
        counts.set(key, {});
      }
      const type = bsonType(source[key]);
      const count = counts.get(key);
      count[type] = (count[type] || 0) + 1;
    });
  });
  const data = docs.map((doc) => {
    const source = doc && typeof doc === 'object' && !Array.isArray(doc) && bsonType(doc) === 'object' ? doc : { value: doc };
    return Object.fromEntries(names.map((name) => [name, toCell(source[name])]));
  });
  return {
    success: true,
    data,
    fields: names.map((name) => ({ name, type: -1, dataTypeName: commonType(counts.get(name)) })),
    rowCount: data.length,
  };
};

// ------------------------------------------------- Studio's notebook row cap
// Studio's notebooks cap a SELECT with a wrapper:
//   SELECT * FROM (\n<query>\n) AS rs_result LIMIT <n>
// A MongoDB command is not SQL: the wrapper is taken off and the cap is
// applied to the command's rows (a find gets .limit(n), an aggregation a
// closing $limit stage).

const ROW_CAP_WRAPPER = /^SELECT \* FROM \(\n([\s\S]*)\n\) AS rs_result LIMIT (\d+)$/;

function studioPaging(sql) {
  if (typeof sql !== 'string') return { text: sql, cap: null };
  const match = ROW_CAP_WRAPPER.exec(sql);
  if (!match) return { text: sql, cap: null };
  return { text: match[1].replace(/[\s;]+$/, ''), cap: Number(match[2]) };
}

// ------------------------------------------------------------ statements

const READ_ONLY_CURSOR_STEPS = new Set([
  'sort',
  'limit',
  'skip',
  'project',
  'projection',
  'hint',
  'maxTimeMS',
  'collation',
  'batchSize',
  'comment',
  'allowDiskUse',
  'min',
  'max',
  'toArray',
  'pretty',
  'count',
  'size',
  'itcount',
]);

const asObject = (value, what) => {
  if (value === undefined || value === null) return {};
  if (typeof value !== 'object' || Array.isArray(value)) throw new ShellSyntaxError(`${what} must be a document ({...})`);
  return value;
};
const asNumber = (value, what) => {
  const number = value instanceof Long ? value.toNumber() : Number(value);
  if (!Number.isFinite(number)) throw new ShellSyntaxError(`${what} must be a number`);
  return number;
};

// db.a.b.find(...) as { db, collection, method, args, chain }: the
// collection name may contain dots; db.getSiblingDB('x') and
// db.getCollection('y') name them too.
const resolveSteps = (steps, currentDb) => {
  let dbName = currentDb;
  let index = 0;
  while (steps[index] && steps[index].call === 'getSiblingDB') {
    dbName = String(steps[index].args[0] || '');
    if (!dbName) throw new ShellSyntaxError('getSiblingDB() needs a database name');
    index += 1;
  }
  const first = steps[index];
  if (!first) throw new ShellSyntaxError('Expected db.<collection>.<method>(...)');
  if (first.call && first.call !== 'getCollection') {
    return { db: dbName, collection: null, method: first.call, args: first.args, chain: steps.slice(index + 1) };
  }
  let collection;
  if (first.call === 'getCollection') {
    collection = String(first.args[0] || '');
    if (!collection) throw new ShellSyntaxError('getCollection() needs a collection name');
    index += 1;
  } else {
    const names = [];
    while (steps[index] && !steps[index].call) {
      names.push(steps[index].name);
      index += 1;
    }
    if (!steps[index]) {
      throw new ShellSyntaxError(`db.${names.join('.')} names a collection: add a method, such as db.${names.join('.')}.find()`);
    }
    collection = names.join('.');
  }
  while (steps[index] && !steps[index].call) {
    // db.getCollection('x').y.find() is collection x.y.
    collection = `${collection}.${steps[index].name}`;
    index += 1;
  }
  const call = steps[index];
  if (!call) throw new ShellSyntaxError(`Add a method to db.${collection}, such as .find()`);
  const chain = steps.slice(index + 1);
  chain.forEach((step) => {
    if (!step.call) throw new ShellSyntaxError(`.${step.name} is not something this editor can run: call a method`);
  });
  return { db: dbName, collection, method: call.call, args: call.args, chain };
};

// Applies .sort(), .limit() and the like to a find or an aggregation.
const applyChain = (spec, chain) => {
  chain.forEach((step) => {
    const [arg] = step.args;
    if (!READ_ONLY_CURSOR_STEPS.has(step.call)) throw new ShellSyntaxError(`.${step.call}() is not supported after ${spec.method}()`);
    switch (step.call) {
      case 'sort':
        spec.options.sort = asObject(arg, 'sort()');
        break;
      case 'limit':
        spec.limit = Math.abs(asNumber(arg, 'limit()'));
        break;
      case 'skip':
        spec.options.skip = asNumber(arg, 'skip()');
        break;
      case 'project':
      case 'projection':
        spec.options.projection = asObject(arg, 'project()');
        break;
      case 'hint':
        spec.options.hint = arg;
        break;
      case 'maxTimeMS':
        spec.options.maxTimeMS = asNumber(arg, 'maxTimeMS()');
        break;
      case 'collation':
        spec.options.collation = asObject(arg, 'collation()');
        break;
      case 'batchSize':
        spec.options.batchSize = asNumber(arg, 'batchSize()');
        break;
      case 'allowDiskUse':
        spec.options.allowDiskUse = arg === undefined ? true : Boolean(arg);
        break;
      case 'min':
        spec.options.min = asObject(arg, 'min()');
        break;
      case 'max':
        spec.options.max = asObject(arg, 'max()');
        break;
      case 'count':
      case 'size':
      case 'itcount':
        spec.count = true;
        break;
      default:
        // toArray(), pretty(), comment(): nothing to change.
        break;
    }
  });
  return spec;
};

// One row of facts: { key: value, ... }.
const oneRow = (doc) => toTable([doc]);

const writeResult = (result, { noIds = false } = {}) => {
  const row = { acknowledged: result.acknowledged !== false };
  ['insertedCount', 'matchedCount', 'modifiedCount', 'deletedCount', 'upsertedCount'].forEach((key) => {
    if (result[key] !== undefined) row[key] = result[key];
  });
  if (result.insertedId !== undefined) row.insertedId = result.insertedId;
  if (result.upsertedId !== undefined && result.upsertedId !== null) row.upsertedId = result.upsertedId;
  if (result.insertedIds && !noIds) row.insertedIds = Object.values(result.insertedIds);
  return oneRow(row);
};

// The rows of a command's answer: a cursor's first batch when it has one,
// otherwise the answer itself as one row.
const commandRows = (answer, cap) => {
  const most = Math.min(cap || MAX_ROWS, MAX_ROWS);
  if (answer && answer.cursor && Array.isArray(answer.cursor.firstBatch)) return toTable(answer.cursor.firstBatch.slice(0, most));
  if (answer && Array.isArray(answer.databases)) return toTable(answer.databases.slice(0, most));
  return oneRow(answer || {});
};

const isSystemCollection = (name) => String(name).startsWith('system.');

const listDatabaseNames = async (client) => {
  const answer = await client.db('admin').command({ listDatabases: 1, nameOnly: true, authorizedDatabases: true });
  return (answer.databases || []).map((item) => item.name);
};

// Runs one statement. `state` carries the current database (use x) and the
// Stop control. Returns a Studio result.
const runStatement = async (client, statement, state) => {
  const { cap } = state;
  const db = (name) => client.db(name || undefined);
  const withComment = (options) => ({ ...options, comment: state.comment });

  if (statement.kind === 'use') {
    state.db = statement.db;
    return oneRow({ db: statement.db });
  }
  if (statement.kind === 'show') {
    if (statement.what === 'dbs' || statement.what === 'databases') {
      const answer = await client.db('admin').command({ listDatabases: 1, authorizedDatabases: true });
      return toTable((answer.databases || []).map((item) => ({ name: item.name, sizeOnDisk: item.sizeOnDisk, empty: item.empty })));
    }
    if (statement.what === 'collections' || statement.what === 'tables') {
      const items = await db(state.db).listCollections({}, { nameOnly: true }).toArray();
      return toTable(items.map((item) => ({ name: item.name, type: item.type })).sort((a, b) => a.name.localeCompare(b.name)));
    }
    throw new ShellSyntaxError(`show ${statement.what} is not supported: use show dbs or show collections`);
  }
  if (statement.kind === 'command') {
    return commandRows(await db(state.db).command(statement.doc), cap);
  }

  const spec = resolveSteps(statement.steps, state.db);
  const database = db(spec.db);
  const args = spec.args || [];

  if (!spec.collection) {
    if (spec.chain.length && !spec.chain.every((step) => step.call === 'toArray' || step.call === 'pretty')) {
      throw new ShellSyntaxError(`.${spec.chain[0].call}() is not supported after db.${spec.method}()`);
    }
    switch (spec.method) {
      case 'getCollectionNames': {
        const items = await database.listCollections({}, { nameOnly: true }).toArray();
        return toTable(items.map((item) => ({ name: item.name })).sort((a, b) => a.name.localeCompare(b.name)));
      }
      case 'getCollectionInfos': {
        const items = await database.listCollections(asObject(args[0], 'getCollectionInfos()')).toArray();
        return toTable(items);
      }
      case 'runCommand':
        return commandRows(await database.command(asObject(args[0], 'runCommand()')), cap);
      case 'adminCommand':
        return commandRows(await client.db('admin').command(asObject(args[0], 'adminCommand()')), cap);
      case 'stats':
        return oneRow(await database.command({ dbStats: 1 }));
      case 'getName':
        return oneRow({ db: database.databaseName });
      case 'createCollection': {
        const name = String(args[0] || '');
        if (!name) throw new ShellSyntaxError('createCollection() needs a collection name');
        await database.createCollection(name, asObject(args[1], 'createCollection() options'));
        return oneRow({ ok: 1, created: name });
      }
      case 'createView': {
        const [name, source, pipeline] = args;
        if (!name || !source || !Array.isArray(pipeline)) throw new ShellSyntaxError('createView(name, source, [pipeline]) needs all three');
        await database.createCollection(String(name), { viewOn: String(source), pipeline });
        return oneRow({ ok: 1, created: String(name) });
      }
      case 'listCollections': {
        const items = await database.listCollections(asObject(args[0], 'listCollections()')).toArray();
        return toTable(items);
      }
      default:
        throw new ShellSyntaxError(`db.${spec.method}() is not supported`);
    }
  }

  const collection = database.collection(spec.collection);
  const method = spec.method;
  const plainChain = () => {
    const bad = spec.chain.find((step) => step.call !== 'toArray' && step.call !== 'pretty');
    if (bad) throw new ShellSyntaxError(`.${bad.call}() is not supported after ${method}()`);
  };

  switch (method) {
    case 'find':
    case 'findOne': {
      const find = applyChain({ method, options: {}, limit: null, count: false }, spec.chain);
      if (args[1] !== undefined) find.options.projection = asObject(args[1], 'find() projection');
      const filter = asObject(args[0], 'find() filter');
      if (find.count) {
        const options = {};
        if (find.options.skip) options.skip = find.options.skip;
        if (find.limit) options.limit = find.limit;
        return oneRow({ count: await collection.countDocuments(filter, withComment(options)) });
      }
      let limit = method === 'findOne' ? 1 : find.limit || 0;
      const most = Math.min(cap || MAX_ROWS, MAX_ROWS);
      if (!limit || limit > most) limit = most;
      const cursor = collection.find(filter, withComment({ ...find.options, limit }));
      state.cursor = cursor;
      const docs = await cursor.toArray();
      return toTable(docs);
    }
    case 'aggregate': {
      const pipeline = Array.isArray(args[0]) ? args[0] : args.filter((item) => item && typeof item === 'object');
      if (!Array.isArray(pipeline)) throw new ShellSyntaxError('aggregate() needs a pipeline: [{ $match: {...} }, ...]');
      const spec2 = applyChain({ method, options: {}, limit: null }, spec.chain);
      const options = { ...asObject(Array.isArray(args[0]) ? args[1] : undefined, 'aggregate() options'), ...spec2.options };
      const last = pipeline[pipeline.length - 1];
      const writes = last && typeof last === 'object' && ('$out' in last || '$merge' in last);
      const most = Math.min(cap || MAX_ROWS, MAX_ROWS, spec2.limit || MAX_ROWS);
      const stages = writes ? pipeline : [...pipeline, { $limit: most }];
      const cursor = collection.aggregate(stages, withComment(options));
      state.cursor = cursor;
      const docs = await cursor.toArray();
      return toTable(docs.slice(0, most));
    }
    case 'countDocuments':
    case 'count':
      plainChain();
      return oneRow({ count: await collection.countDocuments(asObject(args[0], `${method}() filter`), withComment(asObject(args[1], 'options'))) });
    case 'estimatedDocumentCount':
      plainChain();
      return oneRow({ count: await collection.estimatedDocumentCount(withComment({})) });
    case 'distinct': {
      plainChain();
      const field = String(args[0] || '');
      if (!field) throw new ShellSyntaxError('distinct() needs a field name');
      const values = await collection.distinct(field, asObject(args[1], 'distinct() filter'), withComment({}));
      return toTable(values.slice(0, Math.min(cap || MAX_ROWS, MAX_ROWS)).map((value) => ({ [field]: value })));
    }
    case 'insertOne':
      plainChain();
      return writeResult(await collection.insertOne(asObject(args[0], 'insertOne()'), withComment({})));
    case 'insertMany': {
      plainChain();
      if (!Array.isArray(args[0])) throw new ShellSyntaxError('insertMany() needs an array of documents');
      return writeResult(await collection.insertMany(args[0], withComment(asObject(args[1], 'options'))), {
        noIds: args[0].length > 100,
      });
    }
    case 'updateOne':
    case 'updateMany':
    case 'replaceOne': {
      plainChain();
      const filter = asObject(args[0], `${method}() filter`);
      const update = args[1];
      if (update === undefined || update === null || typeof update !== 'object') {
        throw new ShellSyntaxError(`${method}() needs a filter and ${method === 'replaceOne' ? 'a replacement document' : 'an update ({ $set: {...} } or a pipeline)'}`);
      }
      return writeResult(await collection[method](filter, update, withComment(asObject(args[2], 'options'))));
    }
    case 'deleteOne':
    case 'deleteMany':
      plainChain();
      if (args[0] === undefined) throw new ShellSyntaxError(`${method}() needs a filter; {} matches every document`);
      return writeResult(await collection[method](asObject(args[0], `${method}() filter`), withComment(asObject(args[1], 'options'))));
    case 'drop':
      plainChain();
      return oneRow({ ok: 1, dropped: await collection.drop() });
    case 'createIndex':
      plainChain();
      return oneRow({ ok: 1, index: await collection.createIndex(asObject(args[0], 'createIndex() keys'), asObject(args[1], 'options')) });
    case 'getIndexes':
    case 'listIndexes':
    case 'indexes':
      plainChain();
      return toTable(await collection.listIndexes().toArray());
    case 'stats':
      plainChain();
      return toTable(await collection.aggregate([{ $collStats: { storageStats: {}, count: {} } }]).toArray());
    default:
      throw new ShellSyntaxError(`db.${spec.collection}.${method}() is not supported`);
  }
};

const messageOf = (error, conn) => {
  if (!error) return 'Unknown error';
  if (error instanceof ShellSyntaxError) return error.message;
  const text = error.message || String(error);
  const name = error.name || '';
  const code = error.code;
  const reason = error.reason && error.reason.servers ? Array.from(error.reason.servers.values()).map((server) => server && server.error) : [];
  const inner = [error.cause, ...reason].filter(Boolean).map((item) => `${item.message || ''} ${item.code || ''}`).join(' ');
  const all = `${text} ${inner}`;
  if (code === 18 || /Authentication failed/i.test(all)) return `MongoDB refused the sign-in: ${text}`;
  if (/ENOTFOUND|querySrv|queryTxt/i.test(all) && !/ECONNREFUSED/.test(all)) return `The host was not found: ${targetText(conn || {})} (${text})`;
  if (/ECONNREFUSED/.test(all)) {
    return `Nothing answers at ${targetText(conn || {})}. Is MongoDB running, and is this its port (27017 by default)?`;
  }
  if (/MongoServerSelectionError/.test(name) && /timed out|timeout/i.test(text)) {
    return `MongoDB at ${targetText(conn || {})} did not answer in time (${text})`;
  }
  return text;
};

// ----------------------------------------------------- what Studio calls

const validate = async (conn) => {
  const uri = uriOf(conn);
  if (uri) {
    if (!/^mongodb(\+srv)?:\/\/[^/?]+/i.test(uri)) throw new Error('The connection string must start with mongodb:// or mongodb+srv:// and name a host');
  } else {
    const hosts = hostsOf(conn);
    if (!hosts.length) throw new Error('Host is required (or a connection string)');
    if (hosts.some((host) => /^[a-z+]+:\/\//i.test(host) || host.includes('/'))) {
      throw new Error('Enter host names only, without a scheme or a path, or put a full mongodb:// string under Connection string');
    }
    if (conn.port !== undefined && conn.port !== '' && conn.port !== null) {
      const port = Number(conn.port);
      if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Port must be a number between 1 and 65535');
    }
  }
  if (authOf(conn) === 'password') {
    if (!trimmed(conn.username)) throw new Error('User is required');
    if (!conn.password) throw new Error('Password is required');
  }
};

// Connects afresh, so new settings are really tried.
const test = async (conn) => {
  await validate(conn);
  let client = null;
  try {
    client = await clientFor(conn, true);
    const answer = await client.db(databaseOf(conn) || uriDatabase(uriOf(conn)) || 'admin').command({ ping: 1 });
    return Boolean(answer && Number(answer.ok) === 1);
  } catch (error) {
    throw new Error(messageOf(error, conn));
  } finally {
    if (client) client.close().catch(() => {});
  }
};

// Ends the server operations that carry `comment` (killOp on what
// currentOp lists). Best effort: a user without the inprog / killop
// privileges cannot, and then the operation finishes on its own.
const killByComment = async (client, comment) => {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      // eslint-disable-next-line no-await-in-loop
      const answer = await client.db('admin').command({
        currentOp: true,
        $or: [{ 'command.comment': comment }, { 'cursor.originatingCommand.comment': comment }, { 'originatingCommand.comment': comment }],
      });
      const ops = (answer.inprog || []).filter((op) => op.opid !== undefined);
      if (ops.length) {
        // eslint-disable-next-line no-await-in-loop
        await Promise.all(ops.map((op) => client.db('admin').command({ killOp: 1, op: op.opid }).catch(() => {})));
        return ops.length;
      }
    } catch {
      return 0;
    }
    // eslint-disable-next-line no-await-in-loop
    await new Promise((resolve) => setTimeout(resolve, 300));
  }
  return 0;
};

const query = async (conn, studioSql, ctx) => {
  const { text, cap } = studioPaging(studioSql);
  let statements;
  try {
    statements = parseScript(text);
  } catch (error) {
    return { success: false, error: messageOf(error, conn) };
  }
  if (!statements.length) return { success: true, data: [], fields: [], rowCount: 0 };
  const state = {
    db: databaseOf(conn) || uriDatabase(uriOf(conn)) || '',
    cap,
    comment: `rosetta-studio-${crypto.randomUUID()}`,
    cursor: null,
  };
  const control = { cancelled: false };
  // Stop answers at once; the server operation is ended with killOp.
  let stop;
  const stopped = new Promise((_resolve, reject) => {
    stop = () => reject(cancelledError());
  });
  stopped.catch(() => {});
  let client = null;
  if (ctx && ctx.onCancelable) {
    ctx.onCancelable(async () => {
      control.cancelled = true;
      stop();
      if (state.cursor) state.cursor.close().catch(() => {});
      if (client) await killByComment(client, state.comment);
    });
  }
  try {
    client = await Promise.race([clientFor(conn, false), stopped]);
    let result = null;
    for (const statement of statements) {
      if (control.cancelled) throw cancelledError();
      // eslint-disable-next-line no-await-in-loop
      result = await Promise.race([runStatement(client, statement, state), stopped]);
    }
    return result;
  } catch (error) {
    return {
      success: false,
      error: control.cancelled || (error && error.cancelled) ? 'Query cancelled' : messageOf(error, conn),
    };
  }
};

const databasesShown = (conn, names) => {
  const only = databaseFilterOf(conn);
  return names.filter((name) => (only.length ? only.includes(name) : !SYSTEM_DATABASES.includes(name)));
};

// The fields of a collection, from a sample of its documents: each field's
// most common BSON type ($type on the server), nullable when some
// documents lack it or hold null. _id first, as the primary key.
const SAMPLE_PIPELINE = [
  { $sample: { size: SAMPLE_SIZE } },
  { $project: { _id: 0, f: { $map: { input: { $objectToArray: '$$ROOT' }, as: 'f', in: { k: '$$f.k', t: { $type: '$$f.v' } } } } } },
];

const sampleColumns = async (collection) => {
  const docs = await collection.aggregate(SAMPLE_PIPELINE, { maxTimeMS: 30000 }).toArray();
  const order = [];
  const stats = new Map();
  docs.forEach((doc) => {
    (doc.f || []).forEach(({ k, t }) => {
      if (!stats.has(k)) {
        stats.set(k, { seen: 0, types: {} });
        if (k === '_id') order.unshift(k);
        else order.push(k);
      }
      const entry = stats.get(k);
      entry.seen += 1;
      entry.types[t] = (entry.types[t] || 0) + 1;
    });
  });
  return order.map((name, index) => {
    const entry = stats.get(name);
    const isKey = name === '_id';
    return {
      name,
      typeName: commonType(entry.types),
      ordinalPosition: index + 1,
      primaryKeySequenceId: isKey ? 1 : 0,
      columnDisplaySize: 0,
      scale: 0,
      precision: 0,
      columnProperties: [],
      autoincrement: false,
      primaryKey: isKey,
      nullable: !isKey && (entry.seen < docs.length || Boolean(entry.types.null)),
      foreignKeys: [],
    };
  });
};

// Runs `fn` over `items`, a few at a time.
const eachLimited = async (items, limit, fn) => {
  const results = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const index = next;
      next += 1;
      // eslint-disable-next-line no-await-in-loop
      results[index] = await fn(items[index]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
};

// The Data tree: each database's collections as tables (views as views),
// with fields inferred from a sample of documents.
const extractSchema = async (conn) => {
  try {
    const client = await clientFor(conn, false);
    let names;
    try {
      names = databasesShown(conn, await listDatabaseNames(client));
    } catch (error) {
      // Without the listDatabases privilege: the connection's own database.
      const own = databaseOf(conn) || uriDatabase(uriOf(conn));
      if (!own) throw error;
      names = [own];
    }
    const own = databaseOf(conn) || uriDatabase(uriOf(conn));
    if (own && !names.includes(own) && !databaseFilterOf(conn).length) names.push(own);
    const collections = [];
    for (const name of names) {
      // eslint-disable-next-line no-await-in-loop
      const items = await client.db(name).listCollections({}, { nameOnly: false, authorizedCollections: true }).toArray();
      items
        .filter((item) => !isSystemCollection(item.name) && item.type !== 'timeseries-bucket')
        .forEach((item) => collections.push({ db: name, name: item.name, type: item.type === 'view' ? 'VIEW' : 'TABLE' }));
    }
    const tables = await eachLimited(collections, 4, async (item) => {
      let columns = [];
      try {
        columns = await sampleColumns(client.db(item.db).collection(item.name));
      } catch {
        // A view whose pipeline fails, or no read access: no fields.
      }
      if (!columns.length) {
        columns = [
          {
            name: '_id',
            typeName: 'objectId',
            ordinalPosition: 1,
            primaryKeySequenceId: 1,
            columnDisplaySize: 0,
            scale: 0,
            precision: 0,
            columnProperties: [],
            autoincrement: false,
            primaryKey: true,
            nullable: false,
            foreignKeys: [],
          },
        ];
      }
      return { name: item.name, type: item.type, schema: item.db, columns };
    });
    return {
      tables: tables.sort((a, b) => a.schema.localeCompare(b.schema) || a.name.localeCompare(b.name)),
    };
  } catch (error) {
    throw new Error(messageOf(error, conn));
  }
};

// The databases, for the form's database picker.
const listDatabases = async (conn) => {
  await validate(conn);
  let client = null;
  try {
    client = await clientFor(conn, true);
    return databasesShown({}, await listDatabaseNames(client)).sort();
  } catch (error) {
    throw new Error(messageOf(error, conn));
  } finally {
    if (client) client.close().catch(() => {});
  }
};

const sameTarget = (a, b) =>
  uriOf(a) === uriOf(b) &&
  JSON.stringify(hostsOf(a).map((host) => host.toLowerCase())) === JSON.stringify(hostsOf(b).map((host) => host.toLowerCase())) &&
  (uriOf(a) ? true : portOf(a) === portOf(b)) &&
  databaseOf(a) === databaseOf(b);

const nameHint = (conn) => databaseOf(conn) || uriDatabase(uriOf(conn)) || hostsOf(conn)[0] || uriHosts(uriOf(conn)).split(/[,:]/)[0] || conn.name;

const agentHint = () =>
  '\n\n## Dialect Specifics\nYou are connected to MongoDB, a document database; queries are NOT SQL. ' +
  'Write mongosh-style commands, one per line or separated by semicolons; the last one\'s result is shown: ' +
  'db.<collection>.find({ <filter> }, { <projection> }).sort({ field: -1 }).skip(n).limit(n), ' +
  'db.<collection>.aggregate([{ $match: {...} }, { $group: { _id: "$field", n: { $sum: 1 } } }, { $sort: { n: -1 } }]), ' +
  'db.<collection>.countDocuments({...}), db.<collection>.distinct("field", {...}), db.getCollectionNames(), show dbs, use <database>, ' +
  'or a JSON command document such as { "listCollections": 1 } (run with db.command). ' +
  'Filters use query operators ($eq, $ne, $gt, $gte, $lt, $lte, $in, $nin, $exists, $regex, $and, $or, $elemMatch); nested fields use dotted paths in quotes ("address.city"). ' +
  'Values are literals only (nothing is evaluated): strings, numbers, true/false/null, /regex/i, ObjectId("..."), ISODate("2026-01-01T00:00:00Z"), NumberLong("..."), NumberDecimal("..."). ' +
  'Joins use $lookup; date parts use $dateToString, $year, $month. Results are flattened: top-level fields are columns, nested documents and arrays are JSON text. ' +
  'Collections are the tables of the Data tree (schema = database); their fields are inferred from a sample of documents, so fields may be missing in some documents. ' +
  'Writes: insertOne, insertMany, updateOne, updateMany, replaceOne, deleteOne, deleteMany, createCollection, drop.';

exports.activate = (api) => {
  // From here on Studio can save, test and query MongoDB connections and
  // show their collections. MongoDB has no dbt adapter and no Rosetta
  // support, so there is no dbt profile and no JDBC URL. Removed again when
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
    dispose: () => {
      closeAll();
    },
    integrations: {},
  });
  // The form's database picker. It answers { ok: true, items } or
  // { ok: false, error }.
  api.ipc.handle('mongodb:list-databases', async (_event, conn) => {
    try {
      return { ok: true, items: await listDatabases(conn || {}) };
    } catch (error) {
      return { ok: false, error: (error && error.message) || String(error) };
    }
  });
  api.log.info('MongoDB connections are available');
};

exports.deactivate = () => closeAll();

// For the extension's own tests.
exports.internals = {
  descriptor,
  validate,
  test,
  query,
  extractSchema,
  listDatabases,
  runStatement,
  resolveSteps,
  studioPaging,
  clientConfig,
  plain,
  toCell,
  bsonType,
  toTable,
  sameTarget,
  nameHint,
  agentHint,
  messageOf,
  killByComment,
  uriDatabase,
  hooks,
  clients,
  closeAll,
  driver,
  SAMPLE_PIPELINE,
};
