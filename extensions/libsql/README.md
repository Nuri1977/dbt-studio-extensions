# libSQL and Turso for Rosetta Studio

Adds **libSQL** as a database connection: a database on Turso (`libsql://<db>-<org>.turso.io`) or a self-hosted libSQL server (`sqld`, built from the libSQL repository; tested with a Docker image of `sqld` 0.24.33).

| Tile | Type | Queries run through | dbt adapter |
|---|---|---|---|
| **libSQL and Turso** | `libsql` | Hrana over HTTP (`POST /v2/pipeline`) with Node's `http` and `https`: no driver | None (no adapter for a libSQL server on PyPI) |

The connection gets a tile on the add-connection screen, can be saved, tested and edited, runs SQLite SQL (with libSQL's additions such as the vector functions) in the SQL Editor and Notebooks (with **Stop**), shows tables and views with their columns, keys and foreign keys in the Data tree, and lists the database's tables and the server version in the form.

## Install

1. **Settings → Extensions → Install from file**, pick `rosetta-studio.libsql-<version>.zip` from this repository's `dist/` folder, and switch it on. There is no driver to install: the extension speaks the server's HTTP protocol itself.
2. **Connections → Add**, pick libSQL and Turso, fill in the form and press **Test Connection**. It runs `SELECT 1` on the server.

## The form

| Field | Default | Notes |
|---|---|---|
| Database URL | `http://localhost:8080` | A Turso database: `libsql://<db>-<org>.turso.io` (reached over `https://`). A local `sqld`: `http://localhost:<port>`. `wss://` and `ws://` URLs work too (as `https://` and `http://`); a URL with no scheme gets `https://` (`http://` for localhost). **List tables** shows the database's tables and views and the server version. |
| Auth token | (none) | Under **Advanced settings**, which opens by itself for a `turso.io` URL. Sent as `Authorization: Bearer <token>`. Turso needs one: make it with `turso db tokens create <db>`. A `sqld` started with a JWT key (`SQLD_AUTH_JWT_KEY`) needs a JWT signed with that key; one without takes none. A URL pasted with `?authToken=...` moves the token to this field. Stored in Studio's keystore (`db-token-<name>`), not in the connection file. |
| Show system tables | Off | Under **Advanced settings**. Shows `sqlite_...` and `libsql_...` tables in the Data tree and the table list. |

## dbt

There is no dbt adapter for a libSQL server or Turso on PyPI (`dbt-libsql` and `dbt-turso` do not exist, checked December 2026; `dbt-sqlite` reads local SQLite files only), so the connection has no dbt badge and no dbt profile (`capabilities.dbt: false`).

## How queries run

The editor's text is split into statements at top-level semicolons (strings, quoted names, comments and the `BEGIN ... END` of a trigger stay whole) and the statements go to the server as **one Hrana batch** on one request: each runs only when the one before it succeeded, and the grid shows the last one.

```sql
SELECT carrier, count(*) AS flights, avg(delay_minutes) AS avg_delay
FROM flights
GROUP BY carrier
ORDER BY avg_delay DESC;
```

- A run that fails names the statement: `Statement 3 of 4: SQL input error: no such column: nope`. The statements before it stay done, as in any SQLite shell, unless the run starts with `BEGIN` and ends with `COMMIT`: then a failure rolls the whole run back (seen on the server).
- A last statement that is a query (`SELECT`, `VALUES`, `WITH ... SELECT`) is read as `SELECT * FROM (<query>) LIMIT 10001`: a result shows at most **10,000 rows**, and a big table is not sent whole. Other statements (`PRAGMA`, `EXPLAIN`, a write with `RETURNING`) run as written and their answer is cut to 10,000 rows.
- A write as the last statement (`INSERT`, `UPDATE`, `DELETE`, `REPLACE`) shows the rows it changed: `rows_affected`.
- Values keep their SQLite storage class: integers are numbers, and integers past 2^53 stay text so no digit is lost; reals are numbers; blobs show as hex (`0xcafe`). The column types are the declared types (`DATETIME`, `BIGINT`...) where there are some, otherwise the storage class of the first value.
- Errors show the server's own words, with a hint for a refused or missing auth token, a URL that is not a libSQL server, a closed port, a wrong scheme and a locked database.

### Notebooks

Studio caps a notebook cell with `SELECT * FROM (<cell>) AS rs_result LIMIT n`. The extension takes the wrapper off and runs the cell as written, with its last statement capped at n rows, so a cell may hold several statements, a `PRAGMA` or a write.

### Stop

**Stop** drops the HTTP request. `sqld` then ends the statement it is running and rolls it back; the grid reads `Query cancelled`. Seen on `sqld` 0.24.33: a stopped `INSERT ... SELECT` of a long recursive query ended about a second after Stop, left no row, and the next write went through at once (no lock held).

### Data tree

From `PRAGMA database_list` (the `main` database, and any attached), `sqlite_master`, `pragma_table_xinfo` and `pragma_foreign_key_list`:

- Each database is a schema; on Turso and a plain `sqld` that is `main`. Tables and views, with their columns in order, declared types, `NOT NULL`, the primary key (with its order) and foreign keys. Hidden columns of virtual tables are left out.
- System tables (`sqlite_`, `libsql_`, `_litestream`) are left out unless **Show system tables** is on.

## Tested

- 24 unit tests with a stand-in for the server: URLs and their schemes, the Hrana request, its auth token and the closed stream, splitting a run into statements, the batch and its conditions, values and types (integers past 2^53, blobs), the 10,000-row cap and the notebook cap, writes and `RETURNING`, errors (the failing statement, the token, a wrong URL, HTTP errors), Stop, the Data tree with keys and foreign keys, the table list and server version, the form, and the keystore.
- Live, against `sqld` 0.24.33 (SQLite 3.47.0) in Docker (`wyattau/libsql:latest`, a build of the libSQL repository): 16 of 16 checks pass (tables, a view and a foreign key made through the extension, Test Connection, typed rows with a `BIGINT` past 2^53, a `BLOB`, `DATETIME` and `REAL`, a notebook cell on the view, clear errors that name the column, the Data tree with the view, keys and foreign keys, the table picker and server version, the Data tree menu's SQL, several statements in one run, the failing statement named, the notebook cap and the 10,000-row cap, Stop of a long write with its rollback, and the vector functions). The same 16 pass against a `sqld` started with a JWT key and a signed token, and a missing or wrong token is refused with the hint.
- Not tested: a database on Turso (needs a Turso account). No public libSQL server that takes queries without signing up was found.

## Logo

`assets/logo.svg` is a plain slate tile with the letters LS drawn for this extension. It is not the libSQL or Turso logo.

## Development

```
npm test                         # from this folder: node --test tests/*.test.js
npm run pack -- libsql           # from the repository root: builds dist/rosetta-studio.libsql-<version>.zip
```
