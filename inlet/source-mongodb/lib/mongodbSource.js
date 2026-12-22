'use strict';
// The MongoDB source of Rosetta Inlet: reads the collections of a MongoDB
// database (a self-hosted server or replica set, or MongoDB Atlas) through a
// MongoDB connection saved in dbt Studio. That connection type comes from
// this repository's MongoDB extension (dbt-studio.mongodb), which runs
// mongosh-style commands without evaluating code and returns documents with
// their top-level fields as columns (nested documents and arrays as JSON
// text, ObjectIds as hex, dates as ISO text, 64-bit and decimal numbers as
// exact text).
//
// Each collection is a stream keyed by _id. Its columns are the top-level
// fields found in a sample of documents; a field that appears only outside
// the sample is not read. Full refresh pages by _id; incremental reads past
// the saved cursor (a date, number or text field) up to its maximum at the
// start of the sync.

const SYSTEM_COLLECTIONS = /^system\./;
const MAX_PAGE = 10000; // the MongoDB extension returns at most this many documents per command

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

const js = (value) => JSON.stringify(value);

// A cursor value as a literal of the MongoDB extension's command language.
const literal = (value, kind) => {
  if (kind === 'date') return `ISODate(${js(String(value))})`;
  if (kind === 'objectId') return `ObjectId(${js(String(value))})`;
  if (kind === 'long') return `NumberLong(${js(String(value))})`;
  if (typeof value === 'number') return String(value);
  return js(value);
};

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
  documentationUrl: 'https://github.com/Nuri1977/dbt-studio-extensions/tree/main/inlet/source-mongodb',
  supportsIncremental: true,
  connectionSpecification: {
    type: 'object',
    title: 'MongoDB',
    required: ['connection_id'],
    properties: {
      connection_id: {
        type: 'string',
        title: 'Studio MongoDB connection',
        description: 'A MongoDB connection saved in Studio (needs the MongoDB extension). Its login stays in Studio\'s keystore.',
        'x-inlet-widget': 'studio-connection',
        'x-inlet-connection-types': ['mongodb'],
        order: 0,
      },
      database: { type: 'string', title: 'Database', description: 'Empty for the database the connection names.', order: 1 },
      collections: { type: 'array', title: 'Collections', description: 'Only these collections. Empty for every one.', items: { type: 'string' }, default: [], order: 2 },
      sample_size: { type: 'integer', title: 'Documents sampled for the columns', default: 1000, minimum: 10, maximum: 100000, order: 3 },
      page_size: { type: 'integer', title: 'Documents per query', default: 5000, minimum: 100, maximum: MAX_PAGE, order: 4 },
    },
  },
});

const createMongoDBSource = (inlet) => {
  const { Source, Stream, compareCursor } = inlet.kit;
  const { ConfigError } = inlet.protocol;

  const contextFor = async (config) => {
    if (!config.connection_id) throw new ConfigError('Pick a Studio MongoDB connection');
    const info = await inlet.studio.describe(config.connection_id);
    if (!info) throw new ConfigError('The Studio connection picked for this source no longer exists');
    if (info.type !== 'mongodb') throw new ConfigError(`${info.name} is a ${info.type} connection, not MongoDB`);
    const database = config.database || (info.connection && info.connection.database);
    if (!database) throw new ConfigError(`${info.name} names no database; give one in Database`);
    const run = async (command) => (await inlet.studio.query(config.connection_id, command)).rows;
    // Commands name the database through getSiblingDB, so the source can read another database than the connection's.
    const db = `db.getSiblingDB(${js(database)})`;
    return { run, db, database };
  };

  const listCollections = async (ctx, config) => {
    const rows = await ctx.run(`${ctx.db}.getCollectionNames()`);
    const wanted = (config.collections || []).filter(Boolean);
    return rows.map((r) => r.name).filter((name) => !SYSTEM_COLLECTIONS.test(name) && (!wanted.length || wanted.includes(name)));
  };

  // Field names and their BSON types, from a sample of documents.
  const sampleFields = async (ctx, collection, size) => {
    const rows = await ctx.run(
      `${ctx.db}.getCollection(${js(collection)}).aggregate([{ $sample: { size: ${size} } }, { $project: { f: { $objectToArray: "$$ROOT" } } }, { $unwind: "$f" }, { $group: { _id: "$f.k", t: { $addToSet: { $type: "$f.v" } } } }, { $sort: { _id: 1 } }])`,
    );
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

    get collection() {
      return `${this.ctx.db}.getCollection(${js(this.name)})`;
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
        const filter = keyed && last !== undefined ? `{ _id: { $gt: ${literal(last, idKind)} } }` : '{}';
        // eslint-disable-next-line no-await-in-loop
        const rows = await this.ctx.run(`${this.collection}.find(${filter}).sort({ _id: 1 })${keyed ? '' : `.skip(${skip})`}.limit(${this.pageSize})`);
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
      const lower = from === undefined || from === null ? '' : `$gt: ${literal(from, field.kind)}, `;
      const top = await this.ctx.run(`${this.collection}.find({ ${js(cursorName)}: { $ne: null } }, { ${js(cursorName)}: 1 }).sort({ ${js(cursorName)}: -1 }).limit(1)`);
      if (!top.length) return;
      const upperRaw = top[0][cursorName];
      const upper = parseField(upperRaw, field.kind);
      if (from !== undefined && from !== null && compareCursor(upper, from) <= 0) return;
      const filter = `{ ${js(cursorName)}: { ${lower}$lte: ${literal(upperRaw, field.kind)} } }`;
      let skip = 0;
      let lastValue;
      for (;;) {
        if (signal && signal.aborted) return;
        // eslint-disable-next-line no-await-in-loop
        const rows = await this.ctx.run(`${this.collection}.find(${filter}).sort({ ${js(cursorName)}: 1, _id: 1 }).skip(${skip}).limit(${this.pageSize})`);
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

module.exports = { createMongoDBSource, fieldSchema, literal, parseField, spec };
