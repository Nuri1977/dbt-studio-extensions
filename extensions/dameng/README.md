# Dameng DM8 for Rosetta Studio

Adds **Dameng DM8** (DM Database Server 8) as a database connection (port 5236 by default).

| Tile | Type | Queries run through | dbt adapter | Rosetta JDBC |
|---|---|---|---|---|
| **Dameng DM8** | `dameng` | a small Java helper in the extension with the **Dameng JDBC driver you point to** (`DmJdbcDriver18.jar`), run with **your Java 11 or later** | none that works with a current dbt Core (below) | none |

The connection gets a tile on the add-connection screen, can be saved, tested and edited, runs **DM SQL** (DM8's own SQL dialect, close to Oracle SQL) in the SQL Editor and Notebooks (with **Stop**), and shows schemas, tables, views, synonyms and columns with keys and identity columns in the Data tree.

## Why a Java helper, and why you point to the driver

DM8 servers speak Dameng's own binary protocol. Dameng's Node driver (`dmdb` on npm) is published without any licence, so the extension cannot carry it. Dameng's JDBC driver is the client every DM8 installation ships with, so the extension carries:

- `helper/dameng-helper.jar`: one small Java class (source in `helper/src/studio/dameng/DamengHelper.java`, no dependencies, built for Java 11 by `helper/build.sh`).

It does **not** carry the JDBC driver: its licence is not clear enough to pass it on inside another product (the Maven Central record names Apache 2.0, while the DM8 software licence that comes with it in an installation forbids passing the product on; see `vendor/LICENSES.md`). You point to a copy once:

1. Take `DmJdbcDriver18.jar` from the `drivers/jdbc` folder of a DM8 installation, **or** open https://repo1.maven.org/maven2/com/dameng/DmJdbcDriver18/, pick a version folder (tested with **8.1.3.140**) and download `DmJdbcDriver18-<version>.jar`.
2. Keep it somewhere it will stay.
3. In the connection form, open **Advanced settings** and set **JDBC driver jar** to the full path of that file.

For each request (Test Connection, a query, the Data tree, the schema list) Studio starts `java -cp dameng-helper.jar:<your driver jar> studio.dameng.DamengHelper`, writes one JSON line with the request to it, and reads one JSON line with the answer. Stop writes a second line, `{"action":"cancel"}`. Starting it takes about a quarter of a second. Each request opens its own connection, so **each run is its own session**, with auto-commit: a `SET SCHEMA` or a temporary table does not carry over to the next run (put the statements in one run instead).

### Java

Java 11 or later is needed on the computer that runs Studio; nothing is installed by the extension. It is found in this order:

1. **Java executable** under the form's advanced settings: a `java` program, or a JDK or JRE folder;
2. `JAVA_HOME`;
3. on macOS, `/usr/libexec/java_home -v 11+`;
4. `java` on `PATH`.

When none is Java 11 or later, Test Connection says so, with what it found (for example "Found: /usr/bin/java is Java 8").

## Install

1. **Settings → Extensions → Install from file**, pick `rosetta-studio.dameng-<version>.zip` from this repository's `dist/` folder, and switch it on.
2. Make sure a Java 11+ is installed (above), and have the JDBC driver jar (above).
3. **Connections → Add**, pick Dameng DM8, fill in the form (with **JDBC driver jar**) and press **Test Connection**.

## The form

| Field | Default | Notes |
|---|---|---|
| Host / Port | `localhost` / `5236` | The DM8 server and its port (`PORT_NUM` in `dm.ini`). |
| User / Password | `SYSDBA` / empty | Stored in Studio's keystore. User names are upper case unless they were created in quotes. DM8 locks a user for a while after several wrong passwords (its profile's `FAILED_LOGIN_ATTEMPTS`). |
| Schema | empty | Optional: the schema that unqualified names mean (the driver's `schema` setting), such as `DEMO`. Empty: the user's own schema. **List schemas** fills a picker from the server (DM8's own schemas `SYS`, `SYSSSO`, `SYSAUDITOR`, `CTISYS` and `SYSJOB` left out). |
| Show only this schema in the Data tree | off | With a schema set: the Data tree shows only that schema. Off: every schema you can see but DM8's own. |
| Advanced: JDBC driver jar | empty | **Required.** The full path of `DmJdbcDriver18.jar` (above). The advanced settings start open until it is set. |
| Advanced: Java executable | empty | Above. |
| Advanced: Query timeout (seconds) | empty | Optional. A statement that runs longer is ended the way Stop ends it (below), with "Query timeout: ...". |
| Advanced: Connection properties | empty | Optional `KEY=VALUE` pairs separated by `;`, given to the Dameng JDBC driver as properties: for example `socketTimeout=0` or `compatibleMode=oracle`. |

One DM8 instance is one database, so there is no database field. There is no TLS option in the form: a server with SSL needs the driver's SSL settings as connection properties and its certificate files.

## Writing queries

Queries are **DM SQL**, sent as typed:

```sql
SELECT CARRIER, FLIGHT_NO, ORIGIN, DEST, DEPARTS, DELAY_MINUTES FROM DEMO.FLIGHTS ORDER BY DEPARTS;
SELECT CARRIER, COUNT(*) AS FLIGHTS, AVG(DELAY_MINUTES) AS AVG_DELAY FROM DEMO.FLIGHTS GROUP BY CARRIER ORDER BY AVG_DELAY DESC;
SELECT * FROM DEMO.DELAYED_FLIGHTS;
SELECT TOP 3 * FROM DEMO.FLIGHTS ORDER BY DELAY_MINUTES DESC;
SELECT FLIGHT_NO FROM DEMO.FLIGHTS ORDER BY DEPARTS LIMIT 2, 3;
SELECT SYSDATE, USER, (SELECT BANNER FROM V$VERSION WHERE ROWNUM = 1) FROM DUAL;
```

- Unquoted names are stored in **upper case** (`flights` is `FLIGHTS`); a `"quoted"` name keeps its case exactly, so `"flights"` is another name. A "table or view not found" (-2106) for a lower-case quoted name gets that hint.
- **Row limits**: a trailing `LIMIT n` or `LIMIT offset, n`, `TOP n`, `ROWNUM <= n`, and `OFFSET m ROWS FETCH NEXT n ROWS ONLY`.
- Tables are `SCHEMA.TABLE`; unqualified names are the connection's schema (or the user's own).
- Comments: `-- ...` and `/* ... */`.
- Several statements separated by `;` run in order on one connection (a `;` inside a string, a quoted name or a comment does not split); the last result is shown. A line holding only `/` also ends a statement, as in DM's own `disql`.
- **PL/SQL blocks** (`BEGIN ... END;`, `DECLARE ...`, `CREATE [OR REPLACE] PROCEDURE / FUNCTION / TRIGGER / PACKAGE / TYPE / CLASS`) are sent whole, up to a line holding only `/` or the end of the run. Put a `/` line after a block when more statements follow it.
- Notebooks: Studio's row-cap wrapper is taken off and the cap is given to the driver as its row limit (`setMaxRows`), so the query runs as typed (a `WITH`, a `CALL` or a block included) and keeps its `ORDER BY`.

## Results

- Columns are the query's labels in order (upper case unless quoted), with their JDBC type codes.
- `TINYINT`, `SMALLINT`, `INT`, `REAL`, `FLOAT`, `DOUBLE` as numbers; `BIGINT` (and `COUNT(*)`, which is `BIGINT` in DM8) as a number when it fits JavaScript's safe range, else as exact text (`9007199254740993`); `DECIMAL`/`NUMBER` as exact text (`12.50`), a whole-number one as a number when it fits; `BIT` as true or false.
- `DATE` as `2026-01-02`, `TIMESTAMP` as `2026-01-02 03:04:05` (with a fraction only when there is one: `10:00:00.25`), never shifted into another time zone; other date and time types as DM8's text.
- `CHAR` with its trailing blanks, as stored; `VARCHAR`, `TEXT` and `CLOB` as text (the first million characters); `BLOB`, `IMAGE`, `BINARY` and `VARBINARY` as `\x` hex (the first 4,096 bytes).
- At most 10,000 rows per run (`setMaxRows`, so the rest is not read).

## Stop

Stop:

1. tells the helper to cancel; it sends `Statement.cancel()` to the server, answers **"Query cancelled"** at once and ends, which also closes its connection (the helper is killed if it has not ended five seconds later);
2. DM8 acts on the cancel at its next check and ends the statement ("The operation is canceled"), rolling back the session's uncommitted work. Live (DM8 8.1.3.12, driver 8.1.3.140): Stop answered in a few milliseconds, and `V$SESSIONS` showed the statement gone 0.5 to 3 seconds later.

The **query timeout** works the same way: after the given seconds the helper answers "Query timeout: the statement ran longer than n s, so it was cancelled on the server and the connection was closed" and ends.

## Data tree

- Every schema you can see but DM8's own (or only the connection's schema, with **Show only this schema in the Data tree**), from the Oracle-style dictionary views: tables, views (and materialized views) and synonyms from `ALL_OBJECTS`, columns from `ALL_TAB_COLUMNS`.
- Columns with their types (`VARCHAR(40)`, `DECIMAL(10,2)`, `CHAR(3)`, `TIMESTAMP`, `TEXT`), nullability, primary keys and foreign keys (`ALL_CONSTRAINTS`, `ALL_CONS_COLUMNS`), and `IDENTITY` columns as auto-increment (from DM8's `SYSCOLUMNS`; a user who may not read it simply gets no marks).
- The Data tree menu's SQL uses upper-case names, double quotes only where needed and a trailing `LIMIT n`.

## dbt

The only dbt adapter for DM8 on PyPI, `dbt-dameng` 1.4.5 (a community project), pins `dbt-core==1.4.5`, an end-of-life release, and it does not load with a current dbt Core: installed next to dbt Core 1.10 it fails on import (it takes `Credentials` from `dbt.adapters.base`, which moved when dbt Core 1.8 split out `dbt-adapters`). So this connection has no dbt badge and no dbt profile (`capabilities.dbt: false`).

## Rosetta

No JDBC URL is offered to the Rosetta CLI for DM8.

## Public server

There is no public DM8 server to try without signing up. Use the Docker setup in `scripts/live/compose.yml` (profile `dameng`): a community image of DM8 (`sizx/dm8`) with Dameng's built-in trial licence. The trial licence runs out on a fixed date (the test server reported 2026-12-31); after it, the server needs a licence key (`dm.key`).

## Tested

- 30 unit tests for the main half (descriptor, settings, validation, the driver jar setting, finding Java and its version, the helper protocol with a stand-in `java`: answer, class path, Stop answered by the helper and by killing it, crashes, non-JSON and timeouts, the statement splitter with `/` lines and PL/SQL blocks, the row cap, results, update counts, error hints, Test Connection, the Data tree, type labels, the schema picker; and, when a Java 11+ is present, the real helper without a driver, and with one when `DAMENG_DRIVER_JAR` is set) and 5 for the form.
- Live, against **DM Database Server 64 V8 (DM DBMS 8.1.3.12)** (Docker) with driver **8.1.3.140** from Maven Central and with the image's own driver (8.1.3.12), on Java 21: 16 of 16 checks pass each time (check data, Test Connection, typed rows with an exact 64-bit id and a timestamp fraction, a notebook cell, an error, the Data tree, the schema picker, `V$VERSION`, keys, a foreign key, an identity column, a view and a synonym in the Data tree and "only this schema", `TEXT`, `BIT`, `BLOB` and `COUNT(*)` values, several statements with a PL/SQL block and a `/` line, double-quoted names, `TOP`, `LIMIT m, n` and a capped notebook cell, the quoted-name hint, Stop with the statement gone on the server, the query timeout, a wrong login, a missing schema and a missing driver jar).

## Logo

`assets/logo.svg` is a plain tile with the letters DM, drawn for this extension. It is not Dameng's logo.

## Building the helper

```
sh helper/build.sh                # needs a JDK 17 or later; writes helper/dameng-helper.jar (same bytes for the same source)
```

## Development

```
npm test                          # from this folder: node --test tests/*.test.js
DAMENG_DRIVER_JAR=/path/to/DmJdbcDriver18.jar npm test   # also runs the real helper with the real driver
npm run pack -- dameng            # from the repository root: builds dist/rosetta-studio.dameng-<version>.zip
```

## License

The extension is MIT. The helper's source and jar are Apache License 2.0. The Dameng JDBC driver is Dameng's, under its own licence, and is not part of the extension (`vendor/LICENSES.md`).
