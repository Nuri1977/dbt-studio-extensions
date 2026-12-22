# NuoDB for Rosetta Studio

Adds **NuoDB** (the distributed SQL database) as a database connection, through NuoDB's **admin process** (`nuoadmin`, SQL client port 48004), which hands each connection to one of the database's **transaction engines** (TEs), or straight to a transaction engine.

| Tile | Type | Queries run through | dbt adapter | Rosetta JDBC |
|---|---|---|---|---|
| **NuoDB** | `nuodb` | a small Java helper in the extension with NuoDB's JDBC driver (`com.nuodb.jdbc:nuodb-jdbc` 24.3.2, bundled), run with **your Java 11 or later** | none | none |

The connection gets a tile on the add-connection screen, can be saved, tested and edited, runs **NuoDB SQL** in the SQL Editor and Notebooks (with **Stop**), and shows its schemas, tables, views and columns with keys in the Data tree.

## Why a Java helper

NuoDB's SQL clients speak NuoDB's own wire protocol, which only NuoDB's drivers speak (JDBC, and C/C++ client libraries); there is no NuoDB client for Node. So the extension carries:

- `helper/nuodb-helper.jar`: one small Java class (source in `helper/src/studio/nuodb/NuoDBHelper.java`, no dependencies, built for Java 11 by `helper/build.sh`);
- `vendor/nuodb-jdbc-24.3.2.jar`: NuoDB's JDBC driver, unchanged from Maven Central, BSD 3-Clause License (see `vendor/LICENSES.md`).

For each request (Test Connection, a query, the Data tree, the schema list) Studio starts `java -cp <the two jars> studio.nuodb.NuoDBHelper`, writes one JSON line with the request to it, and reads one JSON line with the answer. Stop writes a second line, `{"action":"cancel"}`. Starting it takes about a quarter of a second. Each request opens its own connection, so **each run is its own session**, with auto-commit: a `USE` or an uncommitted change does not carry over to the next run (put the statements in one run instead).

### Java

Java 11 or later is needed on the computer that runs Studio; nothing is installed by the extension. It is found in this order:

1. **Java executable** under the form's advanced settings: a `java` program, or a JDK or JRE folder;
2. `JAVA_HOME`;
3. on macOS, `/usr/libexec/java_home -v 11+`;
4. `java` on `PATH`.

When none is Java 11 or later, Test Connection says so, with what it found (for example "Found: /usr/bin/java is Java 8").

## Install

1. **Settings → Extensions → Install from file**, pick `rosetta-studio.nuodb-<version>.zip` from this repository's `dist/` folder, and switch it on.
2. Make sure a Java 11+ is installed (above).
3. **Connections → Add**, pick NuoDB, fill in the form and press **Test Connection**.

## How a connection finds its engine

The JDBC URL is `jdbc:com.nuodb://<host>:<port>/<database>`. Normally `<host>:<port>` is the **admin process** (48004). The admin picks a running transaction engine of the database and sends the driver to that engine's **advertised address** (its host name and port, 48006 by default), so that address must be reachable from the computer that runs Studio. In Docker or Kubernetes the engine often advertises an internal name (such as its container name): start it with an address that works from outside (`--options "alt-address <host>"` on `nuodocker start te` or `nuocmd start process`), or tick **Connect directly to a transaction engine** and give the engine's host and published port instead.

## The form

| Field | Default | Notes |
|---|---|---|
| Host / Port | `localhost` / `48004` | The admin process and its SQL client port. With **Connect directly**, the transaction engine's host and port (48006 when the port is left empty). |
| Database | `demo` | The database name (`nuocmd show domain` lists them). Not a JDBC URL. |
| User / Password | `dba` / empty | Stored in Studio's keystore. A database user, such as the DBA user the database was created with. |
| Connect directly to a transaction engine | Off | Sends `direct=true`: the driver talks to the engine at host and port without asking the admin process. |
| Schema | empty | Optional. The driver's `schema` property: unqualified names are looked up there. **List schemas** fills a picker from the database (the `SYSTEM` schema left out). Empty: the database default (`USER`). |
| Advanced: Connection properties | empty | Optional `KEY=VALUE` pairs separated by `;`, given to the driver as connection properties, such as `trustStore=/path/ca.jks;trustStorePassword=...;verifyHostname=false` for a database with TLS, or `TimeZone=UTC`. `user`, `password`, `schema` and `direct` come from the form and are not taken from here. |
| Advanced: Java executable | empty | Above. |
| Advanced: Query timeout (seconds) | empty | Optional. Sent with each statement (`Statement.setQueryTimeout`): the driver cancels a statement that runs longer. |

## Writing queries

Queries are **NuoDB SQL**, sent as typed:

```sql
SELECT ID, NAME, CITY, SIGNED_UP FROM CUSTOMERS ORDER BY ID;
SELECT CITY, COUNT(*) AS CUSTOMERS FROM CUSTOMERS GROUP BY CITY ORDER BY CUSTOMERS DESC;
SELECT * FROM CUSTOMERS ORDER BY SIGNED_UP DESC LIMIT 3 OFFSET 1;
SELECT NOW() FROM DUAL;
SELECT SCHEMA, TABLENAME, TYPE FROM SYSTEM.TABLES WHERE SCHEMA <> 'SYSTEM';
```

- Row limits: `LIMIT n` and `OFFSET n`, or `OFFSET n ROWS FETCH NEXT n ROWS ONLY`. There is **no `TOP`**: a `TOP` gets NuoDB's syntax error plus that hint.
- Unquoted names are case-insensitive and kept in upper case; double quotes keep the case. `FROM DUAL` for a query without a table.
- Several statements separated by `;` run in order on one connection (a `;` inside a string, a quoted name or a comment does not split); the last result is shown. A trailing `;` is fine.
- Notebooks: Studio's row-cap wrapper is taken off and the cap is given to the driver as its row limit (`setMaxRows`), so the query runs as typed, `ORDER BY`, `LIMIT` and `WITH` included.

## Results

- Columns are the query's labels in order, with their JDBC type codes.
- `SMALLINT`, `INTEGER`, `DOUBLE` as numbers; `BIGINT` as a number when it fits JavaScript's safe range, else as exact text (`9007199254740993`); `DECIMAL`/`NUMERIC`/`NUMBER` as exact text (`12.50`); `BOOLEAN` as true or false.
- Dates, times and timestamps as the text the driver gives, never shifted by Studio.
- `STRING`, `VARCHAR`, `CHAR` and `ENUM` as text; `CLOB` as text (the first million characters); `BINARY`, `VARBINARY` and `BLOB` as `\x` hex (the first 4,096 bytes).
- At most 10,000 rows per run (the rest is not read).

## Stop

Stop tells the helper to cancel: it calls `Statement.cancel()` (the driver asks the transaction engine to cancel the running statement), answers **"Query cancelled"** at once and ends, which closes its connection; the engine rolls back the session's uncommitted work. The helper is killed if it has not ended five seconds later. The **query timeout** ends a statement through the driver the same way.

## Data tree

- The database's schemas (the `SYSTEM` schema left out) with their tables and views, from JDBC metadata (which NuoDB answers from `SYSTEM.TABLES`, `SYSTEM.FIELDS` and `SYSTEM.INDEXES`).
- Columns with their types (`varchar(40)`, `decimal(10,2)`, `string`, `timestamp`), nullability and identity columns; primary keys and foreign keys.
- The Data tree menu's SQL uses double quotes where needed and `LIMIT n`.

## dbt

There is no dbt adapter for NuoDB: nothing named `dbt-nuodb` is on PyPI, and no maintained community adapter exists. So this connection has no dbt badge and no dbt profile (`capabilities.dbt: false`).

## Rosetta

No JDBC URL is offered to the Rosetta CLI for NuoDB.

## Not tested yet

There was no running NuoDB database where this was built. NuoDB's official Docker images (`nuodb/nuodb`, tested 6.0.2 and 8.0.2) start the admin process without a licence, but an unlicensed domain refuses to start any storage manager or transaction engine ("Database demo has exceeded allowed number of processes of type SM: allowed=0"), and the Limited Use Licence that the Docker quick start uses comes from NuoDB Support on request; no free licence ships with the images or can be downloaded. What was checked:

- The real helper with the bundled driver 24.3.2 against a real NuoDB **8.0.2 admin process** (Docker): the URL and connection properties are accepted, and the admin answers "No suitable transaction engine found for database=demo" for a database without a running engine; a refused port, a missing database name and `direct=true` against the admin port give the errors (and hints) the unit tests check.
- Stop while the driver is connecting: "Query cancelled" at once, and the helper ends.
- Everything else with a stand-in helper in the unit tests.

Still to try, with a licensed NuoDB (admin, one storage manager, one transaction engine): `npm run test:live` (15 checks in `tests/live.js`: Test Connection, typed rows with an exact 64-bit id, a notebook cell, `DUAL` and `LIMIT ... OFFSET`, the Data tree with keys, a foreign key, an identity column and a view, `CLOB` and `BOOLEAN` values, several statements, Stop on the server, the query timeout, a wrong password and a missing database), TLS through connection properties, and **Connect directly**.

## Public server

There is no public NuoDB database to try. Use the Docker setup in `scripts/live/compose.yml` (profile `nuodb`, with your own NuoDB licence file).

## Tested

- 24 unit tests for the main half (descriptor, settings, connection properties, validation, finding Java and its version, the helper protocol with a stand-in `java`: answer, class path, Stop answered by the helper and by killing it, crashes, non-JSON and timeouts, the statement splitter, the row cap, results, update counts, error hints, Test Connection, the Data tree, type labels, the schema picker; and, when a Java 11+ is present, the real helper with the bundled driver: a refused port, no database name, and Stop while connecting) and 4 for the form.

## Logo

`assets/logo.svg` is a plain tile with the letters Nu, drawn for this extension. It is not NuoDB's logo.

## Building the helper

```
sh helper/build.sh                # needs a JDK 17 or later; writes helper/nuodb-helper.jar (same bytes for the same source)
```

## Development

```
npm test                          # from this folder: node --test tests/*.test.js
npm run pack -- nuodb             # from the repository root: builds dist/rosetta-studio.nuodb-<version>.zip
```

## License

The extension is MIT. The helper's source and jar are Apache License 2.0. The NuoDB JDBC driver is NuoDB's, under the BSD 3-Clause License (`vendor/LICENSES.md`).
