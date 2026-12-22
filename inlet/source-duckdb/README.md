# Inlet source: DuckDB

A **DuckDB** source for [Rosetta Inlet](../core): reads the tables and views of a DuckDB database file into any Inlet destination, such as another DuckDB file, PostgreSQL or Snowflake connection in Studio.

It reads the file with the DuckDB engine that ships inside Rosetta Studio itself, so it needs no saved Studio connection and no other extension. DuckDB is a native program built for each operating system, so the extension does not bundle its own copy.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-duckdb-<version>.zip` from this repository's `dist/` folder, and switch it on. DuckDB now shows as a source in the Inlet screen.

## Settings

| Field | Default | Notes |
|---|---|---|
| Database file | none | Required: the path of the `.duckdb` file. A path that does not exist is refused (DuckDB would otherwise create an empty file). |
| Schemas | every schema | Only these schemas. `information_schema` and `pg_catalog` are always left out. |
| Include views | on | Views are read like tables, full refresh or incremental. |
| Rows per query | 10000 | Records are read in pages of this many rows. |

## Streams

- One stream per table and view, named by the table with its schema as the namespace. Names are qualified with the database too, so a schema with the same name as the file (`shop.duckdb` with a schema `shop`) works.
- The primary key comes from the table's `PRIMARY KEY`. A column named `updated_at`, `modified_at`, `last_modified`, `updated` or `_updated_at` is offered as the cursor.
- Full refresh pages in a stable order: the primary key, else DuckDB's `rowid`, else every column of a view.
- Incremental reads rows past the saved cursor, up to the cursor's maximum at the start of the sync, in cursor order. A checkpoint is saved only for cursor values whose rows have all been read.

| DuckDB type | Inlet type | Written to DuckDB as |
|---|---|---|
| `TINYINT` to `BIGINT`, `UTINYINT` to `UINTEGER` | integer | `BIGINT` |
| `UBIGINT`, `HUGEINT`, `UHUGEINT` | integer (big) | `HUGEINT` |
| `FLOAT`, `DOUBLE`, `DECIMAL` | number | `DOUBLE` |
| `BOOLEAN` | boolean | `BOOLEAN` |
| `DATE`, `TIME`, `TIMESTAMP`, `TIMESTAMPTZ` | date, time, date-time | the same |
| `VARCHAR`, `UUID`, `ENUM`, `INTERVAL` | string | `VARCHAR` |
| `BLOB` | string (base64) | `VARCHAR` |
| lists, arrays, `STRUCT`, `MAP`, `JSON` | array / object | `JSON` |

## Limits

- Each query opens the file through Studio's DuckDB connection type, as the SQL Editor does, so pages of a large full refresh do not share one snapshot: rows changed during the sync can be read twice or missed. Incremental streams are safe (they read up to a snapshot of the cursor).
- `DECIMAL` values become JSON numbers, as in other ingestion tools, so very long decimals lose precision.
- A file that another program holds open for writing (the DuckDB CLI, for example) cannot be read until it is closed.

## Tests

`npm test` in this folder runs the end-to-end test: it builds a DuckDB file with tables, a view, nested types and a 128-bit integer, activates Inlet and this connector as extensions, and syncs into another DuckDB database (first sync, incremental, dedup, overwrite, append, nothing new, reset, a failing source, switching the connector off). It needs `@duckdb/node-api`: point `INLET_DUCKDB_NODE_API` at a copy (Rosetta Studio has one in `release/app/node_modules/@duckdb/node-api`); without it the test is skipped.
