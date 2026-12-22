# HyperSQL (HSQLDB) for Rosetta Studio

Adds **HyperSQL** (HSQLDB) 2.x as a database connection, through a HyperSQL **server**: its `Server` (HSQL protocol, `hsql://`, port 9001) or its `WebServer` (the same protocol tunnelled in HTTP, `http://`, port 80), each optionally with TLS (`hsqls://`, `https://`).

| Tile | Type | Queries run through | dbt adapter | Rosetta JDBC |
|---|---|---|---|---|
| **HyperSQL (HSQLDB)** | `hsqldb` | a small Java helper in the extension with HyperSQL's own JDBC driver (`hsqldb` 2.7.4, bundled), run with **your Java 11 or later** | none | none |

The connection gets a tile on the add-connection screen, can be saved, tested and edited, runs **HyperSQL SQL** in the SQL Editor and Notebooks (with **Stop**), and shows its schemas, tables, views and columns with keys in the Data tree.

## Why a Java helper

A HyperSQL server speaks HyperSQL's own binary protocol, over TCP or inside HTTP requests, which only HyperSQL's JDBC driver speaks; there is no HyperSQL client for Node. So the extension carries:

- `helper/hsqldb-helper.jar`: one small Java class (source in `helper/src/studio/hsqldb/HsqldbHelper.java`, no dependencies, built for Java 11 by `helper/build.sh`);
- `vendor/hsqldb-2.7.4.jar`: HyperSQL 2.7.4, unchanged from Maven Central (see `vendor/LICENSES.md`). Only its JDBC driver is used.

For each request (Test Connection, a query, the Data tree, the schema list) Studio starts `java -cp <the two jars> studio.hsqldb.HsqldbHelper`, writes one JSON line with the request to it, and reads one JSON line with the answer. Stop writes a second line, `{"action":"cancel"}`. Starting it takes about a quarter of a second. Each request opens its own connection, so **each run is its own session**, with auto-commit: a `SET SCHEMA` or an uncommitted change does not carry over to the next run (put the statements in one run instead).

The helper only ever builds server URLs (`jdbc:hsqldb:hsql://host:port/alias` and the like). A database alias with a path, a `:` or `;properties` is refused, so the driver never opens a database file or an in-memory database inside Studio.

### Java

Java 11 or later is needed on the computer that runs Studio; nothing is installed by the extension. It is found in this order:

1. **Java executable** under the form's advanced settings: a `java` program, or a JDK or JRE folder;
2. `JAVA_HOME`;
3. on macOS, `/usr/libexec/java_home -v 11+`;
4. `java` on `PATH`.

When none is Java 11 or later, Test Connection says so, with what it found (for example "Found: /usr/bin/java is Java 8"). The 2.7.4 driver talks to HyperSQL 2.x servers.

## Install

1. **Settings → Extensions → Install from file**, pick `rosetta-studio.hsqldb-<version>.zip` from this repository's `dist/` folder, and switch it on.
2. Make sure a Java 11+ is installed (above).
3. **Connections → Add**, pick HyperSQL (HSQLDB), fill in the form and press **Test Connection**.

## The server

```
# HSQL protocol, port 9001: the usual way
java -cp hsqldb.jar org.hsqldb.server.Server --database.0 file:/data/demo --dbname.0 demo

# HTTP mode, port 80 (--port to change it)
java -cp hsqldb.jar org.hsqldb.server.WebServer --database.0 file:/data/web --dbname.0 demo
```

`--dbname.0` is the **alias** clients use (the form's Database). A new database has the admin user `SA` with an empty password; set one with `ALTER USER SA SET PASSWORD '...'`. By default both servers listen on every address; `--address 127.0.0.1` keeps them local. TLS needs the server's `server.tls=true` and a key store; Studio's Java must trust that certificate.

## The form

| Field | Default | Notes |
|---|---|---|
| Mode | HSQL | **HSQL**: a HyperSQL `Server` (`hsql://`). **HTTP**: a HyperSQL `WebServer` (`http://`). |
| Host / Port | `localhost` / `9001` | The port follows the mode: 9001 for HSQL, 80 for HTTP, 554 and 443 with TLS (a port you typed stays). |
| Database | `demo` | The alias the server gives the database (`server.dbname.N`). Empty: the server's default database (the one with an empty alias). Not a JDBC URL, path or `;properties`. |
| User / Password | `SA` / empty | Stored in Studio's keystore. |
| TLS | Off | `hsqls://` or `https://`; the server must have TLS on, and Java must trust its certificate (the Java's `cacerts`). |
| Schema | empty | Optional. Set with `SET SCHEMA` at the start of each run, so unqualified names find it first; empty is `PUBLIC`. **List schemas** fills a picker from the database (`INFORMATION_SCHEMA` and `SYSTEM_LOBS` left out). |
| Advanced: Java executable | empty | Above. |
| Advanced: Query timeout (seconds) | empty | Optional. Sent with each statement (`Statement.setQueryTimeout`): the **server** ends a statement that runs longer, with `40502`. |

## Writing queries

Queries are **HyperSQL SQL**, sent as typed:

```sql
SELECT CARRIER, FLIGHT_NO, ORIGIN, DEST, DEPARTS, DELAY_MINUTES FROM STUDIO_DEMO.FLIGHTS ORDER BY DEPARTS;
SELECT c.NAME, COUNT(*) AS FLIGHTS, AVG(f.DELAY_MINUTES) AS AVG_DELAY
  FROM STUDIO_DEMO.FLIGHTS f JOIN STUDIO_DEMO.CARRIERS c ON c.CARRIER = f.CARRIER
  GROUP BY c.NAME ORDER BY AVG_DELAY DESC;
SELECT * FROM STUDIO_DEMO.FLIGHTS ORDER BY FARE DESC LIMIT 3 OFFSET 2;
VALUES (CURRENT_DATE, CURRENT_TIMESTAMP, DATABASE_VERSION());
SELECT TABLE_SCHEMA, TABLE_NAME, TABLE_TYPE FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_SCHEMA = 'STUDIO_DEMO';
```

- `LIMIT n OFFSET m` works, as do `OFFSET m ROWS FETCH NEXT n ROWS ONLY` and `TOP n`; `WITH` and `WITH RECURSIVE` and `MERGE` too. Window functions are limited to `ROW_NUMBER() OVER ()` (no `PARTITION BY` or `ORDER BY` in `OVER`).
- Unquoted names fold to **upper case**; double quotes keep the case. A "not found" error for a quoted lower-case name gets that hint.
- There is no `SHOW`: read `INFORMATION_SCHEMA`. `VALUES (...)` runs a query without a table.
- Several statements separated by `;` run in order on one connection (a `;` inside a string, a quoted name or a comment does not split); the last result is shown. A trailing `;` is fine.
- Notebooks: Studio's row-cap wrapper (`SELECT * FROM (...) AS rs_result LIMIT n`) runs as it is; HyperSQL keeps the query's own `ORDER BY` and `LIMIT` inside it. A trailing `;` in a cell is taken off.

## Results

- Columns are the query's labels in order, with their JDBC type codes.
- `TINYINT`, `SMALLINT`, `INTEGER`, `DOUBLE` as numbers; `BIGINT` as a number when it fits JavaScript's safe range, else as exact text (`9007199254740993`); `DECIMAL`/`NUMERIC` as exact text (`12.50`); `BOOLEAN` as true or false.
- `DATE`, `TIME`, `TIMESTAMP` (with or without time zone) and `INTERVAL` as the text HyperSQL gives (`2026-01-02`, `2026-12-01 08:00:00`, `2026-01-02 03:04:05.000000+2:00`), never shifted into another time zone.
- `UUID` as its usual text; `BINARY`, `VARBINARY` and `BLOB` as `\x` hex (the first 4,096 bytes); `CLOB` as text (the first million characters); `BIT` strings and `ARRAY` values as HyperSQL's text (`10101010`, `ARRAY['blue','fine']`).
- At most 10,000 rows per run (`setMaxRows`, so the rest is not read).

## Stop

Stop tells the helper to cancel: it calls `Statement.cancel()`, which HyperSQL's driver sends to the server (in HSQL mode and in HTTP mode), and the server ends the statement at its next check (`statement execution aborted`, `40502`). Studio shows **"Query cancelled"** at once; the helper then ends, which closes the connection, and the server rolls back the session's uncommitted work. The helper is killed if it has not ended five seconds later.

Live: a count over a cross join of about a billion rows was stopped after 1.5 s, and no statement was left running on the server; over HTTP the same. One exception: a statement over HyperSQL's own system tables (`INFORMATION_SCHEMA.SYSTEM_*`) that does all its work in one step may run to its end on the server; its result is thrown away.

The query timeout (advanced settings) makes the server end long statements by itself. Live: a 2-second timeout ended the same count within about 3 s with `40502`.

## Data tree

- Every schema except HyperSQL's own (`INFORMATION_SCHEMA`, `SYSTEM_LOBS`); its tables and views, from the SQL standard `INFORMATION_SCHEMA` views (`TABLES`, `COLUMNS`, `TABLE_CONSTRAINTS`, `KEY_COLUMN_USAGE`, `REFERENTIAL_CONSTRAINTS`), which show only what the signed-in user may see.
- Columns with their declared types (`VARCHAR(40)`, `DECIMAL(10,2)`, `CHARACTER(3)`, `TIMESTAMP(0)`, `CLOB(1G)`, `VARCHAR(10) ARRAY`), nullability and identity columns as auto-increment; primary keys and foreign keys.
- The Data tree menu's SQL uses double quotes and `LIMIT`, which HyperSQL understands.

## dbt

There is no dbt adapter for HyperSQL: nothing named `dbt-hsqldb` (or similar) is on PyPI, and no maintained community adapter exists. So this connection has no dbt badge and no dbt profile (`capabilities.dbt: false`).

## Rosetta

No JDBC URL is offered to the Rosetta CLI for HyperSQL.

## Public server

There is no public HyperSQL server to try without signing up: HyperSQL runs embedded in applications or privately. Use the Docker setup in `scripts/live/compose.yml` (profile `hsqldb`), which builds a small image from the official HyperSQL jar on Maven Central and runs both the Server and a WebServer.

## Tested

- 23 unit tests (descriptor, modes, TLS, default ports and the URL, settings, validation, finding Java and its version, the helper protocol with a stand-in `java`: answer, class path, Stop, crashes, non-JSON and timeouts, the statement splitter, the notebook cap, results, update counts, error hints, Test Connection, the Data tree, type labels, the schema picker; and, when a Java 11+ is present, the real helper against a closed port and with a refused path) and 4 for the form.
- Live, against HyperSQL **2.7.4** (Server on Java 21, and the Docker image on `eclipse-temurin:17-jre`): 18 of 18 checks pass (check data, Test Connection, typed rows with an exact 64-bit id, a notebook cell, an error, the Data tree, the schema picker, the server version, keys, a foreign key, an identity column, declared types and a view in the Data tree, CLOB, BOOLEAN, UUID, VARBINARY and ARRAY values, several statements with a `;` in a string, LIMIT, the folding hint, Stop, the query timeout, a wrong password, an unknown user, a missing alias and the wrong mode, and in HTTP mode Test Connection, a query, the Data tree and Stop).
- The helper ran on Java 21; it is built for Java 11.

## Logo

`assets/logo.svg` is a plain tile with the letters HS, drawn for this extension. It is not HyperSQL's logo.

## Building the helper

```
sh helper/build.sh                # needs a JDK 17 or later; writes helper/hsqldb-helper.jar (same bytes for the same source)
```

## Development

```
npm test                          # from this folder: node --test tests/*.test.js
npm run pack -- hsqldb            # from the repository root: builds dist/rosetta-studio.hsqldb-<version>.zip
```

## License

The extension, its helper's source and the helper jar are MIT. The bundled `hsqldb-2.7.4.jar` is under the HSQLDB License (BSD style) and the Hypersonic SQL License (BSD style); both texts are in `vendor/LICENSES.md`.
