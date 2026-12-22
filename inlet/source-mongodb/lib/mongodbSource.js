'use strict';
// The MongoDB source of Rosetta Inlet: reads the collections of a MongoDB
// database (a self-hosted server or replica set, or MongoDB Atlas) with its
// own driver (mongodb, bundled in vendor/mongodb.js), so it needs no Studio
// connection and no other extension. Documents are read with their
// top-level fields as columns (nested documents and arrays as JSON,
// ObjectIds as hex, dates as ISO text, 64-bit and decimal numbers exactly).
//
// Each collection is a stream keyed by _id. Its columns are the top-level
// fields found in a sample of documents; a field that appears only outside
// the sample is not read. Full refresh pages by _id; incremental reads past
// the saved cursor (a date, number or text field) up to its maximum at the
// start of the sync.

const SYSTEM_COLLECTIONS = /^system\./;
const MAX_PAGE = 10000; // documents per query at most

// The BSON types a sample saw for a field, as $type names them, to JSON Schema.
const fieldSchema = (types) => {
  const set = new Set(types.filter((t) => t !== 'null' && t !== 'missing'));
  if (set.size === 0) return { schema: { type: ['null', 'string'] }, kind: 'string' };
  if ([...set].every((t) => t === 'int' || t === 'long')) return { schema: { type: ['null', 'integer'] }, kind: set.has('long') ? 'long' : 'int' };
  if ([...set].every((t) => ['int', 'long', 'double', 'decimal'].includes(t))) return { schema: { type: ['null', 'number'] }, kind: 'number' };
  if (set.size === 1 && set.has('bool')) return { schema: { type: ['null', 'boolean'] }, kind: 'bool' };
  if (set.size === 1 && set.has('date')) return { schema: { type: ['null', 'string'], format: 'date-time', 'x-inlet-type': 'timestamp_with_timezone' }, kind: 'date' };
  if (set.size === 1 && set.has('objectId')) return { schema: { type: ['null', 'string'] }, kind: 'objectId' };
  if (set.size === 1 && set.has('string')) return { schema: { type: ['null', 'string'] }, kind: 'string' };
  if ([...set].every((t) => t === 'object')) return { schema: { type: ['null', 'object'] }, kind: 'json' };
  if ([...set].every((t) => t === 'array')) return { schema: { type: ['null', 'array'] }, kind: 'json' };
  // Mixed types: kept as JSON so nothing is lost.
  return { schema: { 'x-inlet-type': 'json' }, kind: 'mixed' };
};


// The driver's BSON types (from the bundled driver).
const bson = () => require('../vendor/mongodb.js'); // eslint-disable-line global-require

// A cursor value as the BSON value a query compares with.
const literal = (value, kind) => {
  const { ObjectId, Long } = bson();
  if (kind === 'date') return new Date(String(value));
  if (kind === 'objectId') return new ObjectId(String(value));
  if (kind === 'long') return Long.fromString(String(value));
  return value;
};

// A value read from MongoDB as plain JSON: ObjectIds as hex, dates as ISO
// text, 64-bit and decimal numbers as exact text, binary as base64.
const plain = (value) => {
  const { ObjectId, Long, Decimal128, Binary, Timestamp } = bson();
  if (value === null || value === undefined) return null;
  if (typeof value === 'bigint') return value.toString();
  if (typeof value === 'number') return Number.isFinite(value) ? value : String(value);
  if (typeof value !== 'object') return value;
  if (value instanceof ObjectId) return value.toHexString();
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? String(value) : value.toISOString();
  if (value instanceof Timestamp) return `Timestamp(${value.t}, ${value.i})`;
  if (value instanceof Long || value instanceof Decimal128) return value.toString();
  if (value instanceof Binary) return value.toString('base64');
  if (value._bsontype === 'Int32' || value._bsontype === 'Double') return value.valueOf();
  if (value instanceof RegExp) return String(value);
  if (Buffer.isBuffer(value)) return value.toString('base64');
  if (Array.isArray(value)) return value.map(plain);
  if (value._bsontype) return String(value);
  return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, plain(v)]));
};

// A top-level field as a cell: nested documents and arrays as JSON text,
// which parseField reads back.
const toCell = (value) => {
  const result = plain(value);
  return result !== null && typeof result === 'object' ? JSON.stringify(result) : result;
};
const toRow = (doc) => Object.fromEntries(Object.entries(doc).map(([k, v]) => [k, toCell(v)]));

const parseField = (value, kind) => {
  if (value === null || value === undefined) return null;
  if ((kind === 'json' || kind === 'mixed') && typeof value === 'string' && /^[[{]/.test(value)) {
    try {
      return JSON.parse(value);
    } catch (error) {
      return value;
    }
  }
  if ((kind === 'long' || kind === 'number' || kind === 'int') && typeof value === 'string' && /^-?\d+(\.\d+)?$/.test(value)) {
    const n = Number(value);
    return Number.isSafeInteger(n) || !/^-?\d+$/.test(value) ? n : value;
  }
  return value;
};

const spec = () => ({
  documentationUrl: 'https://github.com/Nuri1977/rosetta-studio-extensions/tree/main/inlet/source-mongodb',
  supportsIncremental: true,
  connectionSpecification: {
    type: 'object',
    title: 'MongoDB',
    required: ['connection_string'],
    properties: {
      connection_string: {
        type: 'string',
        title: 'Connection string',
        description: 'mongodb:// or mongodb+srv:// (Atlas: Connect → Drivers), with the user and password in it.',
        examples: ['mongodb+srv://user:password@cluster0.example.mongodb.net/shop'],
        secret: true,
        order: 0,
      },
      database: { type: 'string', title: 'Database', description: 'Empty for the database the connection string names.', order: 1 },
      collections: { type: 'array', title: 'Collections', description: 'Only these collections. Empty for every one.', items: { type: 'string' }, default: [], order: 2 },
      sample_size: { type: 'integer', title: 'Documents sampled for the columns', default: 1000, minimum: 10, maximum: 100000, order: 3 },
      page_size: { type: 'integer', title: 'Documents per query', default: 5000, minimum: 100, maximum: MAX_PAGE, order: 4 },
    },
  },
});

const createMongoDBSource = (inlet) => {
  const { Source, Stream, compareCursor } = inlet.kit;
  const { ConfigError } = inlet.protocol;

  // One client per connection string, closed after a short idle time.
  const clients = new Map();
  const clientFor = async (uri) => {
    let entry = clients.get(uri);
    if (!entry) {
      const { MongoClient } = bson();
      const client = new MongoClient(uri, { appName: 'Rosetta Inlet', serverSelectionTimeoutMS: 15000 });
      entry = { client: client.connect().then(() => client), timer: null };
      clients.set(uri, entry);
      entry.client.catch(() => clients.delete(uri));
    }
    clearTimeout(entry.timer);
    entry.timer = setTimeout(() => {
      clients.delete(uri);
      entry.client.then((c) => c.close()).catch(() => {});
    }, 30000);
    if (entry.timer.unref) entry.timer.unref();
    return entry.client;
  };

  const contextFor = async (config) => {
    const uri = String(config.connection_string || '').trim();
    if (!/^mongodb(\+srv)?:\/\//.test(uri)) throw new ConfigError('The connection string starts with mongodb:// or mongodb+srv://');
    let named = '';
    try {
      named = decodeURIComponent(new URL(uri.replace(/^mongodb(\+srv)?:/, 'http:')).pathname.replace(/^\//, ''));
    } catch (error) {
      throw new ConfigError('The connection string is not a valid mongodb:// address');
    }
    const database = config.database || named;
    if (!database) throw new ConfigError('The connection string names no database; give one in Database');
    const client = await clientFor(uri);
    const db = client.db(database);
    // Reads go through these, as rows of top-level fields.
    const find = async (collection, filter, { sort, skip, limit, projection } = {}) => {
      let cursor = db.collection(collection).find(filter, projection ? { projection } : {});
      if (sort) cursor = cursor.sort(sort);
      if (skip) cursor = cursor.skip(skip);
      if (limit) cursor = cursor.limit(limit);
      return (await cursor.toArray()).map(toRow);
    };
    return { db, find, database };
  };

  const listCollections = async (ctx, config) => {
    const rows = await ctx.db.listCollections({}, { nameOnly: true }).toArray();
    const wanted = (config.collections || []).filter(Boolean);
    return rows.map((r) => r.name).filter((name) => !SYSTEM_COLLECTIONS.test(name) && (!wanted.length || wanted.includes(name))).sort();
  };

  // Field names and their BSON types, from a sample of documents.
  const sampleFields = async (ctx, collection, size) => {
    const rows = await ctx.db.collection(collection).aggregate([{ $sample: { size } }, { $project: { f: { $objectToArray: '$$ROOT' } } }, { $unwind: '$f' }, { $group: { _id: '$f.k', t: { $addToSet: { $type: '$f.v' } } } }, { $sort: { _id: 1 } }]).toArray();
    const fields = rows.map((r) => {
      const types = typeof r.t === 'string' ? JSON.parse(r.t) : r.t || [];
      return { name: String(r._id), types, ...fieldSchema(types) };
    });
    // _id first.
    fields.sort((a, b) => (a.name === '_id' ? -1 : b.name === '_id' ? 1 : a.name.localeCompare(b.name)));
    if (!fields.some((f) => f.name === '_id')) fields.unshift({ name: '_id', types: ['objectId'], ...fieldSchema(['objectId']) });
    return fields;
  };

  class CollectionStream extends Stream {
    constructor(ctx, collection, fields, pageSize) {
      super({
        name: collection,
        namespace: ctx.database,
        primaryKey: [['_id']],
        jsonSchema: { type: 'object', properties: Object.fromEntries(fields.map((f) => [f.name, f.schema])) },
        recordsSortedByCursor: true,
      });
      this.ctx = ctx;
      this.fields = fields;
      this.pageSize = Math.min(pageSize || 5000, MAX_PAGE);
      const likely = fields.find((f) => /^(updated_?at|modified_?at|last_?modified|updated|_?updated_at)$/i.test(f.name) && ['date', 'int', 'long', 'number', 'string'].includes(f.kind));
      if (likely) this.cursorField = [likely.name];
    }

    parse(row) {
      const out = {};
      for (const f of this.fields) out[f.name] = parseField(row[f.name], f.kind);
      return out;
    }

    async *readRecords({ syncMode, cursorField, streamState, signal }) {
      if (syncMode === 'incremental') yield* this.readIncremental(cursorField[0], streamState, signal);
      else yield* this.readFull(signal);
    }

    async *readFull(signal) {
      const idKind = (this.fields.find((f) => f.name === '_id') || {}).kind;
      let last;
      let skip = 0;
      for (;;) {
        if (signal && signal.aborted) return;
        // ObjectId and number keys page by the last key seen; other keys by skip.
        const keyed = ['objectId', 'int', 'long', 'string'].includes(idKind);
        const filter = keyed && last !== undefined ? { _id: { $gt: literal(last, idKind) } } : {};
        // eslint-disable-next-line no-await-in-loop
        const rows = await this.ctx.find(this.name, filter, { sort: { _id: 1 }, skip: keyed ? 0 : skip, limit: this.pageSize });
        for (const row of rows) yield this.parse(row);
        if (rows.length < this.pageSize) return;
        last = rows[rows.length - 1]._id;
        skip += rows.length;
      }
    }

    async *readIncremental(cursorName, streamState, signal) {
      const field = this.fields.find((f) => f.name === cursorName);
      if (!field) throw new Error(`Collection ${this.name} has no field ${cursorName} for the cursor`);
      this.activeCursor = cursorName;
      this.safeCursor = undefined;
      const from = streamState ? streamState[cursorName] : undefined;
      const lower = from === undefined || from === null ? {} : { $gt: literal(from, field.kind) };
      const top = await this.ctx.find(this.name, { [cursorName]: { $ne: null } }, { projection: { [cursorName]: 1 }, sort: { [cursorName]: -1 }, limit: 1 });
      if (!top.length) return;
      const upperRaw = top[0][cursorName];
      const upper = parseField(upperRaw, field.kind);
      if (from !== undefined && from !== null && compareCursor(upper, from) <= 0) return;
      const filter = { [cursorName]: { ...lower, $lte: literal(upperRaw, field.kind) } };
      let skip = 0;
      let lastValue;
      for (;;) {
        if (signal && signal.aborted) return;
        // eslint-disable-next-line no-await-in-loop
        const rows = await this.ctx.find(this.name, filter, { sort: { [cursorName]: 1, _id: 1 }, skip, limit: this.pageSize });
        for (const row of rows) {
          const record = this.parse(row);
          const value = record[cursorName];
          if (lastValue !== undefined && value !== lastValue) this.safeCursor = lastValue;
          lastValue = value;
          yield record;
        }
        if (rows.length < this.pageSize) break;
        skip += rows.length;
      }
      this.safeCursor = upper;
    }

    checkpointState(state) {
      if (this.safeCursor === undefined || !this.activeCursor) return null;
      return { ...(state || {}), [this.activeCursor]: this.safeCursor };
    }
  }

  class MongoDBSource extends Source {
    constructor() {
      super({ type: 'source-mongodb', displayName: 'MongoDB', description: 'Reads the collections of a MongoDB database.', icon: inlet.kit.badgeIcon('MDB', '#13AA52'), releaseStage: 'alpha' });
    }

    spec() {
      return spec();
    }

    async checkConnection(config) {
      try {
        const ctx = await contextFor(config);
        const names = await listCollections(ctx, config);
        return [true, `${names.length} collection${names.length === 1 ? '' : 's'} in ${ctx.database}`];
      } catch (error) {
        return [false, error.message];
      }
    }

    async streams(config) {
      const ctx = await contextFor(config);
      const names = await listCollections(ctx, config);
      const streams = [];
      for (const name of names) {
        const fields = await sampleFields(ctx, name, config.sample_size || 1000); // eslint-disable-line no-await-in-loop
        streams.push(new CollectionStream(ctx, name, fields, config.page_size));
      }
      return streams;
    }
  }

  return new MongoDBSource();
};

module.exports = { createMongoDBSource, fieldSchema, literal, parseField, plain, toCell, spec };
