'use strict';
// Runs one sync: the source's read feeds the destination's write, and the
// state the destination hands back as committed is saved. Both run in
// Studio's main process and the messages are plain objects.

const { MessageType, StateType, TraceType, StreamStatus, LogLevel, SyncMode, streamKey } = require('./protocol');

// Merges a committed STATE message into the saved state of a connection,
// { streams: { [key]: state }, global?: shared }.
const applyState = (saved, msg) => {
  const out = { streams: { ...((saved && saved.streams) || {}) }, ...(saved && saved.global !== undefined ? { global: saved.global } : {}) };
  if (msg.state.type === StateType.GLOBAL) {
    out.global = msg.state.global.sharedState;
    for (const s of msg.state.global.streamStates || []) out.streams[streamKey(s.streamDescriptor)] = s.streamState;
  } else {
    const key = streamKey(msg.state.stream.streamDescriptor);
    if (msg.state.stream.streamState === null || msg.state.stream.streamState === undefined) delete out.streams[key];
    else out.streams[key] = msg.state.stream.streamState;
  }
  return out;
};

// options:
//   source, sourceConfig, destination, destinationConfig, catalog (configured)
//   state            the saved state, { streams, global }
//   onLog(level, text), onProgress({ stream, read, committed }), onState(state)
//   signal           an AbortSignal to stop the sync
// Resolves to { status: 'succeeded' | 'failed' | 'cancelled', streams, error, state }.
const runSync = async (options) => {
  const { source, sourceConfig, destination, destinationConfig, catalog, signal } = options;
  const onLog = options.onLog || (() => {});
  const onProgress = options.onProgress || (() => {});
  const onState = options.onState || (() => {});
  let state = options.state || { streams: {} };
  const startedAt = Date.now();
  const streams = {};
  const statusOf = (key) => {
    if (!streams[key]) streams[key] = { read: 0, committed: 0, status: 'pending' };
    return streams[key];
  };
  catalog.streams.forEach((s) => statusOf(streamKey(s.stream)));

  // A full refresh stream starts from nothing; only incremental streams get their state.
  const readState = {};
  for (const configured of catalog.streams) {
    const key = streamKey(configured.stream);
    if (configured.syncMode === SyncMode.INCREMENTAL && state.streams && state.streams[key] !== undefined) readState[key] = state.streams[key];
  }

  const sourceErrors = [];
  let lastProgress = 0;
  const progress = (force) => {
    const t = Date.now();
    if (!force && t - lastProgress < 250) return;
    lastProgress = t;
    onProgress(JSON.parse(JSON.stringify(streams)));
  };

  // The source's messages, as the destination sees them. Records, state and
  // stream status go on; logs and errors are taken out here.
  async function* fromSource() {
    for await (const msg of source.read(sourceConfig, catalog, readState, { signal })) {
      if (signal && signal.aborted) throw Object.assign(new Error('The sync was stopped'), { cancelled: true });
      switch (msg.type) {
        case MessageType.RECORD: {
          const s = statusOf(streamKey(msg.record.namespace ? { name: msg.record.stream, namespace: msg.record.namespace } : { name: msg.record.stream }));
          s.read += 1;
          progress(false);
          yield msg;
          break;
        }
        case MessageType.STATE:
          yield msg;
          break;
        case MessageType.LOG:
          onLog(msg.log.level, msg.log.message);
          break;
        case MessageType.TRACE:
          if (msg.trace.type === TraceType.ERROR) {
            const e = msg.trace.error;
            const where = e.streamDescriptor ? `${streamKey(e.streamDescriptor)}: ` : '';
            sourceErrors.push(`${where}${e.message}`);
            onLog(LogLevel.ERROR, `${where}${e.message}`);
          } else if (msg.trace.type === TraceType.STREAM_STATUS) {
            const { streamDescriptor, status } = msg.trace.streamStatus;
            const s = statusOf(streamKey(streamDescriptor));
            s.status = status === StreamStatus.COMPLETE ? 'complete' : status === StreamStatus.INCOMPLETE ? 'incomplete' : 'running';
            progress(true);
            yield msg;
          }
          break;
        default:
          break;
      }
    }
  }

  let error = null;
  try {
    for await (const msg of destination.write(destinationConfig, catalog, fromSource())) {
      if (msg.type === MessageType.STATE) {
        state = applyState(state, msg);
        await onState(state);
      } else if (msg.type === MessageType.LOG) {
        onLog(msg.log.level, msg.log.message);
      } else if (msg.type === 'INLET_SUMMARY') {
        for (const [key, n] of Object.entries(msg.summary.committed)) statusOf(key).committed = n;
      }
    }
  } catch (e) {
    error = e;
    if (e && e.committed) for (const [key, n] of Object.entries(e.committed)) statusOf(key).committed = n;
  }
  progress(true);

  const cancelled = !!(signal && signal.aborted);
  const message = cancelled ? 'The sync was stopped' : error ? (error.alreadyReported && sourceErrors.length ? sourceErrors.join('; ') : error.message) : null;
  if (message && !cancelled && !(error && error.alreadyReported)) onLog(LogLevel.ERROR, message);
  return {
    status: cancelled ? 'cancelled' : error ? 'failed' : 'succeeded',
    error: message,
    streams,
    state,
    durationMs: Date.now() - startedAt,
    recordsRead: Object.values(streams).reduce((n, s) => n + s.read, 0),
    recordsCommitted: Object.values(streams).reduce((n, s) => n + s.committed, 0),
  };
};

module.exports = { runSync, applyState };
