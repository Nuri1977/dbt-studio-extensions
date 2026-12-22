<img src="assets/inlet-mark.svg" alt="Rosetta Inlet" width="72">

# Rosetta Inlet for Rosetta Studio

The core of **Rosetta Inlet**, Rosetta Studio's data ingestion: an **Inlet** screen where you set up connections that move data from a source into one of your Studio connections, the sync engine that runs them, and the kit that source connectors are built with. How Inlet works and how to write a connector: [`inlet/README.md`](../README.md).

On its own it has no sources. Install at least one source connector too, such as [Inlet source: DuckDB](../source-duckdb).

## Install

1. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-<version>.zip` from this repository's `dist/` folder, and switch it on.
2. Install a source connector the same way (for example `rosetta-studio.inlet-source-duckdb-<version>.zip`) and switch it on.
3. Open **Inlet** in the sidebar (or the Inlet card on Home).

Nothing else to install: Inlet writes through Studio's own connections.

## Using it

1. **New connection**, pick a source, fill in its form, and press **Test source**.
2. **Next: find streams** lists what the source has. Tick the streams to sync and pick for each one:
   - **Full refresh, replace the table**: everything, every sync; the table is replaced when the stream completes.
   - **Full refresh, append**: everything, added to the table every sync.
   - **Incremental, append**: only rows past the saved cursor (a column that grows, such as `updated_at` or an id).
   - **Incremental, latest row per key**: the same, keeping one row per primary key (the newest by the cursor).
3. **Next: destination**: pick the Studio connection and the schema (default `inlet`, created when missing), optionally a table prefix, give the connection a name and pick **When I press Sync now** or **Every few minutes** (at least 5; runs while Studio is open). **Test destination** checks that Inlet can create a table there.
4. **Save connection**, then **Sync now**. The page shows each stream's progress, the saved cursor, a live log, and the history of syncs with their logs. **Stop** ends a running sync; what was committed stays. **Reset cursors** makes the next sync read everything again.

Each table gets two columns of Inlet's own: `_inlet_raw_id` (a UUID per row) and `_inlet_extracted_at` (when the row was read). New source columns are added to an existing table; nothing is dropped. A value that does not fit its column (text in a number column, a number past 64 bits in a `BIGINT`) is written as NULL and counted in the log.

## Destinations

| Studio connection | Status |
|---|---|
| DuckDB | Tested end to end |
| PostgreSQL and compatibles (Redshift, CockroachDB, TimescaleDB, YugabyteDB, Citus, AlloyDB, Supabase, Neon, Greenplum) | Written to the documented SQL, not tested yet |
| Snowflake, MySQL and compatibles, SQL Server and Fabric, BigQuery | Written to the documented SQL, not tested yet |
| Any other connection | Written as PostgreSQL-style SQL (or MySQL / SQL Server style by its quoting); not tested |

Rows are written with `INSERT ... VALUES` in batches (500 by default), through the same path the SQL Editor uses. That suits tens of thousands of rows, not hundreds of millions; bulk loading per database is future work.

## Where things are kept

- Connections, saved cursors and the last 50 syncs of each connection: JSON files in the extension's data folder (`<userData>/extension-data/rosetta-studio.inlet/`).
- Secret fields of a source or destination (passwords, tokens): Studio's keystore, as `inlet-<connection id>-<source|destination>-<field>`.

## The mark

Streams flowing through the mouth of a bay into the data it holds. [`assets/inlet-mark.svg`](assets/inlet-mark.svg) is the full-colour mark (the Home card, the Inlet screen, listings); [`assets/inlet-mark-mono.svg`](assets/inlet-mark-mono.svg) is the one-colour mark in `currentColor` (the sidebar), so it follows light and dark themes.

## For connector authors

A source can be a config file instead of code: see [CONNECTORS.md](CONNECTORS.md) for the format, and `npm run new:inlet-source -- <name> "<Display name>"` at the repository root to start one.

`api.extensions.getExports('rosetta-studio.inlet')` returns `{ apiVersion: 1, configFormat: 1, registerSource, registerConfigSource, registerDestination, listConnectors, sync, protocol, spec, kit, sql, runSync, studio }`; `kit.files` reads folders of files for file sources; `kit.http` has requests with retries, OAuth and Google service account tokens, and day windows for web API sources; `kit.config` makes, loads and checks config sources. See [`inlet/README.md`](../README.md#writing-a-source-connector).

## Tests

`npm test` in this folder: the connector engine (every kind of sign-in, paging and slice, incremental start, lookback, floor and filter, hooks, config checks) and its expression language, the protocol, spec handling and secrets, the connector kit (state, checkpoints, failures), the SQL stream's paging and checkpoints, reading folders of files (CSV edge cases split across chunks, gzip, type sampling, incremental by modified time), literals per database, the destination's stage / commit / swap flow, the sync runner, storage, and the extension's channels. The DuckDB source's tests run a sync end to end on real DuckDB.
