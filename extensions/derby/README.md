# Apache Derby for Rosetta Studio

Adds **Apache Derby** (also known as Java DB) as a database connection, through Derby's **network server** (`NetworkServerControl`, port 1527).

| Tile | Type | Queries run through | dbt adapter | Rosetta JDBC |
|---|---|---|---|---|
| **Apache Derby** | `derby` | a small Java helper in the extension with Derby's own JDBC client (`derbyclient` 10.15.2.0, bundled), run with **your Java 11 or later** | none | none |

The connection gets a tile on the add-connection screen, can be saved, tested and edited, runs **Derby SQL** in the SQL Editor and Notebooks (with **Stop**), and shows its schemas, tables, views and columns with keys in the Data tree.

## Why a Java helper

Derby's network server speaks DRDA, a binary protocol that only Derby's own JDBC client speaks; there is no Derby client for Node, and a DRDA client written from scratch would be large and easy to get wrong. So the extension carries:

- `helper/derby-helper.jar`: one small Java class (source in `helper/src/studio/derby/DerbyHelper.java`, no dependencies, built for Java 11 by `helper/build.sh`);
- `vendor/derbyclient-10.15.2.0.jar` and `vendor/derbyshared-10.15.2.0.jar`: Derby's JDBC client, unchanged from Maven Central (see `vendor/LICENSES.md`).

For each request (Test Connection, a query, the Data tree, the schema list) Studio starts `java -cp <the three jars> studio.derby.DerbyHelper`, writes one JSON line with the request to it, and reads one JSON line with the answer. Stop writes a second line, `{"action":"cancel"}`. Starting it takes about a quarter of a second. Each request opens its own connection, so **each run is its own session**, with auto-commit: a `SET SCHEMA` or an uncommitted change does not carry over to the next run (put the statements in one run instead).

### Java

Java 11 or later is needed on the computer that runs Studio; nothing is installed by the extension. It is found in this order:

1. **Java executable** under the form's advanced settings: a `java` program, or a JDK or JRE folder;
2. `JAVA_HOME`;
3. on macOS, `/usr/libexec/java_home -v 11+`;
4. `java` on `PATH`.

When none is Java 11 or later, Test Connection says so, with what it found (for example "Found: /usr/bin/java is Java 8"). Derby's client 10.15.2.0 is the newest that runs on Java 11; it works with Derby 10.16 and 10.17 servers too.

## Install

1. **Settings → Extensions → Install from file**, pick `rosetta-studio.derby-<version>.zip` from this repository's `dist/` folder, and switch it on.
2. Make sure a Java 11+ is installed (above).
3. **Connections → Add**, pick Apache Derby, fill in the form and press **Test Connection**.

## The server

```
java -cp derby.jar:derbyshared.jar:derbytools.jar:derbynet.jar \
  -Dderby.system.home=/data org.apache.derby.drda.NetworkServerControl start -h 0.0.0.0 -p 1527
```

`-h 0.0.0.0` (or the server's host name) lets other computers connect; by default the server listens on localhost only. Sign-in is checked only when the server has authentication on (for example `derby.connection.requireAuthentication=true` with `derby.authentication.provider=BUILTIN` and `derby.user.<name>=<password>` in `derby.properties`); without it any user name works.

## The form

| Field | Default | Notes |
|---|---|---|
| Host / Port | `localhost` / `1527` | The network server. |
| Database | `demo` | Its name on the server, relative to the server's `derby.system.home`, or a path. Not a JDBC URL, and no `;attributes`. |
| User / Password | `app` / empty | Stored in Studio's keystore. The default schema is the user's name (`APP` for `app`). |
| Create the database if it does not exist | Off | Adds `create=true`: the first connection makes a new, empty database. Leave it off so a typo is an error, not a new database. |
| Schema | empty | Optional. Set with `SET SCHEMA` at the start of each run, so unqualified names find it first. **List schemas** fills a picker from the database (system schemas left out). |
| Advanced: Java executable | empty | Above. |
| Advanced: Query timeout (seconds) | empty | Optional. Sent with each statement (`Statement.setQueryTimeout`): the **server** ends a statement that runs longer, with `XCL52`. The only way to make Derby itself stop a long statement (see Stop). |

There is no TLS option in the form; the server's default has none.

## Writing queries

Queries are **Derby SQL**, sent as typed:

```sql
SELECT CARRIER, FLIGHT_NO, ORIGIN, DEST, DEPARTS, DELAY_MINUTES FROM FLIGHTS ORDER BY DEPARTS;
SELECT CARRIER, COUNT(*) AS FLIGHTS, AVG(DELAY_MINUTES) AS AVG_DELAY FROM FLIGHTS GROUP BY CARRIER ORDER BY AVG_DELAY DESC;
SELECT * FROM FLIGHTS ORDER BY FARE DESC OFFSET 2 ROWS FETCH FIRST 3 ROWS ONLY;
VALUES (CURRENT_DATE, CURRENT_TIMESTAMP);
SELECT TABLENAME, TABLETYPE FROM SYS.SYSTABLES WHERE TABLETYPE IN ('T', 'V');
```

- **No `LIMIT` and no `TOP`**: use `FETCH FIRST n ROWS ONLY` and `OFFSET n ROWS`. A `LIMIT` gets Derby's syntax error plus that hint. No `WITH` (common table expressions) either.
- Unquoted names fold to **upper case**; double quotes keep the case. `VALUES (...)` (or `FROM SYSIBM.SYSDUMMY1`) for a query without a table.
- Several statements separated by `;` run in order on one connection (a `;` inside a string, a quoted name or a comment does not split); the last result is shown. A trailing `;` is fine.
- Notebooks: Studio's row-cap wrapper is turned into `FETCH FIRST n ROWS ONLY` on the query itself.

## Results

- Columns are the query's labels in order, with their JDBC type codes.
- `SMALLINT`, `INTEGER`, `REAL`, `DOUBLE` as numbers; `BIGINT` as a number when it fits JavaScript's safe range, else as exact text (`9007199254740993`); `DECIMAL`/`NUMERIC` as exact text (`12.50`); `BOOLEAN` as true or false.
- `DATE`, `TIME` and `TIMESTAMP` as the text Derby gives (`2026-01-02`, `2026-12-01 08:00:00.0`), never shifted into another time zone.
- `CHAR FOR BIT DATA`, `VARCHAR FOR BIT DATA`, `BLOB` as `\x` hex (the first 4,096 bytes); `CLOB` as text (the first million characters).
- At most 10,000 rows per run (`setMaxRows`, so the rest is not read).

## Stop

Derby cannot stop a running statement from outside: its network client answers `Statement.cancel()` with "cancel() not supported by the server", and Derby has no cancel or kill procedure. So Stop:

1. tells the helper to cancel; it still calls `Statement.cancel()` (for a server that may support it one day), answers **"Query cancelled"** at once and ends, which closes the connection (the helper is killed if it has not ended five seconds later);
2. on the server, the session's uncommitted work is rolled back when the server finds the connection gone. A statement that sends rows as it goes stops at its next block of rows; **a statement that computes a lot before its first row (a big sort, join or aggregate) runs on in the server until it ends**, and its result is thrown away. Live: Stop answered in 1.5 s, and the server went on with that count for about ten more seconds.

To make the server itself end long statements, set a **query timeout** in the advanced settings. Live: a 2-second timeout ended the same count after 2.3 s with `XCL52`.

## Data tree

- Every schema except Derby's own (`SYS`, `SYSIBM`, `SYSCAT`, `SYSCS_DIAG`, `SYSCS_UTIL`, `SYSFUN`, `SYSPROC`, `SYSSTAT`, `NULLID`, `SQLJ`); its tables, views and synonyms, from JDBC metadata (Derby answers it from `SYS.SYSTABLES`, `SYS.SYSCOLUMNS`, `SYS.SYSCONSTRAINTS` and `SYS.SYSKEYS`).
- Columns with their types (`VARCHAR(40)`, `DECIMAL(10,2)`, `VARCHAR (4) FOR BIT DATA`), nullability and identity columns as auto-increment; primary keys and foreign keys.
- The Data tree menu's SQL uses double quotes and `FETCH FIRST n ROWS ONLY`, which Derby understands.

## dbt

There is no dbt adapter for Derby: nothing named `dbt-derby` is on PyPI, and no maintained community adapter exists. So this connection has no dbt badge and no dbt profile (`capabilities.dbt: false`).

## Rosetta

No JDBC URL is offered to the Rosetta CLI for Derby.

## Public server

There is no public Derby server to try without signing up: Derby runs embedded in applications or privately. Use the Docker setup in `scripts/live/compose.yml` (profile `derby`), which builds a small image from the official Derby jars on Maven Central.

## Tested

- 22 unit tests (descriptor, settings, validation, finding Java and its version, the helper protocol with a stand-in `java`: answer, class path, Stop, crashes, non-JSON and timeouts, the statement splitter, the row cap, results, update counts, error hints, Test Connection, the Data tree, type labels, the schema picker; and, when a Java 11+ is present, the real helper against a closed port) and 4 for the form.
- Live, against Derby **10.16.1.1** (the newest that runs on Java 17; Docker image built on `eclipse-temurin:17-jre`, built-in users): 15 of 15 checks pass (check data, Test Connection, typed rows with an exact 64-bit id, a notebook cell, an error, the Data tree, the schema picker, a system function, keys, a foreign key, an identity column, bit data and a view in the Data tree, CLOB, BOOLEAN and bit data values, several statements with a `;` in a string, the `LIMIT` hint, Stop, the query timeout, a wrong password and a missing database).
- Live, against Derby **10.17.1.0** (network server on Java 21): the same 15 of 15.
- The helper ran on Java 21; it is built for Java 11.

## Logo

`assets/logo.svg` is a plain tile with the letters Db, drawn for this extension. It is not Derby's logo.

## Building the helper

```
sh helper/build.sh                # needs a JDK 17 or later; writes helper/derby-helper.jar (same bytes for the same source)
```

## Development

```
npm test                          # from this folder: node --test tests/*.test.js
npm run pack -- derby             # from the repository root: builds dist/rosetta-studio.derby-<version>.zip
```

## License

The extension is MIT. The helper's source and jar are Apache License 2.0, like the Derby client they run with; the bundled Derby jars are Apache License 2.0 (`vendor/LICENSES.md`).
