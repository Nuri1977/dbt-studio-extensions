# Apache Ignite for Rosetta Studio

Adds **Apache Ignite 2.x** as a database connection: a self-managed cluster or the `apacheignite/ignite` Docker image, with no sign-in or with Ignite's own authentication, over plain TCP or TLS.

| Tile | Type | Queries run through | dbt adapter | Rosetta JDBC |
|---|---|---|---|---|
| **Apache Ignite** | `ignite` | Ignite's thin client binary protocol (the client connector, port 10800), written in plain JavaScript with Node's `net` and `tls` | None (no maintained adapter) | `jdbc:ignite:thin://host:10800/PUBLIC` (Ignite's JDBC thin driver) |

The connection gets a tile on the add-connection screen, can be saved, tested and edited, runs Ignite SQL in the SQL Editor and Notebooks (with **Stop**), shows SQL tables and their columns in the Data tree, lists schemas and caches in the form, and gives the Rosetta CLI a JDBC URL.

## Install

1. **Settings → Extensions → Install from file**, pick `rosetta-studio.ignite-<version>.zip` from this repository's `dist/` folder, and switch it on. It has no driver to bundle: the thin client protocol is written in the extension itself.
2. **Connections → Add**, pick Apache Ignite, fill in the form and press **Test Connection**. It does the thin client handshake (with the user and password when chosen) and runs `SELECT 1`.

## The form

| Field | Default | Notes |
|---|---|---|
| Host | `localhost` | A server node whose client connector is on (it is by default). |
| Port | `10800` | The client connector port (`ClientConnectorConfiguration.port`). |
| Use TLS | Off | On for a client connector with `sslEnabled`. **Trust the server certificate** accepts a self-signed certificate. Client certificates are not sent. |
| Sign in with | No sign-in | **User name and password** for a cluster with `authenticationEnabled` (Ignite allows it only with native persistence; the first user is `ignite`). |
| Schema | `PUBLIC` | Where unqualified table names are looked up: `PUBLIC`, or the schema of a cache's own tables (often the cache name in quotes). |
| Show the SYS system views | Off | Lists the `SYS` views (`NODES`, `CACHES`, `SQL_QUERIES`...) in the Data tree as views. |

**List schemas** shows the SQL schemas (`SYS.SCHEMAS`, without `SYS`). **List caches** shows every cache (`OP_CACHE_GET_NAMES`) and the SQL table behind it, or "key-value only" for a cache without one.

The user name and password go to Studio's keystore (`db-user-<name>`, `db-password-<name>`), where the Rosetta CLI reads them; they are never written into `main.conf` as text. Only the secrets of the chosen sign-in are kept.

Not in 0.1.0: Ignite 3 (another protocol), several addresses with failover, partition awareness, client certificates, and key-value cache operations (only SQL runs).

## dbt

There is no maintained dbt adapter for Apache Ignite on PyPI, so the connection has no dbt badge and no dbt profile (`capabilities.dbt: false`).

## Rosetta layers

The Rosetta CLI gets `jdbc:ignite:thin://<host>:<port>/<schema>` (with `?sslMode=require` when TLS is on), the URL form of Ignite's JDBC thin driver (`org.apache.ignite.IgniteJdbcThinDriver`, in `ignite-core`), which uses the same client connector port. Not tested with the Rosetta CLI.

## How queries run

Queries are **Ignite SQL** (ANSI-99, on the H2-based engine of Ignite 2.x), and results are tabular. There is no translation from another SQL dialect.

- A statement goes out as `OP_QUERY_SQL_FIELDS` (thin protocol 1.6.0) with the form's schema and no cache, and its first page of 1,024 rows comes back with the column names. More pages come with `OP_QUERY_SQL_FIELDS_CURSOR_GET_PAGE` until the cursor is done or 10,000 rows are read; then the cursor is closed with `OP_RESOURCE_CLOSE`.
- The protocol gives no column types, so each column gets the SQL type of its first value that is not NULL (`INTEGER`, `BIGINT`, `DECIMAL`, `VARCHAR`, `DATE`, `TIMESTAMP`, `UUID`...); a column of NULLs has no type.
- Values: whole numbers past 2^53 are kept as text, every digit; `DECIMAL` is text with its scale (`12.50`); `DATE` is `YYYY-MM-DD`, `TIME` `HH:MM:SS` and `TIMESTAMP` `YYYY-MM-DD HH:MM:SS.fff`, read in UTC (the zone of the server JVM in the Docker image); `UUID` is its text; `BINARY` is `0x` and hex; arrays, collections and maps become JSON text, and a binary object (a cache value of a Java class) reads `(binary object, type <id>)`. Ignite 2.17 sends `DATE` values through its optimized marshaller; the extension reads that form too.
- DML answers one row, `UPDATED` with the count; DDL answers `UPDATED` 0.
- The thin protocol runs one statement per request, so several statements separated by `;` run in turn on one connection, and the grid shows the last one.
- Errors show the part of the message that says what went wrong, without Java class names, the SQL state, H2's error code and the statement repeated after `SQL statement:`.

Tables are made the Ignite way, with a primary key and a cache template:

```sql
CREATE TABLE FLIGHTS (FLIGHT_ID INT PRIMARY KEY, CARRIER VARCHAR(8), DEP_DELAY INT) WITH "template=replicated";
INSERT INTO FLIGHTS VALUES (1, 'AA', 5);
SELECT CARRIER, AVG(DEP_DELAY) FROM FLIGHTS GROUP BY CARRIER;
```

### Notebooks

Studio caps a notebook cell with `SELECT * FROM (<cell>) AS rs_result LIMIT n`. The extension takes the wrapper off and runs the cell as written, reading at most n rows (the first page asks for n rows, and the cursor is closed after them), so an `ORDER BY` in the cell holds and a cell that is not a `SELECT` still runs.

### Stop

Each `SELECT`, `WITH`, `INSERT`, `UPDATE`, `DELETE`, `MERGE` and `EXPLAIN` goes out with a mark in a comment (`/* studio-<random> */`). **Stop** drops the connection at once (the grid reads `Query cancelled`), then, on a second connection, finds the query by its mark in `SYS.SQL_QUERIES` and runs `KILL QUERY '<query id>'`. Ignite's own commands (`KILL`, `CREATE INDEX`, `ALTER TABLE`, `COPY`, `SET STREAMING`, `CREATE USER`...) get no mark, because they do not parse after a comment, and cannot be stopped that way.

Seen on 2.17.0: `KILL QUERY` ends a running query, and its request answers "The query was cancelled while executing"; dropping the connection alone also ends the queries of that connection on the server. The live test checks that the query is gone from `SYS.SQL_QUERIES` after Stop.

### Data tree

- Tables come from `SYS.TABLES`, under their schemas (`PUBLIC` and the schemas of caches with SQL tables), and their columns from `SYS.TABLE_COLUMNS`: SQL types from the Java types (`java.lang.Integer` → `INTEGER`, `java.sql.Date` → `DATE`...), precision and scale, primary-key columns marked, nullability. The entry's own `_KEY` and `_VAL` columns are left out when a table has columns of its own.
- `SYS.TABLE_COLUMNS` has no column order, so the order of `SELECT * ... LIMIT 0` (the order of `CREATE TABLE`) is read for each table (up to 200 tables).
- With **Show the SYS system views**, the `SYS` views (`SYS.VIEWS`, `SYS.VIEW_COLUMNS`) are listed as views.
- Key-value caches without a SQL table are not tables; **List caches** shows them.

## Tested

- 32 unit tests against a stand-in Ignite node on a local socket that speaks the thin protocol: the handshake and its sign-in (and a refused one), the SQL fields request, every binary value the extension reads (DATE through the optimized marshaller, DECIMAL, UUID, TIMESTAMP with nanoseconds, longs past 2^53, arrays, maps, binary objects), paging and the row cap, the notebook cap, several statements, Stop's mark and `KILL QUERY`, the Data tree, the pickers, errors, the form and the keystore.
- Live, against `apacheignite/ignite:2.17.0` in Docker (one node):
  - no sign-in, in memory: 14 of 14 checks pass (a replicated table created, Test Connection, typed rows with a `BIGINT` past 2^53, `DECIMAL`, `DATE`, `TIMESTAMP` and `UUID`, a notebook cell that keeps its `ORDER BY`, clear errors, the Data tree in `CREATE TABLE` order, both pickers, paging past a page and the 10,000-row cap, several statements, `SYS` views, and Stop for a long cross join, checked gone from `SYS.SQL_QUERIES`);
  - with authentication (native persistence, `authenticationEnabled`, user `ignite`): the same 14 of 14; no sign-in and a wrong password each get a clear message;
  - with TLS on the client connector (self-signed certificate): the same 14 of 14 with **Trust the server certificate**; without it, and with TLS on or off against the wrong kind of port, a clear message.
- Not tested: the JDBC URL with the Rosetta CLI, and a cluster of several nodes. No free public Ignite server for testing was found.

## Logo

`assets/logo.svg` is a plain tile with three joined dots and the letters IG drawn for this extension. It is not the Apache Ignite logo.

## Development

```
npm test                               # from this folder: node --test tests/*.test.js
npm run pack -- ignite                 # from the repository root: builds dist/rosetta-studio.ignite-<version>.zip
```
