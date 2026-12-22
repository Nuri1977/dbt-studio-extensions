'use strict';
// A stream for a table of a SQL database, for source connectors that read
// SQL: full refresh in stable pages, and incremental on a cursor column.
//
// The connector gives the database-specific parts through a `dialect`:
//   query(sql)               runs one statement, resolves to an array of row objects
//   quote(name)              quotes an identifier
//   literal(value, column)   a value as a SQL literal, for the cursor
//   selectExpression(column) what to select for a column (a cast for nested types); default quote(name)
//   parseValue(value, column) turns a fetched value into its JSON value; default as is
//   stableOrder(table)       an ORDER BY list that gives a stable order for paging a full refresh
//   page(sql, limit, offset) adds paging to an ordered SELECT; default LIMIT ... OFFSET ...
//                            (SQL Server and Oracle use OFFSET ... ROWS FETCH NEXT ... ROWS ONLY)
//   pageSize                 rows per query
//
// Incremental reads take a snapshot of the cursor's maximum first and read up
// to it in cursor order, so rows written during the sync wait for the next
// one. A checkpoint is only written for a cursor value whose rows have all
// been read (the value before the last one of a page), so a sync that stops
// part way resumes without losing rows that share a cursor value.

const { Stream } = require('./kit');
const { SyncMode, toPath } = require('./protocol');

// table.catalog is set by sources whose schema names can clash with the
// database name (DuckDB names a database after its file).
const paged = (dialect, sql, limit, offset) => (dialect.page ? dialect.page(sql, limit, offset) : `${sql} LIMIT ${limit} OFFSET ${offset}`);

const qualified = (dialect, table) =>
  [table.catalog, table.namespace, table.name].filter((part) => part !== undefined && part !== null && part !== '').map((part) => dialect.quote(part)).join('.');

class SqlTableStream extends Stream {
  // table: { name, namespace, columns: [{ name, type, jsonSchema }], primaryKey: ['id'] }
  constructor(table, dialect, options = {}) {
    super({
      name: table.name,
      namespace: table.namespace,
      primaryKey: table.primaryKey && table.primaryKey.length ? table.primaryKey.map((c) => [c]) : null,
      cursorField: options.defaultCursor ? [options.defaultCursor] : [],
      jsonSchema: {
        type: 'object',
        properties: Object.fromEntries(table.columns.map((c) => [c.name, c.jsonSchema || {}])),
      },
      recordsSortedByCursor: true,
      stateCheckpointInterval: options.stateCheckpointInterval,
    });
    this.table = table;
    this.dialect = dialect;
    this.pageSize = options.pageSize || dialect.pageSize || 10000;
  }

  columnByName(name) {
    return this.table.columns.find((c) => c.name === name);
  }

  selectList() {
    const { dialect } = this;
    return this.table.columns
      .map((c) => {
        const expression = dialect.selectExpression ? dialect.selectExpression(c) : dialect.quote(c.name);
        return expression === dialect.quote(c.name) ? expression : `${expression} AS ${dialect.quote(c.name)}`;
      })
      .join(', ');
  }

  parseRow(row) {
    const out = {};
    for (const column of this.table.columns) {
      const value = row[column.name];
      out[column.name] = this.dialect.parseValue ? this.dialect.parseValue(value, column) : value;
    }
    return out;
  }

  async *readRecords({ syncMode, cursorField, streamState, logger, signal }) {
    if (syncMode === SyncMode.INCREMENTAL) {
      yield* this.readIncremental(toPath(cursorField), streamState, logger, signal);
    } else {
      yield* this.readFull(logger, signal);
    }
  }

  async *readFull(logger, signal) {
    const { dialect } = this;
    const order = dialect.stableOrder
      ? dialect.stableOrder(this.table)
      : (this.table.primaryKey && this.table.primaryKey.length ? this.table.primaryKey : this.table.columns.map((c) => c.name)).map((c) => dialect.quote(c)).join(', ');
    let offset = 0;
    for (;;) {
      if (signal && signal.aborted) return;
      const sql = paged(dialect, `SELECT ${this.selectList()} FROM ${qualified(dialect, this.table)}${order ? ` ORDER BY ${order}` : ''}`, this.pageSize, offset);
      // eslint-disable-next-line no-await-in-loop
      const rows = await dialect.query(sql);
      for (const row of rows) yield this.parseRow(row);
      if (rows.length < this.pageSize) return;
      offset += rows.length;
      if (logger) logger.debug(`${this.name}: ${offset} rows so far`);
    }
  }

  async *readIncremental(cursorPath, streamState, logger, signal) {
    const { dialect } = this;
    if (cursorPath.length !== 1) throw new Error(`Stream ${this.name}: pick one top-level column as the cursor`);
    const cursorName = cursorPath[0];
    this.activeCursor = cursorName;
    this.safeCursor = undefined;
    const column = this.columnByName(cursorName);
    if (!column) throw new Error(`Stream ${this.name} has no column ${cursorName} for the cursor`);
    const cursor = dialect.quote(cursorName);
    const table = qualified(dialect, this.table);
    const from = streamState ? streamState[cursorName] : undefined;
    const lower = from === undefined || from === null ? '' : `${cursor} > ${dialect.literal(from, column)}`;

    // The snapshot: rows past the saved cursor, up to the largest value now.
    const maxRows = await dialect.query(paged(dialect, `SELECT ${dialect.selectExpression ? dialect.selectExpression(column) : cursor} AS ${dialect.quote('max_cursor')} FROM ${table} WHERE ${cursor} IS NOT NULL${lower ? ` AND ${lower}` : ''} ORDER BY ${cursor} DESC`, 1, 0));
    if (!maxRows.length) {
      if (logger) logger.info(`${this.name}: no new rows past ${from === undefined ? 'the start' : JSON.stringify(from)}`);
      return;
    }
    const upper = dialect.parseValue ? dialect.parseValue(maxRows[0].max_cursor, column) : maxRows[0].max_cursor;
    const where = [`${cursor} IS NOT NULL`, lower, `${cursor} <= ${dialect.literal(upper, column)}`].filter(Boolean).join(' AND ');
    const tieBreak = this.table.primaryKey && this.table.primaryKey.length ? `, ${this.table.primaryKey.map((c) => dialect.quote(c)).join(', ')}` : dialect.tieBreak ? `, ${dialect.tieBreak(this.table)}` : '';
    let offset = 0;
    let lastValue;
    for (;;) {
      if (signal && signal.aborted) return;
      const sql = paged(dialect, `SELECT ${this.selectList()} FROM ${table} WHERE ${where} ORDER BY ${cursor}${tieBreak}`, this.pageSize, offset);
      // eslint-disable-next-line no-await-in-loop
      const rows = await dialect.query(sql);
      for (const row of rows) {
        const record = this.parseRow(row);
        const value = record[cursorName];
        // A cursor value is complete once a larger one shows up.
        if (lastValue !== undefined && value !== lastValue) this.safeCursor = lastValue;
        lastValue = value;
        yield record;
      }
      if (rows.length < this.pageSize) break;
      offset += rows.length;
    }
    // Everything up to the snapshot was read.
    this.safeCursor = upper;
  }

  // Mid-slice checkpoints save only a cursor value that is complete.
  checkpointState(state) {
    const key = this.activeCursor;
    if (this.safeCursor === undefined || !key) return null;
    return { ...(state || {}), [key]: this.safeCursor };
  }

  // At the end of the slice everything up to the snapshot's maximum was read.
  stateAfterSlice(state) {
    return state;
  }
}

module.exports = { SqlTableStream, qualified, paged };
