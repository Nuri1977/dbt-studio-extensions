'use strict';
// Unit tests of the Inlet core. No database: sources and destinations here
// are in memory, and SQL is checked as text.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');

const protocol = require('../lib/protocol');
const specTools = require('../lib/spec');
const { Source, Stream, compareCursor, toJsonValue } = require('../lib/kit');
const { SqlTableStream } = require('../lib/sql');
const { runSync, applyState } = require('../lib/runner');
const { literal, FAMILIES, columnKind, familyFor } = require('../lib/dialects');
const { createStudioConnectionDestination } = require('../lib/destination');
const { createStore } = require('../lib/store');
const core = require('../main');
const { fakeApi } = require('./support/studio');

// ---------------------------------------------------------------- protocol

test('a configured catalog is checked against the streams', () => {
  const stream = { name: 'users', jsonSchema: { type: 'object', properties: {} }, supportedSyncModes: ['full_refresh'], sourceDefinedPrimaryKey: [] };
  const catalog = { streams: [stream] };
  assert.deepEqual(protocol.validateConfiguredCatalog({ streams: [{ stream, syncMode: 'full_refresh', destinationSyncMode: 'overwrite' }] }, catalog), []);
  const problems = protocol.validateConfiguredCatalog({ streams: [{ stream, syncMode: 'incremental', destinationSyncMode: 'append_dedup' }] }, catalog);
  assert.match(problems.join('\n'), /does not support incremental/);
  assert.match(problems.join('\n'), /no primary key/);
  assert.deepEqual(protocol.validateConfiguredCatalog({ streams: [] }, catalog), ['no stream is selected']);
});

test('the default configured catalog picks incremental where there is a cursor', () => {
  const catalog = {
    streams: [
      { name: 'a', jsonSchema: {}, supportedSyncModes: ['full_refresh', 'incremental'], defaultCursorField: ['updated'], sourceDefinedPrimaryKey: [['id']] },
      { name: 'b', jsonSchema: {}, supportedSyncModes: ['full_refresh', 'incremental'], defaultCursorField: [], sourceDefinedPrimaryKey: [] },
    ],
  };
  const out = protocol.defaultConfiguredCatalog(catalog);
  assert.equal(out.streams[0].syncMode, 'incremental');
  assert.equal(out.streams[0].destinationSyncMode, 'append_dedup');
  assert.equal(out.streams[1].syncMode, 'full_refresh');
  assert.equal(out.streams[1].destinationSyncMode, 'overwrite');
});

test('stream keys and key paths', () => {
  assert.equal(protocol.streamKey({ name: 't', namespace: 's' }), 's.t');
  assert.equal(protocol.streamKey({ stream: { name: 't' } }), 't');
  assert.deepEqual(protocol.toKeyPaths('id'), [['id']]);
  assert.deepEqual(protocol.toKeyPaths(['a', 'b']), [['a'], ['b']]);
  assert.deepEqual(protocol.toKeyPaths([['a', 'x']]), [['a', 'x']]);
});

// -------------------------------------------------------------------- spec

const SPEC = {
  type: 'object',
  required: ['host'],
  properties: {
    host: { type: 'string' },
    port: { type: 'integer', default: 5432, minimum: 1 },
    password: { type: 'string', secret: true },
    auth: {
      type: 'object',
      oneOf: [
        { title: 'None', properties: { method: { type: 'string', const: 'none' } } },
        { title: 'Key', required: ['key'], properties: { method: { type: 'string', const: 'key' }, key: { type: 'string', secret: true } } },
      ],
    },
  },
};

test('defaults, validation and oneOf', () => {
  assert.deepEqual(specTools.applyDefaults(SPEC, { host: 'h' }), { host: 'h', port: 5432 });
  assert.deepEqual(specTools.validate(SPEC, { port: 0 }), ['host is required', 'port must be at least 1']);
  assert.deepEqual(specTools.validate(SPEC, { host: 'h', port: 'x' }), ['port must be a whole number']);
  assert.deepEqual(specTools.validate(SPEC, { host: 'h', auth: { method: 'key' } }), ['auth.key is required']);
  assert.deepEqual(specTools.validate(SPEC, { host: 'h', auth: { method: 'none' } }), []);
});

test('secrets are split out, masked and put back', async () => {
  const config = { host: 'h', password: 'p@ss', auth: { method: 'key', key: 'k1' } };
  const { config: saved, secrets } = specTools.splitSecrets(SPEC, config);
  assert.equal(saved.password, specTools.SECRET_PLACEHOLDER);
  assert.equal(saved.auth.key, specTools.SECRET_PLACEHOLDER);
  assert.deepEqual(secrets, [{ path: 'password', value: 'p@ss' }, { path: 'auth.key', value: 'k1' }]);
  const store = Object.fromEntries(secrets.map((s) => [s.path, s.value]));
  assert.deepEqual(await specTools.restoreSecrets(SPEC, saved, async (p) => store[p]), config);
  // An untouched placeholder is not a new secret.
  assert.deepEqual(specTools.splitSecrets(SPEC, saved).secrets, []);
  assert.equal(specTools.maskSecrets(SPEC, config).password, specTools.SECRET_PLACEHOLDER);
});

// --------------------------------------------------------------------- kit

test('cursors compare as numbers, bigints, numeric text and dates', () => {
  assert.equal(compareCursor(2, 10), -1);
  assert.equal(compareCursor(10n, 9), 1);
  assert.equal(compareCursor('10.5', '9'), 1);
  assert.equal(compareCursor('2026-03-01 10:00:00', '2026-02-28 23:00:00'), 1);
  assert.equal(compareCursor(null, 1), -1);
  assert.deepEqual(toJsonValue({ a: 5n, b: 2n ** 70n, c: [new Date(0)] }), { a: 5, b: '1180591620717411303424', c: ['1970-01-01T00:00:00.000Z'] });
});

class ArrayStream extends Stream {
  constructor(name, rows, options) {
    super({ name, jsonSchema: { type: 'object', properties: { id: { type: 'integer' }, v: { type: 'integer' } } }, primaryKey: 'id', cursorField: ['v'], ...options });
    this.rows = rows;
  }

  async *readRecords({ streamState, cursorField }) {
    const from = streamState ? streamState[cursorField[0]] : undefined;
    for (const row of this.rows) if (from === undefined || row[cursorField[0]] > from) yield row;
  }
}

class ArraySource extends Source {
  constructor(streams) {
    super({ type: 'source-array', displayName: 'Array' });
    this.list = streams;
  }

  spec() {
    return { connectionSpecification: { type: 'object', properties: {} } };
  }

  async checkConnection() {
    return [true];
  }

  async streams() {
    return this.list;
  }
}

const collect = async (iterable) => {
  const out = [];
  for await (const m of iterable) out.push(m);
  return out;
};

test('read: records, stream status and state at the end of an incremental stream', async () => {
  const source = new ArraySource([new ArrayStream('t', [{ id: 1, v: 5 }, { id: 2, v: 7 }, { id: 3, v: 6 }])]);
  const catalog = await source.discover({});
  assert.deepEqual(catalog.streams[0].supportedSyncModes, ['full_refresh', 'incremental']);
  const configured = { streams: [{ stream: catalog.streams[0], syncMode: 'incremental', destinationSyncMode: 'append', cursorField: ['v'] }] };
  const messages = await collect(source.read({}, configured, {}));
  const records = messages.filter((m) => m.type === 'RECORD');
  assert.equal(records.length, 3);
  const states = messages.filter((m) => m.type === 'STATE');
  assert.deepEqual(states.at(-1).state.stream.streamState, { v: 7 }, 'unsorted records: state only at the slice end, with the maximum');
  const statuses = messages.filter((m) => m.type === 'TRACE').map((m) => m.trace.streamStatus.status);
  assert.deepEqual(statuses, ['STARTED', 'RUNNING', 'COMPLETE']);
  // From the saved state only newer records come.
  const again = await collect(source.read({}, configured, { t: { v: 6 } }));
  assert.deepEqual(again.filter((m) => m.type === 'RECORD').map((m) => m.record.data.id), [2]);
});

test('read: a failing stream is reported and the others still run', async () => {
  class Broken extends ArrayStream {
    // eslint-disable-next-line require-yield
    async *readRecords() {
      throw new protocol.ConfigError('the table is gone');
    }
  }
  const source = new ArraySource([new Broken('bad', []), new ArrayStream('good', [{ id: 1, v: 1 }])]);
  const catalog = await source.discover({});
  const configured = { streams: catalog.streams.map((stream) => ({ stream, syncMode: 'full_refresh', destinationSyncMode: 'overwrite' })) };
  const messages = [];
  await assert.rejects(async () => {
    for await (const m of source.read({}, configured, {})) messages.push(m);
  }, /1 stream failed: bad/);
  const error = messages.find((m) => m.type === 'TRACE' && m.trace.type === 'ERROR');
  assert.equal(error.trace.error.failureType, 'config_error');
  assert.equal(messages.filter((m) => m.type === 'RECORD').length, 1);
});

// --------------------------------------------------------------------- sql

const fakeTable = (rows) => ({
  name: 'events',
  namespace: 'app',
  columns: [
    { name: 'id', type: 'INTEGER' },
    { name: 'at', type: 'INTEGER' },
  ],
  primaryKey: ['id'],
  rows,
});

// A tiny SQL engine for the statements SqlTableStream writes.
const fakeDialect = (table, pageSize, log) => ({
  pageSize,
  quote: (n) => `"${n}"`,
  literal: (v) => String(v),
  query: async (sql) => {
    log.push(sql);
    const gt = /"at" > (\d+)/.exec(sql);
    const le = /"at" <= (\d+)/.exec(sql);
    let rows = table.rows.filter((r) => (!gt || r.at > Number(gt[1])) && (!le || r.at <= Number(le[1])));
    if (/max_cursor/.test(sql)) return rows.length ? [{ max_cursor: Math.max(...rows.map((r) => r.at)) }] : [];
    rows = [...rows].sort((a, b) => (/ORDER BY "at"/.test(sql) ? a.at - b.at || a.id - b.id : a.id - b.id));
    const limit = Number(/LIMIT (\d+)/.exec(sql)[1]);
    const offset = Number(/OFFSET (\d+)/.exec(sql)[1]);
    return rows.slice(offset, offset + limit);
  },
});

test('SQL incremental reads in pages and only checkpoints complete cursor values', async () => {
  // Five rows share at=2 across a page boundary (page size 3).
  const table = fakeTable([
    { id: 1, at: 1 },
    { id: 2, at: 2 },
    { id: 3, at: 2 },
    { id: 4, at: 2 },
    { id: 5, at: 2 },
    { id: 6, at: 3 },
  ]);
  const log = [];
  const stream = new SqlTableStream(table, fakeDialect(table, 3, log), { stateCheckpointInterval: 2 });
  const source = new ArraySource([stream]);
  const catalog = await source.discover({});
  const configured = { streams: [{ stream: catalog.streams[0], syncMode: 'incremental', destinationSyncMode: 'append', cursorField: ['at'] }] };
  const messages = await collect(source.read({}, configured, {}));
  assert.deepEqual(messages.filter((m) => m.type === 'RECORD').map((m) => m.record.data.id), [1, 2, 3, 4, 5, 6]);
  const states = messages.filter((m) => m.type === 'STATE').map((m) => m.state.stream.streamState.at);
  // Checkpoints after 2, 4 and 6 records: at=1 is complete after 2 and 4
  // (at=2 is still being read), at=2 once at=3 shows up; the end saves 3.
  assert.deepEqual(states, [1, 1, 2, 3]);
  assert.match(log[0], /SELECT "at" AS "max_cursor" FROM "app"."events"/);
  assert.match(log[1], /WHERE "at" IS NOT NULL AND "at" <= 3 ORDER BY "at", "id" LIMIT 3 OFFSET 0/);
});

test('SQL full refresh pages by primary key', async () => {
  const table = fakeTable(Array.from({ length: 7 }, (_, i) => ({ id: i + 1, at: i })));
  const log = [];
  const stream = new SqlTableStream(table, fakeDialect(table, 3, log));
  const records = await collect(stream.readRecords({ syncMode: 'full_refresh' }));
  assert.equal(records.length, 7);
  assert.equal(log.length, 3);
  assert.match(log[0], /ORDER BY "id" LIMIT 3 OFFSET 0/);
});

// ---------------------------------------------------------------- dialects

test('literals per column kind, with values that do not fit nulled', () => {
  const duck = FAMILIES.duckdb;
  assert.deepEqual(literal(duck, 'integer', '42'), { sql: '42', changed: false });
  assert.deepEqual(literal(duck, 'integer', '99999999999999999999'), { sql: 'NULL', changed: true });
  assert.deepEqual(literal(duck, 'bigint', '99999999999999999999'), { sql: '99999999999999999999', changed: false });
  assert.deepEqual(literal(duck, 'integer', 'abc'), { sql: 'NULL', changed: true });
  assert.deepEqual(literal(duck, 'number', NaN), { sql: 'NULL', changed: true });
  assert.deepEqual(literal(duck, 'string', "it's"), { sql: "'it''s'", changed: false });
  assert.deepEqual(literal(duck, 'json', { a: [1] }), { sql: '\'{"a":[1]}\'', changed: false });
  assert.deepEqual(literal(FAMILIES.sqlserver, 'boolean', true), { sql: '1', changed: false });
  assert.equal(columnKind({ type: ['null', 'string'], format: 'date-time', 'x-inlet-type': 'timestamp_with_timezone' }), 'timestamptz');
  assert.equal(columnKind({ type: 'integer', 'x-inlet-type': 'big_integer' }), 'bigint');
  assert.equal(familyFor('clickhouse', 'backtick'), 'mysql');
  assert.equal(familyFor('snowflake'), 'snowflake');
});

// ------------------------------------------------------------- destination

// A destination over a fake connection that records the SQL and keeps
// tables in memory, enough to follow the stage / commit / swap flow.
const memoryStudio = () => {
  const statements = [];
  const tables = new Map();
  const name = (ref) => ref.replace(/"/g, '');
  return {
    statements,
    tables,
    describe: async () => ({ id: 'c', name: 'Mem', type: 'postgres' }),
    exec: async (_id, sql) => {
      statements.push(sql);
      let m;
      if ((m = /^CREATE TABLE (\S+) \((.*)\)$/.exec(sql))) tables.set(name(m[1]), []);
      else if ((m = /^DROP TABLE IF EXISTS (\S+)$/.exec(sql))) tables.delete(name(m[1]));
      else if ((m = /^INSERT INTO (\S+) \(.*?\) VALUES (.*)$/.exec(sql))) tables.get(name(m[1])).push(...m[2].split('), (').map((r) => r));
      else if ((m = /^INSERT INTO (\S+) \(.*?\) SELECT .* FROM (\S+)$/.exec(sql))) tables.get(name(m[1])).push(...tables.get(name(m[2])));
      else if ((m = /^DELETE FROM (\S+)$/.exec(sql))) tables.set(name(m[1]), []);
      return [];
    },
    select: async (_id, sql) => {
      const m = /FROM (\S+) WHERE 1 = 0/.exec(sql);
      if (!tables.has(name(m[1]))) throw new Error('no table');
      return { rows: [], fields: [{ name: 'id' }, { name: '_inlet_raw_id' }, { name: '_inlet_extracted_at' }] };
    },
  };
};

const usersStream = { name: 'users', jsonSchema: { type: 'object', properties: { id: { type: 'integer' }, name: { type: 'string' } } }, supportedSyncModes: ['full_refresh', 'incremental'], sourceDefinedPrimaryKey: [['id']] };

async function* feed(messages) {
  for (const m of messages) yield m;
}

test('destination: append commits at each checkpoint before passing the state back', async () => {
  const studio = memoryStudio();
  const dest = createStudioConnectionDestination(studio);
  const catalog = { streams: [{ stream: usersStream, syncMode: 'incremental', destinationSyncMode: 'append', cursorField: ['id'] }] };
  const d = { name: 'users' };
  const out = await collect(
    dest.write({ connection_id: 'c', schema: 'raw', batch_size: 2 }, catalog, feed([
      protocol.message.record('users', { id: 1, name: 'a' }),
      protocol.message.streamState(d, { id: 1 }),
      protocol.message.record('users', { id: 2, name: 'b' }),
      protocol.message.record('users', { id: 3, name: 'c' }),
      protocol.message.streamState(d, { id: 3 }),
      protocol.message.streamStatus(d, 'COMPLETE'),
    ])),
  );
  const states = out.filter((m) => m.type === 'STATE').map((m) => m.state.stream.streamState);
  assert.deepEqual(states, [{ id: 1 }, { id: 3 }]);
  assert.equal(studio.tables.get('raw.users').length, 3);
  assert.equal(studio.tables.has('raw._inlet_stage_users'), false, 'the stage is dropped at the end');
  assert.ok(studio.statements.includes('CREATE SCHEMA IF NOT EXISTS "raw"'));
  const summary = out.find((m) => m.type === 'INLET_SUMMARY');
  assert.deepEqual(summary.summary.committed, { users: 3 });
});

test('destination: overwrite holds the state until the table is replaced', async () => {
  const studio = memoryStudio();
  const dest = createStudioConnectionDestination(studio);
  const catalog = { streams: [{ stream: usersStream, syncMode: 'full_refresh', destinationSyncMode: 'overwrite' }] };
  const d = { name: 'users' };
  const order = [];
  for await (const m of dest.write({ connection_id: 'c', schema: 'raw' }, catalog, feed([protocol.message.record('users', { id: 1 }), protocol.message.streamState(d, null), protocol.message.streamStatus(d, 'COMPLETE')]))) {
    order.push(m.type === 'STATE' ? `state after ${studio.statements.filter((s) => s.startsWith('DROP TABLE IF EXISTS "raw"."users"')).length} replace` : m.type);
  }
  assert.ok(order.includes('state after 1 replace'));
});

test('destination: dedup deletes matching keys and inserts the latest row per key', async () => {
  const studio = memoryStudio();
  const dest = createStudioConnectionDestination(studio);
  const catalog = { streams: [{ stream: usersStream, syncMode: 'incremental', destinationSyncMode: 'append_dedup', cursorField: ['id'], primaryKey: [['id']] }] };
  await collect(dest.write({ connection_id: 'c', schema: 'raw' }, catalog, feed([protocol.message.record('users', { id: 1 }), protocol.message.streamStatus({ name: 'users' }, 'COMPLETE')])));
  assert.ok(studio.statements.some((s) => /^DELETE FROM "raw"."users" WHERE EXISTS \(SELECT 1 FROM "raw"."_inlet_stage_users" s WHERE s."id" = "raw"."users"."id"\)$/.test(s)));
  assert.ok(studio.statements.some((s) => /ROW_NUMBER\(\) OVER \(PARTITION BY "id" ORDER BY "id" DESC, "_inlet_extracted_at" DESC\)/.test(s)));
});

// ------------------------------------------------------------------ runner

test('runSync: state is saved as the destination commits it; a source error fails the job', async () => {
  const source = new ArraySource([new ArrayStream('t', [{ id: 1, v: 1 }, { id: 2, v: 2 }])]);
  const catalog = await source.discover({});
  const configured = { streams: [{ stream: catalog.streams[0], syncMode: 'incremental', destinationSyncMode: 'append', cursorField: ['v'] }] };
  const written = [];
  const destination = {
    type: 'dest-memory',
    spec: () => ({}),
    check: async () => ({}),
    async *write(config, cat, input) {
      for await (const m of input) {
        if (m.type === 'RECORD') written.push(m.record.data);
        if (m.type === 'STATE') yield m;
      }
      yield { type: 'INLET_SUMMARY', summary: { committed: { t: written.length } } };
    },
  };
  const saved = [];
  const result = await runSync({ source, sourceConfig: {}, destination, destinationConfig: {}, catalog: configured, state: { streams: {} }, onState: (s) => saved.push(s) });
  assert.equal(result.status, 'succeeded');
  assert.equal(result.recordsRead, 2);
  assert.equal(result.recordsCommitted, 2);
  assert.deepEqual(saved.at(-1), { streams: { t: { v: 2 } } });

  const failing = new ArraySource([]);
  failing.streams = async () => {
    throw new Error('cannot reach it');
  };
  const bad = await runSync({ source: failing, sourceConfig: {}, destination, destinationConfig: {}, catalog: configured });
  assert.equal(bad.status, 'failed');
  assert.equal(bad.error, 'cannot reach it');
});

test('applyState keeps other streams and clears a null state', () => {
  let state = applyState({ streams: { a: { x: 1 } } }, protocol.message.streamState({ name: 'b' }, { y: 2 }));
  assert.deepEqual(state, { streams: { a: { x: 1 }, b: { y: 2 } } });
  state = applyState(state, protocol.message.streamState({ name: 'a' }, null));
  assert.deepEqual(state, { streams: { b: { y: 2 } } });
  state = applyState(state, protocol.message.globalState({ lsn: 9 }, [{ streamDescriptor: { name: 'c' }, streamState: { z: 1 } }]));
  assert.deepEqual(state, { streams: { b: { y: 2 }, c: { z: 1 } }, global: { lsn: 9 } });
});

// ------------------------------------------------------------------- store

test('store: connections, state and a bounded job history', () => {
  const api = fakeApi();
  const store = createStore(api.storagePath);
  const saved = store.save({ name: 'x' });
  assert.ok(saved.id && saved.createdAt);
  store.save({ id: saved.id, name: 'y' });
  assert.equal(store.get(saved.id).name, 'y');
  store.setState(saved.id, { streams: { a: 1, b: 2 } });
  store.resetState(saved.id, ['a']);
  assert.deepEqual(store.getState(saved.id), { streams: { b: 2 } });
  for (let i = 0; i < 60; i += 1) store.saveJob(saved.id, { id: String(i), logs: [] });
  assert.equal(store.listJobs(saved.id).length, 50);
  assert.throws(() => store.getState('../etc'), /Not an Inlet connection id/);
  store.remove(saved.id);
  assert.equal(store.list().length, 0);
  fs.rmSync(api.storagePath, { recursive: true, force: true });
});

// -------------------------------------------------------------- extension

test('the extension registers its channels and the built-in destination, and takes connectors', async () => {
  const api = fakeApi({ studio: { ConnectorsService: { loadConnections: async () => [] } } });
  const exportsOf = core.activate(api);
  assert.equal(exportsOf.apiVersion, 1);
  for (const channel of ['inlet:connectors', 'inlet:check', 'inlet:discover', 'inlet:save', 'inlet:sync', 'inlet:cancel', 'inlet:jobs', 'inlet:state', 'inlet:reset-state']) {
    assert.ok(api.handlers.has(channel), channel);
  }
  const source = new ArraySource([]);
  const registration = exportsOf.registerSource(source);
  assert.throws(() => exportsOf.registerSource(source), /already registered/);
  assert.throws(() => exportsOf.registerSource({ type: 'Bad Type' }), /needs type/);
  let connectors = await api.invoke('inlet:connectors');
  assert.deepEqual(connectors.map((c) => c.type).sort(), ['source-array', 'studio-connection']);
  registration.dispose();
  connectors = await api.invoke('inlet:connectors');
  assert.deepEqual(connectors.map((c) => c.type), ['studio-connection']);
  const status = await api.invoke('inlet:check', 'source', 'source-missing', {});
  assert.equal(status.status, 'FAILED');
  assert.match(status.message, /not installed/);
  api.dispose();
});

test('a oneOf value without its constant matches the option it fits, and gets the constant', () => {
  const schema = {
    type: 'object',
    properties: {
      credentials: {
        type: 'object',
        oneOf: [
          { required: ['auth_method', 'password'], properties: { auth_method: { type: 'string', const: 'password' }, password: { type: 'string', secret: true } } },
          { required: ['auth_method', 'private_key'], properties: { auth_method: { type: 'string', const: 'private_key' }, private_key: { type: 'string', secret: true } } },
        ],
      },
    },
  };
  assert.deepEqual(specTools.validate(schema, { credentials: { password: 'pw' } }), []);
  assert.deepEqual(specTools.applyDefaults(schema, { credentials: { private_key: 'k' } }).credentials, { private_key: 'k', auth_method: 'private_key' });
  assert.deepEqual(specTools.secretPaths(schema, { credentials: { password: 'pw' } }), [['credentials', 'password']]);
  assert.match(specTools.validate(schema, { credentials: {} }).join(), /matches none of its options/);
});
