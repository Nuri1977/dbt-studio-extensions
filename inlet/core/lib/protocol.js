'use strict';
// The Inlet protocol: the messages a source and a destination exchange, and
// the catalog that says which streams move and how.
//
// Five calls (spec, check, discover, read, write), four kinds of message
// (RECORD, STATE, LOG, TRACE), and a catalog of streams with the sync mode
// the user picked for each. Written for Inlet from scratch. A message is a
// plain object with camelCase fields, because Inlet connectors run inside
// Rosetta Studio's main process.

const PROTOCOL_VERSION = '1.0.0';

const MessageType = Object.freeze({
  RECORD: 'RECORD',
  STATE: 'STATE',
  LOG: 'LOG',
  SPEC: 'SPEC',
  CONNECTION_STATUS: 'CONNECTION_STATUS',
  CATALOG: 'CATALOG',
  TRACE: 'TRACE',
});

// How a source reads a stream.
const SyncMode = Object.freeze({
  FULL_REFRESH: 'full_refresh', // every record, every sync
  INCREMENTAL: 'incremental', // only records past the saved cursor
});

// How a destination writes a stream.
const DestinationSyncMode = Object.freeze({
  OVERWRITE: 'overwrite', // replace the table at the end of the sync
  APPEND: 'append', // add the records
  APPEND_DEDUP: 'append_dedup', // add, keeping the latest record per primary key
});

// STREAM is the state of one stream; GLOBAL is one state for the whole source
// (a database log position, for example), with the state of each stream
// inside it.
const StateType = Object.freeze({ STREAM: 'STREAM', GLOBAL: 'GLOBAL' });

const LogLevel = Object.freeze({ DEBUG: 'DEBUG', INFO: 'INFO', WARN: 'WARN', ERROR: 'ERROR' });

const TraceType = Object.freeze({ ERROR: 'ERROR', STREAM_STATUS: 'STREAM_STATUS', ESTIMATE: 'ESTIMATE' });

const StreamStatus = Object.freeze({
  STARTED: 'STARTED',
  RUNNING: 'RUNNING',
  COMPLETE: 'COMPLETE',
  INCOMPLETE: 'INCOMPLETE',
});

// Who an error is for: the user can fix a config error; a system error is a
// bug or an outage; a transient error may pass on a retry.
const FailureType = Object.freeze({
  CONFIG_ERROR: 'config_error',
  SYSTEM_ERROR: 'system_error',
  TRANSIENT_ERROR: 'transient_error',
});

const streamDescriptor = (name, namespace) =>
  namespace === undefined || namespace === null || namespace === ''
    ? { name }
    : { name, namespace };

// One key per stream, for maps of state and counts.
const streamKey = (descriptor) => {
  const d = descriptor && descriptor.stream ? descriptor.stream : descriptor;
  return d && d.namespace ? `${d.namespace}.${d.name}` : String(d && d.name);
};

const now = () => Date.now();

const message = {
  record: (stream, data, namespace, emittedAt = now()) => ({
    type: MessageType.RECORD,
    record: { stream, ...(namespace ? { namespace } : {}), data, emittedAt },
  }),
  streamState: (descriptor, streamState) => ({
    type: MessageType.STATE,
    state: { type: StateType.STREAM, stream: { streamDescriptor: descriptor, streamState } },
  }),
  globalState: (sharedState, streamStates) => ({
    type: MessageType.STATE,
    state: {
      type: StateType.GLOBAL,
      global: {
        sharedState,
        streamStates: streamStates.map(({ streamDescriptor: d, streamState }) => ({ streamDescriptor: d, streamState })),
      },
    },
  }),
  log: (level, text) => ({ type: MessageType.LOG, log: { level, message: String(text) } }),
  spec: (specification) => ({ type: MessageType.SPEC, spec: specification }),
  connectionStatus: (status, text) => ({
    type: MessageType.CONNECTION_STATUS,
    connectionStatus: { status, ...(text ? { message: String(text) } : {}) },
  }),
  catalog: (streams) => ({ type: MessageType.CATALOG, catalog: { streams } }),
  traceError: (error, failureType = FailureType.SYSTEM_ERROR, descriptor) => ({
    type: MessageType.TRACE,
    trace: {
      type: TraceType.ERROR,
      emittedAt: now(),
      error: {
        message: error && error.message ? error.message : String(error),
        internalMessage: error && error.stack ? String(error.stack) : undefined,
        failureType,
        ...(descriptor ? { streamDescriptor: descriptor } : {}),
      },
    },
  }),
  streamStatus: (descriptor, status) => ({
    type: MessageType.TRACE,
    trace: { type: TraceType.STREAM_STATUS, emittedAt: now(), streamStatus: { streamDescriptor: descriptor, status } },
  }),
  estimate: (descriptor, rowEstimate) => ({
    type: MessageType.TRACE,
    trace: { type: TraceType.ESTIMATE, emittedAt: now(), estimate: { ...descriptor, rowEstimate } },
  }),
};

// An error a connector throws when the user's config is wrong (a missing
// file, a bad password). The runner reports it as a config error.
class ConfigError extends Error {
  constructor(text) {
    super(text);
    this.name = 'ConfigError';
    this.failureType = FailureType.CONFIG_ERROR;
  }
}

// A stream as discover describes it.
//   name, namespace       where it is in the source (table and schema)
//   jsonSchema            its columns as JSON Schema
//   supportedSyncModes    full_refresh and/or incremental
//   sourceDefinedCursor   true when the source picks the cursor itself
//   defaultCursorField    the cursor to offer first, as a path (['updated_at'])
//   sourceDefinedPrimaryKey  the key the source knows, as paths ([['id']])
const validateStream = (stream, where = 'stream') => {
  const problems = [];
  if (!stream || typeof stream !== 'object') return [`${where} is not an object`];
  if (!stream.name || typeof stream.name !== 'string') problems.push(`${where} has no name`);
  if (!stream.jsonSchema || typeof stream.jsonSchema !== 'object') problems.push(`${where} has no jsonSchema`);
  const modes = stream.supportedSyncModes;
  if (!Array.isArray(modes) || modes.length === 0) problems.push(`${where} has no supportedSyncModes`);
  else modes.filter((m) => !Object.values(SyncMode).includes(m)).forEach((m) => problems.push(`${where} has an unknown sync mode ${m}`));
  return problems;
};

// Normalizes a field path: 'a' -> ['a'], ['a','b'] stays.
const toPath = (field) => (Array.isArray(field) ? field.map(String) : field === undefined || field === null || field === '' ? [] : [String(field)]);

// Normalizes a primary key to a list of paths: 'id' -> [['id']],
// ['a','b'] -> [['a'],['b']], [['a'],['b']] stays.
const toKeyPaths = (key) => {
  if (key === undefined || key === null || key === '') return [];
  if (typeof key === 'string') return [[key]];
  if (Array.isArray(key)) return key.map((part) => (Array.isArray(part) ? part.map(String) : [String(part)]));
  return [];
};

const valueAt = (data, pathParts) => {
  let value = data;
  for (const part of pathParts) {
    if (value === null || value === undefined) return undefined;
    value = value[part];
  }
  return value;
};

// Checks a configured catalog against the discovered streams of the source.
// Returns a list of problems; empty means it can be run.
const validateConfiguredCatalog = (configured, discovered) => {
  const problems = [];
  if (!configured || !Array.isArray(configured.streams)) return ['the configured catalog has no streams'];
  if (configured.streams.length === 0) problems.push('no stream is selected');
  const known = new Map((discovered ? discovered.streams : []).map((s) => [streamKey(s), s]));
  const seen = new Set();
  configured.streams.forEach((entry, index) => {
    const where = `stream ${entry && entry.stream ? streamKey(entry.stream) : index}`;
    if (!entry || !entry.stream) {
      problems.push(`${where} has no stream`);
      return;
    }
    const key = streamKey(entry.stream);
    if (seen.has(key)) problems.push(`${where} is selected twice`);
    seen.add(key);
    const source = discovered ? known.get(key) : entry.stream;
    if (!source) {
      problems.push(`${where} is no longer in the source`);
      return;
    }
    if (!Object.values(SyncMode).includes(entry.syncMode)) problems.push(`${where} has no sync mode`);
    else if (!source.supportedSyncModes.includes(entry.syncMode)) problems.push(`${where} does not support ${entry.syncMode}`);
    if (!Object.values(DestinationSyncMode).includes(entry.destinationSyncMode)) problems.push(`${where} has no destination sync mode`);
    if (entry.syncMode === SyncMode.INCREMENTAL && !source.sourceDefinedCursor && toPath(entry.cursorField).length === 0) {
      problems.push(`${where} is incremental but has no cursor field`);
    }
    if (entry.destinationSyncMode === DestinationSyncMode.APPEND_DEDUP && toKeyPaths(entry.primaryKey || source.sourceDefinedPrimaryKey).length === 0) {
      problems.push(`${where} keeps the latest record per key but has no primary key`);
    }
  });
  return problems;
};

// A configured catalog with every stream selected, the way the UI starts:
// incremental where the stream has a cursor, full refresh with overwrite
// otherwise; dedup where there is a primary key.
const defaultConfiguredCatalog = (catalog) => ({
  streams: catalog.streams.map((stream) => {
    const pk = toKeyPaths(stream.sourceDefinedPrimaryKey);
    const cursor = stream.sourceDefinedCursor ? toPath(stream.defaultCursorField) : toPath(stream.defaultCursorField);
    const incremental = stream.supportedSyncModes.includes(SyncMode.INCREMENTAL) && cursor.length > 0;
    return {
      stream,
      syncMode: incremental ? SyncMode.INCREMENTAL : SyncMode.FULL_REFRESH,
      destinationSyncMode: incremental ? (pk.length ? DestinationSyncMode.APPEND_DEDUP : DestinationSyncMode.APPEND) : DestinationSyncMode.OVERWRITE,
      cursorField: cursor,
      primaryKey: pk,
    };
  }),
});

module.exports = {
  PROTOCOL_VERSION,
  MessageType,
  SyncMode,
  DestinationSyncMode,
  StateType,
  LogLevel,
  TraceType,
  StreamStatus,
  FailureType,
  ConfigError,
  message,
  streamDescriptor,
  streamKey,
  toPath,
  toKeyPaths,
  valueAt,
  validateStream,
  validateConfiguredCatalog,
  defaultConfiguredCatalog,
};
