# Inlet source: SQL Server

A **SQL Server** source for [Rosetta Inlet](../core): reads the tables and views of a SQL Server, Azure SQL Database or Azure SQL Managed Instance database into any Inlet destination.

It has its own driver (mssql, bundled in `vendor/`), so it needs no Studio connection and no other extension: the login goes in the Inlet form, and the password into Studio's keystore.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.3.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-sqlserver-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → SQL Server**, and fill in the login.

## Settings

| Field | Default | Notes |
|---|---|---|
| Host, Port | 1433 | The server, like `myserver.database.windows.net`. |
| Database | | The database to read. |
| User, Password | | A SQL Server login that can read `INFORMATION_SCHEMA` and the tables. The password is kept in Studio's keystore. |
| Encrypt the connection | on | |
| Trust the server certificate | off | For a server with a self-signed certificate. |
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
- `tests/live.js` (`npm run test:live` at the repository root): a full sync into a DuckDB warehouse with the source's own driver: discover, first sync, incremental with one row changed and one added, dedup on the key, overwrite and append, a sync with nothing new, and a reset. Passed on SQL Server 2022 (16.0). Settings are in the file's header.
