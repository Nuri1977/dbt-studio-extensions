'use strict';
// The connector kit: base classes a source connector extends, so that it
// only says what its streams are and how to read records, and the kit does
// the protocol (discover, the read loop, state checkpoints, stream status,
// errors).
//
// A source has streams; a stream reads records, optionally in slices, and
// keeps a cursor for incremental reads, with a checkpoint every N records.
// Written for Inlet from scratch.

const {
  SyncMode,
  DestinationSyncMode,
  StreamStatus,
  FailureType,
  LogLevel,
  message,
  streamDescriptor,
  streamKey,
  toPath,
  toKeyPaths,
  valueAt,
} = require('./protocol');

// Orders two cursor values: numbers and bigints by value, dates and ISO text
// as text (ISO dates sort correctly as text), anything else as text.
// Returns -1, 0 or 1. null/undefined is below everything.
const compareCursor = (a, b) => {
  if (a === b) return 0;
  if (a === null || a === undefined) return b === null || b === undefined ? 0 : -1;
  if (b === null || b === undefined) return 1;
  const numeric = (v) => typeof v === 'number' || typeof v === 'bigint';
  if (numeric(a) && numeric(b)) {
    const x = typeof a === 'bigint' || typeof b === 'bigint' ? BigInt(a) : a;
    const y = typeof a === 'bigint' || typeof b === 'bigint' ? BigInt(b) : b;
    return x < y ? -1 : x > y ? 1 : 0;
  }
  if (a instanceof Date || b instanceof Date) {
    const x = a instanceof Date ? a.getTime() : Date.parse(a);
    const y = b instanceof Date ? b.getTime() : Date.parse(b);
    return x < y ? -1 : x > y ? 1 : 0;
  }
  // Numbers sent as text (DECIMAL, HUGEINT) compare as numbers.
  const numText = /^-?\d+(\.\d+)?$/;
  if (typeof a === 'string' && typeof b === 'string' && numText.test(a) && numText.test(b)) {
    const x = Number(a);
    const y = Number(b);
    if (x !== y) return x < y ? -1 : 1;
  }
  const x = String(a);
  const y = String(b);
  return x < y ? -1 : x > y ? 1 : 0;
};

const maxCursor = (a, b) => (compareCursor(a, b) >= 0 ? a : b);

// Makes a value safe for JSON and for the state file: bigints in the safe
// range become numbers, larger ones text; dates ISO text.
const toJsonValue = (value) => {
  if (typeof value === 'bigint') {
    return value <= BigInt(Number.MAX_SAFE_INTEGER) && value >= BigInt(Number.MIN_SAFE_INTEGER) ? Number(value) : value.toString();
  }
  if (value instanceof Date) return value.toISOString();
  // Bytes as base64 text, not an object of numbered bytes.
  if (Buffer.isBuffer(value) || value instanceof Uint8Array) return Buffer.from(value).toString('base64');
  if (Array.isArray(value)) return value.map(toJsonValue);
  if (value && typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) out[k] = toJsonValue(v);
    return out;
  }
  return value;
};

class Stream {
  // Subclasses set these, or pass them to the constructor.
  constructor(options = {}) {
    this.name = options.name || this.name;
    this.namespace = options.namespace !== undefined ? options.namespace : this.namespace;
    this.primaryKey = options.primaryKey !== undefined ? options.primaryKey : this.primaryKey || null;
    // The cursor the stream offers first; a source-defined cursor cannot be changed by the user.
    this.cursorField = options.cursorField !== undefined ? options.cursorField : this.cursorField || [];
    this.sourceDefinedCursor = options.sourceDefinedCursor !== undefined ? options.sourceDefinedCursor : !!this.sourceDefinedCursor;
    this.jsonSchema = options.jsonSchema || this.jsonSchema || null;
    // Emit a state checkpoint after this many records (incremental streams).
    this.stateCheckpointInterval = options.stateCheckpointInterval || this.stateCheckpointInterval || 1000;
    // When true, records come in cursor order, so a checkpoint in the middle
    // of a slice is safe. When false, state is only emitted at slice ends.
    this.recordsSortedByCursor = options.recordsSortedByCursor !== undefined ? options.recordsSortedByCursor : !!this.recordsSortedByCursor;
    if (options.incremental !== undefined) this.incremental = options.incremental;
  }

  get descriptor() {
    return streamDescriptor(this.name, this.namespace);
  }

  // The JSON Schema of a record. May be async.
  getJsonSchema() {
    if (!this.jsonSchema) throw new Error(`Stream ${this.name} has no JSON schema`);
    return this.jsonSchema;
  }

  // Incremental needs a cursor: one the source defines, or one the user picks
  // from the stream's fields. A stream that cannot be read incrementally sets
  // `incremental: false`.
  supportsIncremental() {
    return this.incremental !== false;
  }

  supportedSyncModes() {
    return this.supportsIncremental() ? [SyncMode.FULL_REFRESH, SyncMode.INCREMENTAL] : [SyncMode.FULL_REFRESH];
  }

  // The stream as discover reports it.
  async asCatalogStream() {
    return {
      name: this.name,
      ...(this.namespace ? { namespace: this.namespace } : {}),
      jsonSchema: await this.getJsonSchema(),
      supportedSyncModes: this.supportedSyncModes(),
      sourceDefinedCursor: this.sourceDefinedCursor,
      defaultCursorField: toPath(this.cursorField),
      sourceDefinedPrimaryKey: toKeyPaths(this.primaryKey),
    };
  }

  // Parts of the stream to read one after the other (a date range, a
  // partition, a page of ids). `null` is one slice: the whole stream.
  // eslint-disable-next-line require-yield, no-unused-vars
  async *streamSlices({ syncMode, cursorField, streamState }) {
    yield null;
  }

  // The records of one slice, as plain objects. Must be overridden.
  // eslint-disable-next-line require-yield, no-unused-vars
  async *readRecords({ syncMode, cursorField, streamSlice, streamState, logger }) {
    throw new Error(`Stream ${this.name} does not implement readRecords`);
  }

  // The state after a record: by default the largest cursor value seen.
  getUpdatedState(currentState, record, cursorField) {
    const pathParts = toPath(cursorField);
    if (!pathParts.length) return currentState;
    const value = toJsonValue(valueAt(record, pathParts));
    if (value === undefined || value === null) return currentState;
    const key = pathParts.join('.');
    const prior = currentState ? currentState[key] : undefined;
    return { ...(currentState || {}), [key]: prior === undefined ? value : maxCursor(prior, value) };
  }

  // The state when a slice ends. A stream whose records are not sorted keeps
  // the largest cursor it saw until the slice ends; by default that is the
  // state the records built.
  // eslint-disable-next-line no-unused-vars
  stateAfterSlice(state, streamSlice) {
    return state;
  }
}

// A source. A connector extends this and gives spec(), checkConnection()
// and streams(); check, discover and read come from here.
class Source {
  constructor(definition = {}) {
    this.type = definition.type || this.type; // unique, like 'source-duckdb'
    this.displayName = definition.displayName || this.displayName || this.type;
    this.icon = definition.icon || this.icon; // an image URL (data: URL)
    this.description = definition.description || this.description || '';
    this.documentationUrl = definition.documentationUrl || this.documentationUrl;
    this.releaseStage = definition.releaseStage || this.releaseStage || 'alpha';
  }

  // { connectionSpecification, supportsIncremental, supportedDestinationSyncModes }
  spec() {
    throw new Error(`${this.type} does not implement spec`);
  }

  // Resolves to [true] or [false, 'reason the user can act on'].
  // eslint-disable-next-line no-unused-vars
  async checkConnection(config, logger) {
    throw new Error(`${this.type} does not implement checkConnection`);
  }

  // The streams the config can read. Must be overridden.
  // eslint-disable-next-line no-unused-vars
  async streams(config) {
    throw new Error(`${this.type} does not implement streams`);
  }

  async check(config, logger = noopLogger) {
    try {
      const [ok, reason] = await this.checkConnection(config, logger);
      return message.connectionStatus(ok ? 'SUCCEEDED' : 'FAILED', ok ? reason : reason || 'The connection check failed');
    } catch (error) {
      return message.connectionStatus('FAILED', error && error.message ? error.message : String(error));
    }
  }

  async discover(config) {
    const streams = await this.streams(config);
    const out = [];
    for (const stream of streams) out.push(await stream.asCatalogStream()); // eslint-disable-line no-await-in-loop
    return { streams: out };
  }

  // Reads the configured streams one after the other. Yields protocol
  // messages: RECORD, STATE (after every checkpoint and at the end of each
  // stream), LOG and TRACE (stream status, errors). A stream that fails is
  // reported and the next stream still runs; read throws at the end when any
  // stream failed, so the sync is marked failed but the good streams count.
  // `state` is { [streamKey]: streamState }.
  async *read(config, configuredCatalog, state = {}, { signal } = {}) {
    const streams = await this.streams(config);
    const byKey = new Map(streams.map((s) => [streamKey(s.descriptor), s]));
    const failures = [];
    for (const configured of configuredCatalog.streams) {
      if (signal && signal.aborted) break;
      const key = streamKey(configured.stream);
      const stream = byKey.get(key);
      const descriptor = streamDescriptor(configured.stream.name, configured.stream.namespace);
      if (!stream) {
        yield message.log(LogLevel.WARN, `Stream ${key} is not in the source any more; skipped`);
        yield message.streamStatus(descriptor, StreamStatus.INCOMPLETE);
        failures.push(key);
        continue;
      }
      yield message.streamStatus(descriptor, StreamStatus.STARTED);
      try {
        yield* this.readStream(stream, configured, state[key], { signal });
        yield message.streamStatus(descriptor, signal && signal.aborted ? StreamStatus.INCOMPLETE : StreamStatus.COMPLETE);
      } catch (error) {
        failures.push(key);
        yield message.traceError(error, error.failureType || FailureType.SYSTEM_ERROR, descriptor);
        yield message.streamStatus(descriptor, StreamStatus.INCOMPLETE);
      }
    }
    if (failures.length) {
      const error = new Error(`${failures.length} stream${failures.length === 1 ? '' : 's'} failed: ${failures.join(', ')}`);
      error.alreadyReported = true;
      throw error;
    }
  }

  async *readStream(stream, configured, streamState, { signal } = {}) {
    // A stream whose columns come from a sample (files, documents) reads its
    // values to match the schema saved in the catalog, which the
    // destination's tables were made from.
    if (typeof stream.useSchema === 'function' && configured.stream) stream.useSchema(configured.stream.jsonSchema);
    const incremental = configured.syncMode === SyncMode.INCREMENTAL;
    const cursorField = stream.sourceDefinedCursor ? toPath(stream.cursorField) : toPath(configured.cursorField);
    const descriptor = stream.descriptor;
    const logs = [];
    const logger = {
      info: (t) => logs.push(message.log(LogLevel.INFO, t)),
      warn: (t) => logs.push(message.log(LogLevel.WARN, t)),
      debug: (t) => logs.push(message.log(LogLevel.DEBUG, t)),
    };
    let current = incremental ? streamState || null : null;
    let count = 0;
    let sinceCheckpoint = 0;
    let running = false;
    yield message.log(
      LogLevel.INFO,
      `Reading ${streamKey(descriptor)} (${incremental ? `incremental on ${cursorField.join('.') || 'the source cursor'}${current ? `, from ${JSON.stringify(current)}` : ''}` : 'full refresh'})`,
    );
    for await (const slice of stream.streamSlices({ syncMode: configured.syncMode, cursorField, streamState: current })) {
      if (signal && signal.aborted) return;
      for await (const raw of stream.readRecords({ syncMode: configured.syncMode, cursorField, streamSlice: slice, streamState: current, logger, signal })) {
        while (logs.length) yield logs.shift();
        if (signal && signal.aborted) return;
        if (!running) {
          running = true;
          yield message.streamStatus(descriptor, StreamStatus.RUNNING);
        }
        const data = toJsonValue(raw);
        yield message.record(stream.name, data, stream.namespace);
        count += 1;
        if (incremental) {
          current = stream.getUpdatedState(current, data, cursorField);
          sinceCheckpoint += 1;
          if (stream.recordsSortedByCursor && sinceCheckpoint >= stream.stateCheckpointInterval) {
            const checkpoint = stream.checkpointState ? stream.checkpointState(current) : current;
            if (checkpoint) yield message.streamState(descriptor, checkpoint);
            sinceCheckpoint = 0;
          }
        }
      }
      while (logs.length) yield logs.shift();
      if (incremental) {
        current = stream.stateAfterSlice(current, slice);
        if (current) yield message.streamState(descriptor, current);
        sinceCheckpoint = 0;
      }
    }
    while (logs.length) yield logs.shift();
    // A full refresh stream has no cursor; its state is cleared.
    if (!incremental) yield message.streamState(descriptor, null);
    yield message.log(LogLevel.INFO, `Read ${count} record${count === 1 ? '' : 's'} from ${streamKey(descriptor)}`);
  }
}

const noopLogger = { info() {}, warn() {}, debug() {} };

// Checks that an object can be registered as a source: it has the four
// protocol calls. A Source subclass has them; a connector may also give a
// plain object with its own spec/check/discover/read.
const assertSource = (source) => {
  const missing = ['spec', 'check', 'discover', 'read'].filter((k) => typeof source[k] !== 'function');
  if (!source.type || !/^[a-z0-9-]+$/.test(source.type)) missing.unshift('type (lowercase letters, digits and dashes)');
  if (missing.length) throw new Error(`An Inlet source needs ${missing.join(', ')}`);
};

const assertDestination = (destination) => {
  const missing = ['spec', 'check', 'write'].filter((k) => typeof destination[k] !== 'function');
  if (!destination.type || !/^[a-z0-9-]+$/.test(destination.type)) missing.unshift('type (lowercase letters, digits and dashes)');
  if (missing.length) throw new Error(`An Inlet destination needs ${missing.join(', ')}`);
};

// A plain tile icon for a connector: a rounded square in the given colour
// with a short label, as an SVG data URL. Connectors use it instead of a
// vendor's logo.
const badgeIcon = (label, color, textColor = '#ffffff') => {
  const safe = String(label).replace(/[^A-Za-z0-9+.#-]/g, '').slice(0, 4);
  const size = safe.length > 3 ? 17 : safe.length > 2 ? 22 : 28;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect x="2" y="2" width="60" height="60" rx="14" fill="${color}"/><text x="32" y="${32 + size * 0.36}" font-family="Helvetica,Arial,sans-serif" font-size="${size}" font-weight="700" text-anchor="middle" fill="${textColor}">${safe}</text></svg>`;
  return `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`;
};

module.exports = {
  badgeIcon,
  Source,
  Stream,
  SyncMode,
  DestinationSyncMode,
  compareCursor,
  maxCursor,
  toJsonValue,
  assertSource,
  assertDestination,
};
