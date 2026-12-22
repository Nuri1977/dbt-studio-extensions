'use strict';
// The destination built into Inlet: one of the user's Studio connections.
// It writes through Studio's own connection layer (the same path the SQL
// Editor uses), so any database Studio or an extension can connect to can be
// a target, and no driver is bundled here.
//
// How a stream is written:
//   - records go into a stage table first, in batches;
//   - append: at every checkpoint the stage is added to the final table and
//     emptied, and only then is the source's state passed back as committed;
//   - append_dedup: the same, but rows of the final table with a key in the
//     stage are removed first, and only the latest row per key is added;
//   - overwrite: the final table is replaced from the stage when the stream
//     completes, so a failed sync leaves yesterday's table in place.
// Each table gets two columns of Inlet's own: _inlet_raw_id (a UUID per
// record) and _inlet_extracted_at (when the source read it).

const crypto = require('node:crypto');
const { MessageType, StateType, TraceType, StreamStatus, DestinationSyncMode, streamKey, toKeyPaths, toPath } = require('./protocol');
const { FAMILIES, familyFor, columnKind, literal, stringLiteral } = require('./dialects');

const RAW_ID = '_inlet_raw_id';
const EXTRACTED_AT = '_inlet_extracted_at';

const spec = () => ({
  documentationUrl: 'https://github.com/Nuri1977/rosetta-studio-extensions/tree/main/inlet/core',
  supportedDestinationSyncModes: Object.values(DestinationSyncMode),
  connectionSpecification: {
    type: 'object',
    title: 'Studio connection',
    required: ['connection_id'],
    properties: {
      connection_id: {
        type: 'string',
        title: 'Connection',
        description: 'The Studio connection the data is written to.',
        'x-inlet-widget': 'studio-connection',
        order: 0,
      },
      schema: {
        type: 'string',
        title: 'Schema',
        description: 'Where the tables are made. Created when it does not exist.',
        default: 'inlet',
        order: 1,
      },
      namespace_mode: {
        type: 'string',
        title: 'Schema of each table',
        description: 'destination: every table in the schema above. source: the schema the stream has in the source, else the one above.',
        enum: ['destination', 'source'],
        default: 'destination',
        order: 2,
      },
      table_prefix: {
        type: 'string',
        title: 'Table prefix',
        description: 'Put before every table name, for example raw_.',
        default: '',
        order: 3,
      },
      batch_size: {
        type: 'integer',
        title: 'Rows per insert',
        default: 500,
        minimum: 1,
        maximum: 10000,
        order: 4,
      },
    },
  },
});

// studio: { exec(connectionId, sql) -> rows, describe(connectionId) -> { type, name, quote } }
const createStudioConnectionDestination = (studio) => {
  const setupFor = async (config) => {
    const info = await studio.describe(config.connection_id);
    if (!info) {
      const error = new Error('The destination connection is not in Studio any more. Pick another one.');
      error.failureType = 'config_error';
      throw error;
    }
    const familyName = familyFor(info.type, info.quote);
    const family = FAMILIES[familyName];
    const q = family.quote;
    const exec = (sql) => studio.exec(config.connection_id, sql);
    // DuckDB names a database after its file, so a schema with the same name
    // as the file is ambiguous unless the database is named too.
    let catalog = '';
    if (familyName === 'duckdb') {
      const rows = await exec('SELECT current_database() AS db');
      if (rows[0] && rows[0].db) catalog = `${q(rows[0].db)}.`;
    }
    const schemaRef = (schema) => `${catalog}${q(schema)}`;
    return { info, familyName, family, q, exec, schemaRef };
  };

  const check = async (config) => {
    try {
      const { exec, q, family, info, schemaRef } = await setupFor(config);
      const schema = config.schema || 'inlet';
      for (const sql of family.createSchema(q, schema, schemaRef)) await exec(sql); // eslint-disable-line no-await-in-loop
      const probe = `${schemaRef(schema)}.${q(`_inlet_check_${Date.now()}`)}`;
      await exec(`CREATE TABLE ${probe} (${q('id')} ${family.types.integer})`);
      await exec(`INSERT INTO ${probe} (${q('id')}) VALUES (1)`);
      await exec(`DROP TABLE ${probe}`);
      return { type: MessageType.CONNECTION_STATUS, connectionStatus: { status: 'SUCCEEDED', message: `Can write to ${info.name}, schema ${schema}` } };
    } catch (error) {
      return { type: MessageType.CONNECTION_STATUS, connectionStatus: { status: 'FAILED', message: error.message } };
    }
  };

  // Consumes the source's messages and yields the STATE messages once what
  // came before them is in the final tables. Also yields LOG messages.
  async function* write(config, configuredCatalog, input) {
    const { exec, q, family, schemaRef } = await setupFor(config);
    const schema = config.schema || 'inlet';
    const prefix = config.table_prefix || '';
    const batchSize = config.batch_size || 500;
    const syncStartedAt = new Date().toISOString();
    const logs = [];

    // One writer per configured stream.
    const writers = new Map();
    for (const configured of configuredCatalog.streams) {
      const stream = configured.stream;
      const targetSchema = config.namespace_mode === 'source' && stream.namespace ? stream.namespace : schema;
      const tableName = `${prefix}${stream.name}`;
      const properties = (stream.jsonSchema && stream.jsonSchema.properties) || {};
      const columns = Object.entries(properties).map(([name, s]) => ({ name, kind: columnKind(s) }));
      const pk = toKeyPaths(configured.primaryKey && configured.primaryKey.length ? configured.primaryKey : stream.sourceDefinedPrimaryKey).map((p) => p[0]);
      const cursor = toPath(configured.cursorField)[0];
      writers.set(streamKey(stream), {
        configured,
        mode: configured.destinationSyncMode,
        schema: targetSchema,
        final: `${schemaRef(targetSchema)}.${q(tableName)}`,
        stage: `${schemaRef(targetSchema)}.${q(`_inlet_stage_${tableName}`)}`,
        tableName,
        columns,
        pk,
        cursor,
        buffer: [],
        ready: false,
        staged: 0,
        committed: 0,
        nulled: 0,
        heldState: undefined,
        done: false,
      });
    }

    const allColumns = (w) => [...w.columns.map((c) => ({ name: c.name, type: family.types[c.kind] })), { name: RAW_ID, type: family.types.string }, { name: EXTRACTED_AT, type: family.types.timestamp }];
    const columnList = (w) => allColumns(w).map((c) => q(c.name)).join(', ');
    const createTable = (table, w) => `CREATE TABLE ${table} (${allColumns(w).map((c) => `${q(c.name)} ${c.type}`).join(', ')})`;

    // Columns a table has, read from an empty select (works on any database).
    const existingColumns = async (table) => {
      try {
        const res = await studio.select(config.connection_id, `SELECT * FROM ${table} WHERE 1 = 0`);
        return res.fields.map((f) => f.name);
      } catch (error) {
        return null; // no such table
      }
    };

    const prepare = async (w) => {
      if (w.ready) return;
      const schemasDone = (prepare.schemas = prepare.schemas || new Set());
      if (!schemasDone.has(w.schema)) {
        for (const sql of family.createSchema(q, w.schema, schemaRef)) await exec(sql); // eslint-disable-line no-await-in-loop
        schemasDone.add(w.schema);
      }
      await exec(`DROP TABLE IF EXISTS ${w.stage}`);
      await exec(createTable(w.stage, w));
      if (w.mode !== DestinationSyncMode.OVERWRITE) {
        const have = await existingColumns(w.final);
        if (!have) {
          await exec(createTable(w.final, w));
          logs.push(`Created ${w.schema}.${w.tableName}`);
        } else {
          // New columns in the source are added; nothing is dropped.
          const missing = allColumns(w).filter((c) => !have.some((h) => h.toLowerCase() === c.name.toLowerCase()));
          for (const c of missing) {
            await exec(`ALTER TABLE ${w.final} ADD COLUMN ${q(c.name)} ${c.type}`); // eslint-disable-line no-await-in-loop
            logs.push(`Added column ${c.name} to ${w.schema}.${w.tableName}`);
          }
        }
      }
      w.ready = true;
    };

    const flush = async (w) => {
      if (!w.buffer.length) return;
      await prepare(w);
      const rows = w.buffer.splice(0, w.buffer.length);
      for (let i = 0; i < rows.length; i += batchSize) {
        const values = rows
          .slice(i, i + batchSize)
          .map(({ data, emittedAt }) => {
            const parts = w.columns.map((c) => {
              const lit = literal(family, c.kind, data[c.name]);
              if (lit.changed) w.nulled += 1;
              return lit.sql;
            });
            parts.push(stringLiteral(crypto.randomUUID()));
            parts.push(stringLiteral(new Date(emittedAt || Date.now()).toISOString().replace('T', ' ').replace('Z', '')));
            return `(${parts.join(', ')})`;
          })
          .join(', ');
        await exec(`INSERT INTO ${w.stage} (${columnList(w)}) VALUES ${values}`); // eslint-disable-line no-await-in-loop
      }
      w.staged += rows.length;
    };

    // Moves what is staged into the final table (append modes).
    const commit = async (w) => {
      await flush(w);
      if (!w.ready || w.mode === DestinationSyncMode.OVERWRITE || w.staged === 0) return;
      const cols = columnList(w);
      if (w.mode === DestinationSyncMode.APPEND_DEDUP && w.pk.length) {
        const match = w.pk.map((k) => `s.${q(k)} = ${w.final}.${q(k)}`).join(' AND ');
        await exec(`DELETE FROM ${w.final} WHERE EXISTS (SELECT 1 FROM ${w.stage} s WHERE ${match})`);
        const order = [w.cursor ? `${q(w.cursor)} DESC` : null, `${q(EXTRACTED_AT)} DESC`].filter(Boolean).join(', ');
        await exec(
          `INSERT INTO ${w.final} (${cols}) SELECT ${cols} FROM (SELECT ${cols}, ROW_NUMBER() OVER (PARTITION BY ${w.pk.map((k) => q(k)).join(', ')} ORDER BY ${order}) AS ${q('_inlet_row')} FROM ${w.stage}) ranked WHERE ${q('_inlet_row')} = 1`,
        );
      } else {
        await exec(`INSERT INTO ${w.final} (${cols}) SELECT ${cols} FROM ${w.stage}`);
      }
      await exec(`DELETE FROM ${w.stage}`);
      w.committed += w.staged;
      w.staged = 0;
    };

    // Replaces the final table with the stage (overwrite), when the stream completes.
    const swap = async (w) => {
      await flush(w);
      await prepare(w); // a stream with no rows still replaces the table with an empty one
      const cols = columnList(w);
      await exec(`DROP TABLE IF EXISTS ${w.final}`);
      await exec(createTable(w.final, w));
      await exec(`INSERT INTO ${w.final} (${cols}) SELECT ${cols} FROM ${w.stage}`);
      w.committed += w.staged;
      w.staged = 0;
      logs.push(`Replaced ${w.schema}.${w.tableName} (${w.committed} rows)`);
    };

    const drainLogs = function* drain() {
      while (logs.length) yield { type: MessageType.LOG, log: { level: 'INFO', message: logs.shift() } };
    };

    const finishStream = async (w) => {
      if (w.done) return [];
      if (w.mode === DestinationSyncMode.OVERWRITE) await swap(w);
      else await commit(w);
      w.done = true;
      await exec(`DROP TABLE IF EXISTS ${w.stage}`);
      if (w.nulled) logs.push(`${w.nulled} value${w.nulled === 1 ? '' : 's'} in ${w.tableName} did not fit their column and were written as NULL`);
      const held = w.heldState;
      w.heldState = undefined;
      return held === undefined ? [] : [held];
    };

    let failed = null;
    try {
      for await (const msg of input) {
        if (msg.type === MessageType.RECORD) {
          const w = writers.get(streamKey(msg.record.namespace ? { name: msg.record.stream, namespace: msg.record.namespace } : { name: msg.record.stream }));
          if (!w) continue;
          w.buffer.push({ data: msg.record.data, emittedAt: msg.record.emittedAt });
          if (w.buffer.length >= batchSize) await flush(w);
        } else if (msg.type === MessageType.STATE) {
          if (msg.state.type === StateType.GLOBAL) {
            for (const w of writers.values()) await commit(w); // eslint-disable-line no-await-in-loop
            if ([...writers.values()].some((w) => w.mode === DestinationSyncMode.OVERWRITE && !w.done)) {
              for (const w of writers.values()) w.heldState = msg;
            } else yield msg;
          } else {
            const w = writers.get(streamKey(msg.state.stream.streamDescriptor));
            if (!w) continue;
            if (w.mode === DestinationSyncMode.OVERWRITE && !w.done) w.heldState = msg;
            else {
              await commit(w);
              yield* drainLogs();
              yield msg;
            }
          }
        } else if (msg.type === MessageType.TRACE && msg.trace.type === TraceType.STREAM_STATUS && msg.trace.streamStatus.status === StreamStatus.COMPLETE) {
          const w = writers.get(streamKey(msg.trace.streamStatus.streamDescriptor));
          if (w) {
            const held = await finishStream(w);
            yield* drainLogs();
            yield* held;
          }
        }
        yield* drainLogs();
      }
    } catch (error) {
      failed = error;
    }

    // The source ended. Streams that completed are finished already. On
    // success every stream is finished; on failure the append streams keep
    // what was read (it is committed, without moving the state past the last
    // checkpoint), and overwrite streams keep their old table.
    for (const w of writers.values()) {
      if (w.done) continue;
      if (!failed) {
        const held = await finishStream(w); // eslint-disable-line no-await-in-loop
        yield* drainLogs();
        yield* held;
      } else if (w.mode !== DestinationSyncMode.OVERWRITE) {
        try {
          await commit(w); // eslint-disable-line no-await-in-loop
          await exec(`DROP TABLE IF EXISTS ${w.stage}`); // eslint-disable-line no-await-in-loop
        } catch (error) {
          logs.push(`Could not keep the rows read from ${w.tableName}: ${error.message}`);
        }
      } else {
        try {
          if (w.ready) await exec(`DROP TABLE IF EXISTS ${w.stage}`); // eslint-disable-line no-await-in-loop
        } catch (error) {
          /* the stage stays; the next sync drops it */
        }
        logs.push(`${w.tableName} was not replaced, because the sync did not finish`);
      }
    }
    yield* drainLogs();
    // Committed counts per stream, for the job summary.
    const committed = Object.fromEntries([...writers.entries()].map(([k, w]) => [k, w.committed]));
    if (failed) {
      failed.committed = committed;
      throw failed;
    }
    yield { type: 'INLET_SUMMARY', summary: { committed, startedAt: syncStartedAt } };
  }

  return {
    type: 'studio-connection',
    displayName: 'Studio connection',
    description: 'Writes into one of your Studio connections (DuckDB, PostgreSQL, Snowflake and the others).',
    builtin: true,
    spec,
    check,
    write,
  };
};

module.exports = { createStudioConnectionDestination, RAW_ID, EXTRACTED_AT };
