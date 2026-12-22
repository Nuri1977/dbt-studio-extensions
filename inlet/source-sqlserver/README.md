# Inlet source: SQL Server

A **SQL Server** source for [Rosetta Inlet](../core): reads the tables and views of a SQL Server, Azure SQL Database or Azure SQL Managed Instance database into any Inlet destination.

It reads through a SQL Server connection saved in dbt Studio, so the login stays in Studio's keystore. That connection type comes from this repository's **SQL Server** extension (`dbt-studio.sqlserver`), so install that too.

## Install

1. Install and switch on **Rosetta Inlet** (`dbt-studio.inlet`) and the **SQL Server** extension (`dbt-studio.sqlserver`), and save a SQL Server connection in Studio.
2. **Settings → Extensions → Install from file**, pick `dbt-studio.inlet-source-sqlserver-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → SQL Server**, and pick your saved connection.

## Settings

| Field | Default | Notes |
|---|---|---|
| Studio SQL Server connection | none | Required. Its login needs to read `INFORMATION_SCHEMA` and the tables. |
| Schemas | every one | Only these. sys, INFORMATION_SCHEMA and the built-in database roles are always left out. |
| Include views | on | Views are read like tables. |
| Rows per query | 10000 | Records are read in pages of this many rows (`OFFSET … FETCH NEXT`). |

## Streams

- One stream per table and view in the connection's database, with its schema as the namespace and the primary key from the table's `PRIMARY KEY`.
- A column named like `updated_at`, `modified_at` or `last_modified` is offered as the cursor; any column can be picked.
- Full refresh pages in primary key order. Incremental reads rows past the saved cursor up to the cursor's maximum at the start of the sync, and saves a checkpoint only for cursor values whose rows have all been read.
- Types: bigint, decimal and money are read as text, so no digit is lost; dates and times as ISO text (`datetimeoffset` keeps its offset); `uniqueidentifier` as text; xml, geography, geometry and hierarchyid as their text. Binary, varbinary and rowversion arrive as hex text (`0x…`), as the SQL Server extension gives them.

## Tests

- `npm test`: type mapping and registration, no server needed.
- `tests/live.js` (`npm run test:live` at the repository root): a full sync into a DuckDB warehouse through the SQL Server extension's own connector: discover, first sync, incremental with one row changed and one added, dedup on the key, overwrite and append, a sync with nothing new, and a reset. Passed on SQL Server 2022 (16.0). Settings are in the file's header.
