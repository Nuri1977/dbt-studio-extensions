# GreptimeDB for Rosetta Studio

Adds **GreptimeDB**, the open-source time-series database (metrics, logs and events), as a database connection: a standalone server, a cluster's frontend, GreptimeCloud, or the `greptime/greptimedb` Docker image. Studio talks to GreptimeDB's **MySQL protocol** port.

| Tile | Type | Queries run through | dbt adapter | Rosetta JDBC |
|---|---|---|---|---|
| **GreptimeDB** | `greptimedb` | [`mysql2`](https://www.npmjs.com/package/mysql2) 3.27, pure JavaScript, bundled | none (browse and query only, see [dbt](#dbt)) | none |

The connection gets a tile on the add-connection screen, can be saved, tested and edited, runs SQL, range queries and PromQL (TQL) in the SQL Editor and Notebooks (with **Stop**), and shows every user database in the Data tree with each table's **time index** and **tags** marked.

## Install

1. **Settings → Extensions → Install from file**, pick `rosetta-studio.greptimedb-<version>.zip` from this repository's `dist/` folder, and switch it on. The driver is inside the extension.
2. **Connections → Add**, pick GreptimeDB, fill in the form and press **Test Connection**.

## The form

| Field | Default | Notes |
|---|---|---|
| Host | `localhost` | GreptimeCloud: the host of your service. |
| Port | `4002` | The MySQL port. GreptimeDB's other ports are HTTP (4000), gRPC (4001) and PostgreSQL (4003); typing one of them gives an error that says so. |
| User / Password | empty | A server without a user provider (the default in Docker) takes any user, an empty one too. With a static user provider or on GreptimeCloud, the user and password of that provider. |
| Database | `public` | **List databases** fills a picker (`information_schema`, `greptime_private` and `pg_catalog` left out). Queries run in this database; the Data tree shows every database. GreptimeDB refuses a sign-in without a database, so an empty field means `public`. |
| Use TLS | Off | GreptimeCloud needs it. |

The user name and password also go to Studio's keystore, as Studio's own forms do. The form shows a few lines of GreptimeDB's own SQL to copy into the editor (below).

## What GreptimeDB adds

**Data tree.** Each GreptimeDB table has one `TIME INDEX` column and its `PRIMARY KEY` columns are tags (series labels); the rest are fields. The Data tree reads `information_schema.columns` (its `semantic_type`) and shows:

- the time index as `timestamp(3) (time index)`, never nullable;
- tags as `string (tag)`, marked as the primary key in key order (from `information_schema.key_column_usage`);
- fields with their plain type;
- every column with a `role` property (`time index`, `tag` or `field`).

GreptimeDB lists no columns of a **view** in `information_schema` (and `DESCRIBE` shows none), so a view's columns are read from an empty `SELECT * ... LIMIT 0`, with the MySQL wire type as their type.

**Time-series SQL.** Everything GreptimeDB's SQL offers runs as written, for example (with the demo table `cpu_metrics`):

```sql
-- Range query: a 10-minute average every 5 minutes, per host
SELECT ts, host, avg(cpu_user) RANGE '10m' AS avg_cpu
FROM cpu_metrics ALIGN '5m' BY (host) ORDER BY host, ts;

-- Fixed buckets
SELECT date_bin('5 minutes'::INTERVAL, ts) AS bucket, max(cpu_user) AS peak
FROM cpu_metrics GROUP BY bucket ORDER BY bucket;

-- PromQL through TQL: a table is a metric, a field is chosen with __field__
TQL EVAL ('2026-12-16T10:00:00Z', '2026-12-16T10:10:00Z', '5m')
  avg by (host) (cpu_metrics{__field__="cpu_user"});
```

In GreptimeDB's MySQL dialect an interval needs a unit keyword (`INTERVAL '1' HOUR`) or a cast (`'1 hour'::INTERVAL`); `INTERVAL '5 minutes'` is refused. The assistant's dialect notes say so, and also cover the time index, tags, `RANGE` / `ALIGN` / `FILL`, TQL, and that there is no `UPDATE` (a row with the same tags and time index replaces the old one).

## How queries run

- One connection per connection setting, reused between statements. Several statements in one run show the last result. Timestamps (with their milliseconds), big integers and decimals come back as the text GreptimeDB sent, not shifted or rounded.
- **Stop**: GreptimeDB's `connection_id()` is 0, so `KILL QUERY <connection id>` cannot name a statement. Every running statement is a row of `information_schema.process_list`, with an id such as `172.17.0.2:4001/17` and the client address of its connection. The first time a connection runs a statement that can be stopped, it looks up its own client address once (a lookup that finds itself by a random tag). Stop then opens a second connection, reads the ids of that client's statements and sends `KILL '<id>'`; GreptimeDB ends the statement with "Stream has been cancelled" (error 1317) within a few seconds, and the first connection stays open. On a server without `process_list` (older releases), Stop closes the connection instead, which also ends the statement on the server; the next query opens a new connection.
- Notebooks: Studio's row cap is put on the query itself, because GreptimeDB does not keep an `ORDER BY` inside a derived table. `TQL`, `SHOW`, `DESCRIBE` and `EXPLAIN` cells cannot sit inside a derived table, so they run as written, without the cap.
- Why the MySQL protocol and not the HTTP SQL API (port 4000): the MySQL protocol gives typed columns, several statements per run and the same Stop through the process list, with the driver that is already bundled; the HTTP API would add a second port to the form and gives no better way to stop a statement.

## dbt

There is no dbt profile for this connection, and the tile does not offer dbt. The dbt-mysql adapter (1.7.0 with dbt-core 1.7.20) connects to GreptimeDB's MySQL port and `dbt debug` passes, but `dbt run` fails on GreptimeDB:

- a view model drops the old view with `DROP VIEW ... CASCADE` (not supported: "keyword: cascade") and swaps views with `RENAME TABLE` (not supported);
- a table model uses `CREATE TABLE ... AS SELECT`, which GreptimeDB refuses because every table needs a `TIME INDEX`.

So `dbt test` has no models to test either. A dbt project for GreptimeDB would need its own adapter or macros; none is maintained today.

## Tested

- 26 unit tests with a stand-in driver: the descriptor, settings, results, pooling, Stop through the process list and its fallback, errors, the Data tree (time index, tags in key order, view columns), the picker, the notebook row cap and the form.
- Live, against `greptime/greptimedb:latest` (GreptimeDB 1.3.2) in Docker, standalone: 11 of 11 checks pass (check data, Test Connection, typed rows with milliseconds and a 64-bit integer, a notebook cell with `ORDER BY`, an error, the Data tree, the database picker, time index and tags in the Data tree with a view's columns, a range query, PromQL through TQL also as a notebook cell, and Stop).
- Not tested: GreptimeCloud and TLS, a server with a user provider (sign-in with a user and password), and a distributed cluster (Stop through the process list of several frontends).
- No free public GreptimeDB server that takes MySQL connections without signing up was found; GreptimeCloud needs an account.

## Logo

`assets/logo.svg` is a neutral time-series mark drawn for this extension. It is not GreptimeDB's logo.

## Development

```
npm test                          # from this folder: node --test tests/*.test.js
npm run build:vendor              # rebuild vendor/mysql2.js from .build/package.json (needs npm)
npm run pack -- greptimedb        # from the repository root: builds dist/rosetta-studio.greptimedb-<version>.zip
```

`vendor/mysql2.js` is `mysql2` and its dependencies in one file, built with esbuild from the versions pinned in `.build/package-lock.json`. Their licenses are listed in `vendor/LICENSES.md`.
